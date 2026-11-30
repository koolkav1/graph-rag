// The Stitch runner (D35): the design brief's prompts go to Google Stitch
// through the Apache-2.0 stitch-sdk. Generation takes minutes and an MCP
// connection drops sooner, so a dropped call is not a failure: the runner
// polls the project for the screen it asked for. Rate limits back off and
// retry; sign-in and validation errors stop at once. redesign/<subject>/
// stitch.json records the project, the design system and every screen, so a
// rerun picks up where the last one stopped and never generates a finished
// screen twice. The design tool's output is data: normalize-design checks it.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  type DesignDevice,
  exists,
  loadBrief,
  loadOptional,
  type Paths,
  type StitchProject,
  UserError,
  validate,
  writeJson,
} from '@graph-rag-kit/tools/lib';

export interface StitchScreen {
  screenId: string;
  htmlUrl: string | null;
  imageUrl: string | null;
}

/** The few Stitch calls the runner needs; the SDK adapter below, or a fake in tests. */
export interface StitchApi {
  createProject(title: string): Promise<string>;
  createDesignSystem(
    projectId: string,
    input: {
      displayName: string;
      styleGuidelines: string;
      designTokens?: string;
    },
  ): Promise<string>;
  generate(
    projectId: string,
    prompt: string,
    o: { device: DesignDevice; model?: string },
  ): Promise<StitchScreen>;
  /** Screen ids in the project. */
  screenIds(projectId: string): Promise<string[]>;
  /** One screen with its download URLs. */
  screen(projectId: string, screenId: string): Promise<StitchScreen>;
  download(url: string): Promise<Buffer>;
  close(): Promise<void>;
}

const FATAL = [
  'AUTH_FAILED',
  'PERMISSION_DENIED',
  'VALIDATION_ERROR',
  'NOT_FOUND',
];

/** What to do about an error: stop, wait and retry, or poll for the screen. */
export function classify(err: unknown): 'fatal' | 'rate' | 'dropped' {
  const code = (err as { code?: string })?.code;
  if (code && FATAL.includes(code)) return 'fatal';
  if (code === 'RATE_LIMITED') return 'rate';
  return 'dropped';
}

export class StitchTimeout extends Error {
  readonly code = 'NETWORK_ERROR';
}

function timeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(
      () => reject(new StitchTimeout(`no answer in ${Math.round(ms / 1000)}s`)),
      ms,
    );
    t.unref?.();
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

export interface StitchRunOptions {
  subject: string;
  /** Only these screens; every screen of the brief by default. */
  only?: string[];
  model?: string;
  /** How long one screen may take, polling included. */
  maxWaitMs: number;
  /** How long one call may hang before the runner polls instead. */
  callTimeoutMs: number;
  pollMs: number;
  retries: number;
  backoffMs: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  log?: (line: string) => void;
}

const hash = (text: string) =>
  `sha256:${createHash('sha256').update(text).digest('hex')}`;

/** The words sent for a screen: the brief's prompt, then DESIGN.md when there is one. */
export function stitchPrompt(prompt: string, designMd: string | null): string {
  return designMd
    ? `${prompt.trim()}\n\nFollow this design system exactly:\n\n${designMd.trim()}`
    : prompt.trim();
}

export async function runStitch(
  paths: Paths,
  api: StitchApi,
  o: StitchRunOptions,
): Promise<{ done: string[]; skipped: string[]; failed: string[] }> {
  const sleep =
    o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = o.now ?? (() => new Date());
  const log = o.log ?? (() => undefined);
  const brief = loadBrief(paths, o.subject);
  const screens = brief.screens.filter(
    (s) => !o.only?.length || o.only.includes(s.key),
  );
  for (const key of o.only ?? [])
    if (!brief.screens.some((s) => s.key === key))
      throw new UserError(`no screen "${key}" in the ${o.subject} brief`);
  const designMd = exists(paths.designMd)
    ? readFileSync(paths.designMd, 'utf8')
    : null;
  const tokens = exists(paths.designTokens)
    ? readFileSync(paths.designTokens, 'utf8')
    : undefined;

  const recordPath = paths.stitchProject(o.subject);
  let record = loadOptional<StitchProject>(recordPath, 'stitch-project');
  const save = () => {
    const invalid = validate('stitch-project', record);
    if (invalid.length)
      throw new Error(
        `stitch.json would not match its schema: ${invalid.join('; ')}`,
      );
    writeJson(recordPath, record);
  };
  if (!record) {
    const title = `${o.subject === 'chat' ? 'Chat panel' : o.subject} (graph-rag kit)`;
    record = {
      project_id: await api.createProject(title),
      title,
      design_system: null,
      screens: {},
    };
    save();
    log(`created Stitch project ${record.project_id}`);
  }
  if (designMd && record.design_system?.design_md_hash !== hash(designMd)) {
    const id = await api.createDesignSystem(record.project_id, {
      displayName: 'Product theme (graph-rag kit)',
      styleGuidelines: designMd,
      ...(tokens ? { designTokens: tokens } : {}),
    });
    record.design_system = { id, design_md_hash: hash(designMd) };
    save();
    log(`design system ${id} from DESIGN.md`);
  }

  const done: string[] = [];
  const skipped: string[] = [];
  const failed: string[] = [];
  for (const s of screens) {
    const prompt = stitchPrompt(s.prompt, designMd);
    const promptHash = hash(
      JSON.stringify([prompt, s.device, o.model ?? null]),
    );
    const dir = paths.designDir(o.subject, s.key);
    const prev = record.screens[s.key];
    if (
      prev?.status === 'done' &&
      prev.prompt_hash === promptHash &&
      exists(join(dir, 'source.html'))
    ) {
      skipped.push(s.key);
      continue;
    }
    const entry: StitchProject['screens'][string] = {
      screen_id: null,
      prompt_hash: promptHash,
      status: 'pending',
      attempts: 0,
      started: now().toISOString(),
      finished: null,
      error: null,
    };
    record.screens[s.key] = entry;
    save();
    const deadline = Date.now() + o.maxWaitMs;
    let result: StitchScreen | null = null;
    let lastError = '';
    const before = new Set(await api.screenIds(record.project_id));
    while (!result && entry.attempts < o.retries) {
      entry.attempts++;
      try {
        result = await timeout(
          api.generate(record.project_id, prompt, {
            device: s.device,
            model: o.model,
          }),
          o.callTimeoutMs,
        );
      } catch (err) {
        lastError = (err as Error).message;
        const kind = classify(err);
        log(`${s.key}: attempt ${entry.attempts}: ${kind}: ${lastError}`);
        if (kind === 'fatal') break;
        if (kind === 'rate') {
          await sleep(o.backoffMs * 2 ** (entry.attempts - 1));
          continue;
        }
        // Dropped: the screen may still be generating. Poll for it.
        while (!result && Date.now() < deadline) {
          await sleep(o.pollMs);
          let ids: string[] = [];
          try {
            ids = await api.screenIds(record.project_id);
          } catch (e) {
            log(`${s.key}: polling: ${(e as Error).message}`);
            continue;
          }
          const fresh = ids.find((id) => !before.has(id));
          if (fresh) result = await api.screen(record.project_id, fresh);
        }
        if (!result && Date.now() >= deadline) break;
      }
    }
    if (!result || !result.htmlUrl) {
      entry.status = 'failed';
      entry.error = result
        ? 'the screen has no HTML to download'
        : lastError || 'gave up';
      entry.finished = now().toISOString();
      save();
      failed.push(s.key);
      continue;
    }
    const html = await api.download(result.htmlUrl);
    const png = result.imageUrl ? await api.download(result.imageUrl) : null;
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'source.html'), html);
    if (png) writeFileSync(join(dir, 'screenshot.png'), png);
    Object.assign(entry, {
      screen_id: result.screenId,
      status: 'done',
      finished: now().toISOString(),
      error: null,
    });
    save();
    done.push(s.key);
    log(`${s.key}: done (${result.screenId})`);
  }
  return { done, skipped, failed };
}

/** The SDK behind the StitchApi: STITCH_API_KEY, or STITCH_ACCESS_TOKEN with GOOGLE_CLOUD_PROJECT. */
export async function stitchFromEnv(
  env: NodeJS.ProcessEnv,
  fetchImpl: typeof fetch = fetch,
): Promise<StitchApi> {
  const apiKey = env.STITCH_API_KEY?.trim() || undefined;
  const accessToken = env.STITCH_ACCESS_TOKEN?.trim() || undefined;
  const projectId = env.GOOGLE_CLOUD_PROJECT?.trim() || undefined;
  if (!apiKey && !(accessToken && projectId))
    throw new UserError(
      'Stitch needs STITCH_API_KEY, or STITCH_ACCESS_TOKEN with GOOGLE_CLOUD_PROJECT',
    );
  const sdk = await import('@google/stitch-sdk');
  const client = new sdk.StitchToolClient({
    apiKey,
    accessToken,
    projectId,
    ...(env.STITCH_HOST?.trim() ? { baseUrl: env.STITCH_HOST.trim() } : {}),
    timeout: 600_000,
  });
  const stitch = new sdk.Stitch(client);
  const urls = async (s: {
    screenId: string;
    getHtml(): Promise<string>;
    getImage(): Promise<string>;
  }) => ({
    screenId: s.screenId,
    htmlUrl: (await s.getHtml()) || null,
    imageUrl: await s.getImage().then(
      (u) => u || null,
      () => null,
    ),
  });
  return {
    async createProject(title) {
      return (await stitch.createProject(title)).projectId;
    },
    async createDesignSystem(projectId, input) {
      return (await stitch.project(projectId).createDesignSystem(input))
        .assetId;
    },
    async generate(projectId, prompt, o) {
      const screen = await stitch
        .project(projectId)
        .generate(
          prompt,
          o.device,
          o.model as Parameters<
            ReturnType<typeof stitch.project>['generate']
          >[2],
        );
      return urls(screen);
    },
    async screenIds(projectId) {
      return (await stitch.project(projectId).screens()).map((s) => s.screenId);
    },
    async screen(projectId, screenId) {
      return urls(await stitch.project(projectId).getScreen(screenId));
    },
    async download(url) {
      const res = await fetchImpl(url);
      if (!res.ok) throw new Error(`download answered ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    },
    close: () => client.close(),
  };
}
