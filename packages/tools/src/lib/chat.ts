// Phase 6: the chat panel in the existing frontend (D28). The work happens in
// a clone of the frontend at the branch named in config, never in the source
// checkout. chat-scaffold makes the clone and copies the kit's chat client in;
// the chat-panel-builder role writes the panel in the app's own conventions;
// check-chat checks what it wrote; chat-pr pushes one branch and opens one
// draft pull request, the only write the kit makes to a source repo (D5.9).

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkoutPath, loadConfig, repoById, repoPath } from './config.js';
import { chatRepo, normalizedScreens } from './design.js';
import { git, resolveRef } from './git.js';
import { exists, UserError, writeJson, writeText } from './io.js';
import type { Paths } from './paths.js';
import { validate } from './schemas.js';
import { loadChecked } from './snapshot.js';
import { sha256 } from './tokens.js';
import type { ChatPullRequest, Conventions } from './types.js';

const CLIENT = 'chat-client.ts';

/** The kit's chat client: beside the bundle, in the repo's tools/kit, or in the kit source. */
export function chatClientSource(paths: Paths): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, 'chat', CLIENT),
    join(paths.root, 'tools', 'kit', 'chat', CLIENT),
    join(here, '..', 'chat', CLIENT),
  ];
  const found = candidates.find((p) => existsSync(p));
  if (!found)
    throw new UserError(
      `the kit's ${CLIENT} was not found; looked in ${candidates.join(', ')}. Upgrade the kit (scripts/bootstrap.mjs)`,
    );
  return readFileSync(found, 'utf8');
}

export const loadConventions = (paths: Paths, repo: string) =>
  loadChecked<Conventions>(paths.conventions(repo), 'conventions');

export function chatTarget(paths: Paths): { repo: string; branch: string } {
  const config = loadConfig(paths);
  if (!config.chat)
    throw new UserError(
      'capabilities.config.yaml has no chat section: set chat.repo and chat.targetBranch (CHAT_TARGET_BRANCH), the frontend branch the draft pull request targets',
    );
  return { repo: config.chat.repo, branch: config.chat.targetBranch };
}

/** The commit the target branch points at in the local checkout. */
export function targetCommit(paths: Paths): string {
  const config = loadConfig(paths);
  const { repo, branch } = chatTarget(paths);
  return resolveRef(checkoutPath(paths, repoById(config, repo)), branch);
}

const branchName = (snapshot: string) =>
  `kit/chat-panel-${snapshot.replace(/[^A-Za-z0-9._-]/g, '-')}`;

/**
 * A clone of the frontend at the target branch, on a new branch, with the
 * kit's chat client copied in. Returns the clone's path.
 */
export function chatScaffold(paths: Paths, work?: string): string {
  const config = loadConfig(paths);
  const { repo: repoId, branch } = chatTarget(paths);
  const conventions = loadConventions(paths, repoId);
  const repo = repoById(config, repoId);
  const checkout = checkoutPath(paths, repo);
  const base = resolveRef(checkout, branch);
  const dir = work ? resolve(work) : mkdtempSync(join(tmpdir(), 'kit-chat-'));
  if (existsSync(join(dir, '.git')))
    throw new UserError(
      `${dir} is already a git repository; give a new directory`,
    );
  git(dirname(dir), ['clone', '--quiet', '--no-checkout', checkout, dir]);
  let remote = repo.url;
  try {
    remote = git(checkout, ['remote', 'get-url', 'origin']).trim();
  } catch {
    // no origin in the checkout: push to the configured url
  }
  git(dir, ['remote', 'set-url', 'origin', remote]);
  git(dir, [
    'checkout',
    '--quiet',
    '-b',
    branchName(conventions.snapshot),
    base,
  ]);
  git(dir, ['config', 'kit.chat-base', base]);
  writeText(
    join(dir, conventions.layout.chat_dir, CLIENT),
    chatClientSource(paths),
  );
  return dir;
}

// ---------------------------------------------------------------------------
// check-chat
// ---------------------------------------------------------------------------

interface Change {
  status: string;
  path: string;
}

function changesIn(work: string, base: string): Change[] {
  git(work, ['add', '-A']);
  return git(work, ['diff', '--cached', '--name-status', '--no-renames', base])
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [status, ...rest] = l.split('\t');
      return { status, path: rest.join('\t') };
    });
}

/** Lines a change adds: the whole of a new file, the + lines of an edit. */
function addedLines(work: string, base: string, c: Change): string[] {
  if (c.status === 'A')
    return readFileSync(join(work, c.path), 'utf8').split('\n');
  return git(work, ['diff', '--cached', '-U0', base, '--', c.path])
    .split('\n')
    .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
    .map((l) => l.slice(1));
}

const IMPORT =
  /(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)['"]([^'"]+)['"]/g;

const packageOf = (spec: string) =>
  spec.startsWith('@')
    ? spec.split('/').slice(0, 2).join('/')
    : spec.split('/')[0];

const code = (line: string) => !/^\s*(\/\/|\*|\/\*)/.test(line);

interface Forbid {
  re: RegExp;
  why: string;
  files?: RegExp;
  /** Files the rule does not apply to. */
  skip?: string[];
}

/** What the app's conventions rule out in the panel's code. */
function conventionRules(c: Conventions): Forbid[] {
  const out: Forbid[] = [
    {
      re: /:\s*any\b|\bas\s+any\b|<any>|\bany\[\]|\$any\(/,
      why: 'uses `any`',
    },
    {
      re: /\[innerHTML\]|\.innerHTML\s*=|dangerouslySetInnerHTML|\bv-html\b|\{@html\b/,
      why: "renders raw HTML; answers hold reporters' words and must be shown as text",
    },
    {
      re: /['"`]https?:\/\/(?!www\.w3\.org)/,
      why: "hard-codes a URL; the triage service's address comes from the app's environment",
      skip: c.layout.environments,
    },
  ];
  if (c.styling.tailwind)
    out.push({
      re: /class(Name)?\s*=\s*["'`][^"'`]*-\[[^\]]+\]/,
      why: 'uses an arbitrary Tailwind value; use the theme tokens',
    });
  if (c.framework.name !== 'angular') return out;
  const value = (rule: string) => c.rules.find((r) => r.rule === rule)?.value;
  const templates = /\.(html|ts)$/;
  if (value('signal-inputs') === 'yes')
    out.push({
      re: /@(Input|Output)\s*\(/,
      why: 'uses @Input/@Output; the app uses signal inputs (input(), output())',
    });
  if (value('signal-inputs') === 'no')
    out.push({
      re: /\b(input|output)(\.required)?(<[^>]*>)?\(/,
      why: 'uses signal inputs; the app uses @Input and @Output',
    });
  if (value('control-flow-blocks') === 'yes')
    out.push({
      re: /\*ng(If|For|Switch)\b/,
      why: 'uses *ngIf/*ngFor; the app uses @if and @for',
      files: templates,
    });
  if (value('control-flow-blocks') === 'no')
    out.push({
      re: /@(if|for|switch)\s*\(/,
      why: 'uses @if/@for; the app uses *ngIf and *ngFor',
      files: templates,
    });
  if (value('standalone-components') === 'yes')
    out.push({
      re: /@NgModule\s*\(|standalone\s*:\s*false/,
      why: 'declares an NgModule; the app uses standalone components',
    });
  if (value('inject-function') === 'yes')
    out.push({
      re: /constructor\s*\(\s*(private|public|protected|readonly)\b/,
      why: 'injects through the constructor; the app uses inject()',
    });
  if (value('inject-function') === 'no')
    out.push({
      re: /\binject\(/,
      why: 'uses inject(); the app injects through constructors',
    });
  return out;
}

/** Every problem with the panel in a scaffolded clone, judged against the app's conventions. */
export function checkChat(paths: Paths, work: string): string[] {
  const { repo } = chatTarget(paths);
  const c = loadConventions(paths, repo);
  let base: string;
  try {
    base = git(work, ['config', 'kit.chat-base']).trim();
  } catch {
    return [`${work} was not made by kit-tools chat-scaffold`];
  }
  const problems: string[] = [];
  const chatDir = `${c.layout.chat_dir}/`;
  const wiring = [
    c.layout.mount,
    c.layout.config,
    ...c.layout.environments,
  ].filter((x): x is string => !!x);
  const changes = changesIn(work, base);
  for (const ch of changes) {
    if (ch.status === 'D')
      problems.push(`${ch.path}: deleted; the panel only adds`);
    else if (
      /(^|\/)(package(-lock)?\.json|yarn\.lock|pnpm-lock\.yaml)$/.test(ch.path)
    )
      problems.push(`${ch.path}: changed; the panel adds no dependencies`);
    else if (ch.status === 'A' && !ch.path.startsWith(chatDir))
      problems.push(`${ch.path}: new files go under ${c.layout.chat_dir}/`);
    else if (ch.status !== 'A' && !wiring.includes(ch.path))
      problems.push(
        `${ch.path}: changed; only ${wiring.join(', ') || 'files under the chat folder'} may change to wire the panel in`,
      );
  }
  const client = `${chatDir}${CLIENT}`;
  const clientPath = join(work, client);
  if (!exists(clientPath)) problems.push(`${client} is missing`);
  else if (readFileSync(clientPath, 'utf8') !== chatClientSource(paths))
    problems.push(`${client} differs from the kit's; never edit it`);
  const panel = changes.filter(
    (ch) =>
      ch.status === 'A' && ch.path.startsWith(chatDir) && ch.path !== client,
  );
  if (!panel.length) problems.push(`no panel under ${c.layout.chat_dir}/`);
  if (!changes.some((ch) => ch.status === 'M' && wiring.includes(ch.path)))
    problems.push(
      `the panel is not wired in: change ${wiring.join(' or ') || 'the root component'}`,
    );

  const deps = new Set(c.dependencies);
  const rules = conventionRules(c);
  for (const ch of changes) {
    if (
      ch.status === 'D' ||
      ch.path === client ||
      !/\.(ts|tsx|js|jsx|html|vue|svelte|astro)$/.test(ch.path)
    )
      continue;
    const lines = addedLines(work, base, ch);
    for (const r of rules) {
      if (r.files && !r.files.test(ch.path)) continue;
      if (r.skip?.includes(ch.path)) continue;
      const hit = lines.findIndex((l) => code(l) && r.re.test(l));
      if (hit >= 0) problems.push(`${ch.path}: ${r.why}: ${lines[hit].trim()}`);
    }
    for (const l of lines.filter(code))
      for (const m of l.matchAll(IMPORT)) {
        const spec = m[1];
        if (spec.startsWith('.') || spec.startsWith('/')) continue;
        if (!deps.has(packageOf(spec)))
          problems.push(
            `${ch.path}: imports ${spec}, which is not a dependency of the app`,
          );
      }
    if (ch.status === 'A' && c.framework.name === 'angular') {
      const text = lines.join('\n');
      const isComponent = /@Component\s*\(/.test(text);
      const onPush = c.rules.find((r) => r.rule === 'on-push')?.value;
      if (
        isComponent &&
        onPush === 'yes' &&
        !/ChangeDetectionStrategy\.OnPush/.test(text)
      )
        problems.push(
          `${ch.path}: the app's components use OnPush change detection`,
        );
      const suffix = c.rules.find(
        (r) => r.rule === 'component-file-suffix',
      )?.value;
      if (isComponent && suffix === 'yes' && !ch.path.endsWith('.component.ts'))
        problems.push(
          `${ch.path}: the app names component files *.component.ts`,
        );
      if (isComponent && suffix === 'no' && ch.path.endsWith('.component.ts'))
        problems.push(
          `${ch.path}: the app names component files without .component`,
        );
    }
  }
  return [...new Set(problems)];
}

// ---------------------------------------------------------------------------
// chat-pr
// ---------------------------------------------------------------------------

export const DISCLAIMER =
  'The chat panel was designed by AI design tools (Google Stitch or Claude Design) from a generated brief, and written by an agent. Stitch can hallucinate, and these designs will not be perfect: treat this as a starting point, not a specification. A person reviews and merges it.';

export function chatPrBody(
  paths: Paths,
  c: Conventions,
  files: string[],
  model: string,
): string {
  const screens = normalizedScreens(paths, 'chat');
  const rules = c.rules
    .map((r) => `- ${r.rule}: ${r.value} (${r.yes} yes, ${r.no} no)`)
    .join('\n');
  return [
    '## Chat panel (graph-rag kit, Phase 6)',
    '',
    `> ${DISCLAIMER}`,
    '',
    'Adds a chat panel that asks the triage service what the current screen does, and sends problem reports and requests to it. The service answers bug, regression, feature request, works as designed or unclear, with the scenarios it rests on. The backend is untouched.',
    '',
    '### Settings',
    '',
    "- The triage service's address goes in the app's environment file. Staff builds point at the internal service; client builds at the service running with `CHAT_AUDIENCE=client`, which shows each tenant only its own capabilities and never tickets, code or history.",
    "- Requests go through the app's own HTTP stack with the user's token. The service must accept that sign-in (`OIDC_ISSUER_URL`, `OIDC_AUDIENCE`) and list this app's origin in `CHAT_ALLOWED_ORIGINS`.",
    '',
    `### Conventions followed (detected at ${c.commit.slice(0, 12)})`,
    '',
    `- ${c.framework.name} ${c.framework.version ?? '(version unknown)'}; styling ${c.styling.language ?? 'unknown'}${c.styling.tailwind ? `, Tailwind ${c.styling.tailwind}` : ''}; state ${c.packages.state.join(', ') || 'none'}`,
    rules,
    '',
    `### Designs (${screens.length} states)`,
    '',
    ...screens.map((s) => `- ${s}`),
    '',
    '### Files',
    '',
    ...files.map((f) => `- \`${f}\``),
    '',
    `Written by: ${model}. Checked by \`kit-tools check-chat\`.`,
    '',
  ].join('\n');
}

/** Commit, push one branch and open one draft pull request against the target branch. */
export function chatPr(
  paths: Paths,
  env: NodeJS.ProcessEnv,
  work: string,
  model: string,
): ChatPullRequest {
  const problems = checkChat(paths, work);
  if (problems.length)
    throw new UserError(`check-chat fails:\n  ${problems.join('\n  ')}`);
  const config = loadConfig(paths);
  const { repo: repoId, branch: target } = chatTarget(paths);
  const repo = repoById(config, repoId);
  const c = loadConventions(paths, repoId);
  const base = git(work, ['config', 'kit.chat-base']).trim();
  const files = git(work, ['diff', '--cached', '--name-only', base])
    .split('\n')
    .filter(Boolean)
    .sort();
  const branch = git(work, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  const gitEnv = { ...process.env, ...env };
  execFileSync(
    'git',
    ['commit', '--quiet', '-m', 'Add the chat panel (graph-rag kit, Phase 6)'],
    { cwd: work, env: gitEnv, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const commit = git(work, ['rev-parse', 'HEAD']).trim();
  try {
    execFileSync(
      'git',
      ['push', '--quiet', 'origin', `HEAD:refs/heads/${branch}`],
      {
        cwd: work,
        env: gitEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
  } catch (err) {
    throw new UserError(
      `could not push ${branch}: ${String((err as { stderr?: Buffer }).stderr ?? err).trim()}. If a chat panel branch exists already, close its pull request and delete the branch first`,
    );
  }
  const body = chatPrBody(paths, c, files, model);
  let url: string | null = null;
  if (/github\.com[/:]/.test(repo.url)) {
    const bodyFile = join(mkdtempSync(join(tmpdir(), 'kit-pr-')), 'body.md');
    writeFileSync(bodyFile, body);
    const out = execFileSync(
      env.KIT_GH?.trim() || 'gh',
      [
        'pr',
        'create',
        '--draft',
        '--repo',
        repoPath(repo.url),
        '--base',
        target,
        '--head',
        branch,
        '--title',
        'Add the chat panel (draft, graph-rag kit Phase 6)',
        '--body-file',
        bodyFile,
      ],
      { env: gitEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    url = out.trim().split('\n').at(-1)?.trim() || null;
  }
  const record: ChatPullRequest = {
    repo: repoId,
    base: target,
    base_commit: base,
    branch,
    commit,
    url,
    draft: true,
    conventions_hash: sha256(readFileSync(paths.conventions(repoId))),
    files,
    model,
    created: new Date().toISOString(),
  };
  const invalid = validate('chat-pull-request', record);
  if (invalid.length)
    throw new Error(
      `pull-request.json would not match its schema: ${invalid.join('; ')}`,
    );
  writeJson(paths.chatPullRequest, record);
  if (!url)
    writeText(
      join(paths.subjectDir('chat'), 'pull-request.md'),
      `${body}\nOpen a draft pull request from ${branch} into ${target} with the text above.\n`,
    );
  return record;
}

export { chatRepo };
