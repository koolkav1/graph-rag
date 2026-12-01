// The Stitch runner (D35): a design brief's prompts (the Phase 5.5 chat
// panel, or the Phase 7 screens once a person approved them) go to Google Stitch
// through the Apache-2.0 stitch-sdk. Generation takes minutes and an MCP
// connection drops sooner, so a dropped call is not a failure: the runner
// polls the project for the screen it asked for. Rate limits back off and
// retry; an error the server sends back fails the screen, and a sign-in
// error stops the run. redesign/<subject>/
// stitch.json records the project, the design system and every screen, so a
// rerun picks up where the last one stopped and never generates a finished
// screen twice. The design tool's output is data: normalize-design checks it.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  type DesignDevice,
  designSubject,
  exists,
  listFiles,
  loadBrief,
  loadOptional,
  type Paths,
  requireApprovedScreens,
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

/** Sign-in errors stop the whole run: every later call would fail the same way. */
const AUTH = ['AUTH_FAILED', 'PERMISSION_DENIED'];

/**
 * What to do about an error. The SDK reports every error the server sends
 * back as a code (UNKNOWN_ERROR for a bad model or prompt), so those are
 * final; a 5xx, a hung call or a broken connection may still produce the
 * screen, so the runner polls for it.
 */
export function classify(err: unknown): 'auth' | 'fatal' | 'rate' | 'dropped' {
  const code = (err as { code?: string })?.code;
  const message = String((err as { message?: string })?.message ?? '');
  if (code && AUTH.includes(code)) return 'auth';
  if (code === 'RATE_LIMITED') return 'rate';
  if (code === 'NETWORK_ERROR' || !code) return 'dropped';
  if (code === 'UNKNOWN_ERROR' && /\bHTTP 5\d\d\b/.test(message))
    return 'dropped';
  return 'fatal';
}

/** The error text a screen keeps when its generation may still finish. */
export const MAY_STILL_APPEAR =
  'no screen within the wait; the generation may still finish in Stitch';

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
  /** The company tokens file; DESIGN.md goes to Stitch only when it exists. */
  companyTokens?: string | null;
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

export interface StitchRunResult {
  done: string[];
  skipped: string[];
  failed: string[];
  /** Why the run stopped before every screen was tried, if it did. */
  stopped: string | null;
}

export async function runStitch(
  paths: Paths,
  api: StitchApi,
  o: StitchRunOptions,
): Promise<StitchRunResult> {
  const sleep =
    o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = o.now ?? (() => new Date());
  const log = o.log ?? (() => undefined);
  const brief = loadBrief(paths, designSubject(o.subject));
  // Phase 7: nothing is designed until a person approves the screens (D36).
  if (o.subject === 'screens') {
    const approved = requireApprovedScreens(paths);
    const other = brief.screens.filter((s) => !approved.includes(s.key));
    if (other.length)
      throw new UserError(
        `the screens brief has screens no person approved (${other.map((s) => s.key).join(', ')}); run kit-tools check-screens-brief`,
      );
  }
  const screens = brief.screens.filter(
    (s) => !o.only?.length || o.only.includes(s.key),
  );
  for (const key of o.only ?? [])
    if (!brief.screens.some((s) => s.key === key))
      throw new UserError(`no screen "${key}" in the ${o.subject} brief`);
  // Only a company theme goes to Stitch. A provisional DESIGN.md is taken
  // from Stitch's own output, so sending it back would change every prompt
  // and regenerate finished screens.
  const companyTokens = o.companyTokens ?? paths.designTokens;
  const company = exists(companyTokens);
  const designMd =
    company && exists(paths.designMd)
      ? readFileSync(paths.designMd, 'utf8')
      : null;
  const tokens = company ? readFileSync(companyTokens, 'utf8') : undefined;

  const recordPath = paths.stitchProject(o.subject);
  let record = loadOptional<StitchProject>(recordPath, 'stitch-project');
  // A screen that timed out may still land in the project. Until its wait is
  // over, a new screen could not be told apart from it.
  for (const [key, e] of Object.entries(record?.screens ?? {}))
    if (e.error === MAY_STILL_APPEAR && e.finished) {
      const until = Date.parse(e.finished) + o.maxWaitMs;
      if (until > now().getTime())
        throw new UserError(
          `${key} timed out and may still be generating in Stitch; run again after ${new Date(until).toISOString()}`,
        );
    }
  const save = () => {
    const invalid = validate('stitch-project', record);
    if (invalid.length)
      throw new Error(
        `stitch.json would not match its schema: ${invalid.join('; ')}`,
      );
    writeJson(recordPath, record);
  };
  if (!record) {
    const title = `${o.subject === 'chat' ? 'Chat panel' : 'Redesign screens'} (graph-rag kit)`;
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

  /** A read call (list, fetch, download) with a few retries; null when it keeps failing. */
  const read = async <T>(what: string, call: () => Promise<T>) => {
    let last: unknown;
    for (let i = 0; i < Math.max(1, o.retries); i++) {
      try {
        return {
          ok: true as const,
          value: await timeout(call(), o.callTimeoutMs),
        };
      } catch (err) {
        last = err;
        const kind = classify(err);
        log(`${what}: ${kind}: ${(err as Error).message}`);
        if (kind === 'auth' || kind === 'fatal') break;
        await sleep(o.backoffMs * 2 ** i);
      }
    }
    return { ok: false as const, error: last };
  };

  const r: StitchRunResult = {
    done: [],
    skipped: [],
    failed: [],
    stopped: null,
  };
  for (const [index, s] of screens.entries()) {
    const stop = (why: string) => {
      r.stopped = why;
      const rest = screens.slice(index + 1).map((x) => x.key);
      if (rest.length) log(`not tried: ${rest.join(', ')}`);
    };
    const prompt = stitchPrompt(s.prompt, designMd);
    const promptHash = hash(
      JSON.stringify([prompt, s.device, o.model ?? null]),
    );
    const dir = paths.designDir(o.subject, s.key);
    if (
      listFiles(paths.claudeDesign(s.key)).some((f) =>
        /(^|\/)index\.html?$/i.test(f),
      )
    ) {
      log(`${s.key}: exported from Claude Design; not generated`);
      r.skipped.push(s.key);
      continue;
    }
    const prev = record.screens[s.key];
    if (
      prev?.status === 'done' &&
      prev.prompt_hash === promptHash &&
      exists(join(dir, 'source.html'))
    ) {
      r.skipped.push(s.key);
      continue;
    }
    // A screen generated before whose download failed is fetched, not made again.
    const known =
      prev?.screen_id && prev.prompt_hash === promptHash
        ? prev.screen_id
        : null;
    const entry: StitchProject['screens'][string] = {
      screen_id: known,
      prompt_hash: promptHash,
      status: 'pending',
      attempts: prev?.screen_id === known && known ? prev.attempts : 0,
      started: now().toISOString(),
      finished: null,
      error: null,
    };
    record.screens[s.key] = entry;
    save();
    const fail = (error: string) => {
      entry.status = 'failed';
      entry.error = error;
      entry.finished = now().toISOString();
      save();
      r.failed.push(s.key);
    };
    let result: StitchScreen | null = null;
    let lastError = '';
    let authFailed = false;
    let mayStillAppear = false;
    if (known) {
      const got = await read(`${s.key}: fetching ${known}`, () =>
        api.screen(record!.project_id, known),
      );
      if (got.ok) result = got.value;
      else lastError = (got.error as Error)?.message ?? 'could not fetch';
    } else {
      const listed = await read(`${s.key}: listing screens`, () =>
        api.screenIds(record!.project_id),
      );
      if (!listed.ok) {
        fail(
          `could not list the project's screens: ${(listed.error as Error)?.message}`,
        );
        if (classify(listed.error) === 'auth') {
          stop('Stitch refused the sign-in');
          break;
        }
        continue;
      }
      const before = new Set(listed.value);
      const deadline = Date.now() + o.maxWaitMs;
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
          if (kind === 'auth') authFailed = true;
          if (kind === 'auth' || kind === 'fatal') break;
          if (kind === 'rate') {
            await sleep(o.backoffMs * 2 ** (entry.attempts - 1));
            continue;
          }
          // Dropped: the screen may still be generating. Poll for it. Only
          // one generation is ever outstanding, so a new id is this one's.
          let fatal = false;
          while (!result && !fatal && Date.now() < deadline) {
            await sleep(o.pollMs);
            try {
              const ids = await timeout(
                api.screenIds(record.project_id),
                o.callTimeoutMs,
              );
              const fresh = ids.find((id) => !before.has(id));
              if (fresh) {
                entry.screen_id = fresh;
                save();
                result = await timeout(
                  api.screen(record.project_id, fresh),
                  o.callTimeoutMs,
                );
              }
            } catch (e) {
              const k = classify(e);
              log(`${s.key}: polling: ${k}: ${(e as Error).message}`);
              if (k === 'auth') authFailed = true;
              if (k === 'auth' || k === 'fatal') {
                lastError = (e as Error).message;
                fatal = true;
              }
            }
          }
          if (fatal) break;
          if (!result && Date.now() >= deadline) {
            mayStillAppear = !entry.screen_id;
            break;
          }
        }
      }
    }
    if (!result || !result.htmlUrl) {
      fail(
        mayStillAppear
          ? MAY_STILL_APPEAR
          : result
            ? 'the screen has no HTML to download'
            : lastError || 'gave up',
      );
      if (authFailed) {
        stop('Stitch refused the sign-in');
        break;
      }
      if (mayStillAppear) {
        stop(
          `${s.key} may still be generating; a later screen could not be told apart from it`,
        );
        break;
      }
      continue;
    }
    entry.screen_id = result.screenId;
    save();
    const html = await read(`${s.key}: downloading the HTML`, () =>
      api.download(result!.htmlUrl!),
    );
    if (!html.ok) {
      fail(
        `download failed: ${(html.error as Error)?.message}; a rerun fetches it again`,
      );
      continue;
    }
    const png = result.imageUrl
      ? await read(`${s.key}: downloading the screenshot`, () =>
          api.download(result!.imageUrl!),
        )
      : null;
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'source.html'), html.value);
    if (png?.ok) writeFileSync(join(dir, 'screenshot.png'), png.value);
    Object.assign(entry, {
      status: 'done',
      finished: now().toISOString(),
      error: null,
    });
    save();
    r.done.push(s.key);
    log(`${s.key}: done (${result.screenId})`);
  }
  return r;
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
