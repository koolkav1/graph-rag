// Phase 6: the chat panel in the existing frontend (D28). The work happens in
// a clone of the frontend at the branch named in config, never in the source
// checkout. chat-scaffold makes the clone and copies the kit's chat client in;
// the chat-panel-builder role writes the panel in the app's own conventions;
// check-chat checks what it wrote; chat-pr pushes one branch and opens one
// draft pull request, the only write the kit makes to a source repo (D5.9).

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkoutPath, loadConfig, repoById, repoPath } from './config.js';
import { chatRepo, normalizedScreens } from './design.js';
import { git, resolveRef, revParse } from './git.js';
import { UserError, writeJson, writeText } from './io.js';
import type { Paths } from './paths.js';
import { validate } from './schemas.js';
import { loadChecked } from './snapshot.js';
import { kitRoot } from './kit.js';
import { sha256 } from './tokens.js';
import type { ChatPullRequest, Conventions } from './types.js';

const CLIENT = 'chat-client.ts';

/** The kit's chat client: beside the bundle (installed), or in the kit source. */
export function chatClientSource(_paths: Paths): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const root = kitRoot();
  const candidates = [
    join(here, 'chat', CLIENT),
    ...(root
      ? [
          join(root, 'bin', 'chat', CLIENT),
          join(root, 'packages', 'tools', 'src', 'chat', CLIENT),
        ]
      : []),
    join(here, '..', 'chat', CLIENT),
  ];
  const found = candidates.find((p) => existsSync(p));
  if (!found)
    throw new UserError(
      `the kit's ${CLIENT} was not found; looked in ${candidates.join(', ')}. Reinstall @graph-rag-kit/nx`,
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

/**
 * The commit the target branch points at. The checkout is fetched first (the
 * one git command a source checkout allows) and the remote's branch wins over
 * a local one, which nothing else moves forward.
 */
export function targetCommit(paths: Paths): string {
  const config = loadConfig(paths);
  const { repo, branch } = chatTarget(paths);
  const checkout = checkoutPath(paths, repoById(config, repo));
  let hasOrigin = true;
  try {
    git(checkout, ['remote', 'get-url', 'origin']);
  } catch {
    hasOrigin = false;
  }
  if (hasOrigin) {
    try {
      git(checkout, ['fetch', '--quiet', '--no-tags', 'origin']);
    } catch (err) {
      throw new UserError(
        `could not fetch the frontend checkout ${checkout}: ${String((err as { stderr?: Buffer }).stderr ?? err).trim()}`,
      );
    }
    try {
      return revParse(checkout, `refs/remotes/origin/${branch}`);
    } catch {
      // the remote has no such branch: fall back to a local one
    }
  }
  return resolveRef(checkout, branch);
}

export const chatBranch = (snapshot: string) =>
  `kit/chat-panel-${snapshot.replace(/[^A-Za-z0-9._-]/g, '-')}`;

/** A remote URL without any credentials in it (a clone URL may carry the read-only token). */
export const withoutCredentials = (url: string) =>
  url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^@/]*@/i, '$1');

/**
 * A clone of the frontend at the target branch, on a new branch, with the
 * kit's chat client copied in. Returns the clone's path.
 */
export function chatScaffold(paths: Paths, work?: string): string {
  const config = loadConfig(paths);
  const { repo: repoId } = chatTarget(paths);
  const conventions = loadConventions(paths, repoId);
  const repo = repoById(config, repoId);
  const checkout = checkoutPath(paths, repo);
  const base = targetCommit(paths);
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
  git(dir, ['remote', 'set-url', 'origin', withoutCredentials(remote)]);
  const name = chatBranch(conventions.snapshot);
  git(dir, ['checkout', '--quiet', '-b', name, base]);
  git(dir, ['config', 'kit.chat-base', base]);
  git(dir, ['config', 'kit.chat-branch', name]);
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

/**
 * The lines with comments blanked out, so the rules see code only. Script
 * files lose `//` and `/* *\/` comments outside strings; templates lose
 * `<!-- -->`. A comment never hides code that shares its line.
 */
export function stripComments(lines: string[], path: string): string[] {
  const script = /\.(ts|tsx|js|jsx)$/.test(path);
  const out: string[] = [];
  let inBlock = false;
  for (const line of lines) {
    let kept = '';
    let quote: string | null = null;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inBlock) {
        const end = script ? '*/' : '-->';
        if (line.startsWith(end, i)) {
          inBlock = false;
          i += end.length - 1;
          kept += ' ';
        }
        continue;
      }
      if (script && quote) {
        kept += ch;
        if (ch === '\\') {
          kept += line[i + 1] ?? '';
          i++;
        } else if (ch === quote) quote = null;
        continue;
      }
      if (script && (ch === '"' || ch === "'" || ch === '`')) {
        quote = ch;
        kept += ch;
        continue;
      }
      if (script && line.startsWith('//', i)) break;
      if (line.startsWith(script ? '/*' : '<!--', i)) {
        inBlock = true;
        i += (script ? 2 : 4) - 1;
        continue;
      }
      kept += ch;
    }
    out.push(kept);
  }
  return out;
}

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

function gitConfig(work: string, key: string): string | null {
  try {
    return git(work, ['config', key]).trim() || null;
  } catch {
    return null;
  }
}

function gitShow(work: string, spec: string): string | null {
  try {
    return execFileSync('git', ['show', spec], {
      cwd: work,
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 64 * 1024 * 1024,
    }).toString();
  } catch {
    return null;
  }
}

/** The mode of every staged file, by path. */
function stagedModes(work: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const l of git(work, ['ls-files', '--stage', '-z']).split('\0')) {
    const m = l.match(/^(\d+) [0-9a-f]+ \d+\t(.+)$/);
    if (m) out.set(m[2], m[1]);
  }
  return out;
}

/**
 * Files outside the chat folder the panel may change to wire itself in: the
 * root component and its template, the app config or root NgModule, and the
 * environment files.
 */
export function wiringFiles(
  work: string,
  base: string,
  c: Conventions,
): string[] {
  const out = [c.layout.mount, c.layout.config, ...c.layout.environments];
  if (c.layout.mount) {
    const source = gitShow(work, `${base}:${c.layout.mount}`) ?? '';
    const url = source.match(/templateUrl\s*:\s*['"]([^'"]+)['"]/)?.[1];
    if (url)
      out.push(posix.normalize(posix.join(posix.dirname(c.layout.mount), url)));
  }
  return [...new Set(out.filter((x): x is string => !!x))];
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
  const expected = gitConfig(work, 'kit.chat-branch') ?? chatBranch(c.snapshot);
  const branch = git(work, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  if (branch !== expected)
    problems.push(
      `the clone is on "${branch}"; the panel goes on "${expected}", the branch chat-scaffold made. Never create or switch branches in the clone`,
    );
  const head = git(work, ['rev-parse', 'HEAD']).trim();
  if (head !== base && head !== gitConfig(work, 'kit.chat-commit'))
    problems.push(
      'the clone has commits chat-pr did not make; never commit in the clone, chat-pr commits the panel',
    );
  const chatDir = `${c.layout.chat_dir}/`;
  const wiring = wiringFiles(work, base, c);
  const changes = changesIn(work, base);
  const modes = stagedModes(work);
  for (const ch of changes) {
    if (ch.status !== 'D' && modes.get(ch.path) === '120000')
      problems.push(`${ch.path}: a symbolic link; the panel adds plain files`);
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
  const staged = gitShow(work, `:${client}`);
  if (staged === null) problems.push(`${client} is missing`);
  else if (modes.get(client) !== '100644' || staged !== chatClientSource(paths))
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
    const code = stripComments(lines, ch.path);
    for (const r of rules) {
      if (r.files && !r.files.test(ch.path)) continue;
      if (r.skip?.includes(ch.path)) continue;
      const hit = code.findIndex((l) => r.re.test(l));
      if (hit >= 0) problems.push(`${ch.path}: ${r.why}: ${lines[hit].trim()}`);
    }
    for (const l of code)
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
  // check-chat has made sure the clone is on this branch.
  const branch = gitConfig(work, 'kit.chat-branch') ?? chatBranch(c.snapshot);
  const gitEnv = { ...process.env, ...env };
  // A rerun after a failed push or gh finds the panel committed already.
  const head = git(work, ['rev-parse', 'HEAD']).trim();
  if (head === base)
    execFileSync(
      'git',
      [
        'commit',
        '--quiet',
        '-m',
        'Add the chat panel (graph-rag kit, Phase 6)',
      ],
      { cwd: work, env: gitEnv, stdio: ['ignore', 'pipe', 'pipe'] },
    );
  const commit = git(work, ['rev-parse', 'HEAD']).trim();
  git(work, ['config', 'kit.chat-commit', commit]);
  const remote = git(work, ['remote', 'get-url', 'origin']).trim();
  const gh = env.KIT_GH?.trim() || 'gh';
  // GitHub HTTPS pushes use gh's sign-in, never a token in the URL.
  const auth = /^https:\/\/github\.com\//i.test(remote)
    ? [
        '-c',
        'credential.helper=',
        '-c',
        `credential.helper=!${JSON.stringify(gh)} auth git-credential`,
      ]
    : [];
  try {
    execFileSync(
      'git',
      [
        ...auth,
        'push',
        '--quiet',
        '--no-follow-tags',
        'origin',
        `HEAD:refs/heads/${branch}`,
      ],
      {
        cwd: work,
        env: gitEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
  } catch (err) {
    throw new UserError(
      `could not push ${branch}: ${String((err as { stderr?: Buffer }).stderr ?? err).trim()}. Stop and report this: if a chat panel branch exists already, a person closes its pull request and deletes the branch; never do that yourself. After a fix, run chat-pr again on the same clone`,
    );
  }
  const body = chatPrBody(paths, c, files, model);
  let url: string | null = null;
  if (/github\.com[/:]/.test(repo.url)) {
    const bodyFile = join(mkdtempSync(join(tmpdir(), 'kit-pr-')), 'body.md');
    writeFileSync(bodyFile, body);
    const out = execFileSync(
      gh,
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
