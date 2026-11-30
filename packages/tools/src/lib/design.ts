// Phase 5.5: the theme files, the design brief's checks and normalize-design
// over a subject's screens. Model output (the brief) is checked here; the
// design tool's output (HTML) is normalized here. Everything is deterministic,
// so CI recomputes it and compares.

import { readFileSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { loadConfig } from './config.js';
import { loadableSnapshots } from './graph-inputs.js';
import { exists, listFiles, UserError, writeJson, writeText } from './io.js';
import { normalizeHtml, provisionalTokens } from './normalize.js';
import type { Paths } from './paths.js';
import { loadIssues, ticketText } from './phase2.js';
import { quoteIn } from './roadmap.js';
import { validate } from './schemas.js';
import {
  dataIds,
  loadChecked,
  loadInventories,
  loadOptional,
  loadScenarioIds,
  loadScenarios,
} from './snapshot.js';
import {
  designMd,
  parseTokens,
  sha256,
  themeCss,
  type TokenSet,
} from './tokens.js';
import { scenarioIdOf } from '../commands/ledger.js';
import {
  type ClientProjection,
  type DesignBrief,
  type DesignNormalize,
  type ScreensBrief,
  TRIAGE_OUTCOMES,
} from './types.js';

const rel = (paths: Paths, p: string) =>
  relative(paths.root, p).split('\\').join('/');

// ---------------------------------------------------------------------------
// Tokens and theme
// ---------------------------------------------------------------------------

export interface LoadedTokens {
  path: string;
  provisional: boolean;
  set: TokenSet;
}

/** Where the company tokens are: DESIGN_TOKENS_PATH (relative to the repo, or absolute), else inputs/design/tokens.json. */
export function companyTokensPath(
  paths: Paths,
  env: NodeJS.ProcessEnv = {},
): string {
  const set = env.DESIGN_TOKENS_PATH?.trim();
  if (!set) return paths.designTokens;
  const path = isAbsolute(set) ? set : join(paths.root, set);
  if (!exists(path))
    throw new UserError(
      `DESIGN_TOKENS_PATH is ${set}, but there is no file there; fix it or unset it`,
    );
  return path;
}

/** The company tokens (DESIGN_TOKENS_PATH, default inputs/design/tokens.json), else the provisional ones, else null. */
export function loadTokens(
  paths: Paths,
  env: NodeJS.ProcessEnv = {},
): LoadedTokens | null {
  const company = companyTokensPath(paths, env);
  for (const [path, provisional] of [
    [company, false],
    [paths.provisionalTokens, true],
  ] as const) {
    if (!exists(path)) continue;
    const text = readFileSync(path, 'utf8');
    return {
      path: rel(paths, path),
      provisional,
      set: parseTokens(text, rel(paths, path)),
    };
  }
  return null;
}

export function themeFiles(tokens: LoadedTokens): {
  theme: string;
  md: string;
} {
  const source = { path: tokens.path, provisional: tokens.provisional };
  return {
    theme: themeCss(tokens.set, source),
    md: designMd(tokens.set, source),
  };
}

/** Problems with redesign/theme.css and DESIGN.md: missing, or not what the tokens give. */
export function themeDrift(paths: Paths, env: NodeJS.ProcessEnv): string[] {
  const tokens = loadTokens(paths, env);
  if (!tokens)
    return exists(paths.theme) || exists(paths.designMd)
      ? [
          'redesign/theme.css or DESIGN.md exists but there are no tokens; run kit-tools design-theme',
        ]
      : [];
  const want = themeFiles(tokens);
  const out: string[] = [];
  for (const [path, text] of [
    [paths.theme, want.theme],
    [paths.designMd, want.md],
  ] as const) {
    if (!exists(path))
      out.push(`${rel(paths, path)} is missing; run kit-tools design-theme`);
    else if (readFileSync(path, 'utf8') !== text)
      out.push(
        `${rel(paths, path)} differs from ${tokens.path}; never edit it by hand, run kit-tools design-theme`,
      );
  }
  return out;
}

// ---------------------------------------------------------------------------
// Scenarios, for quotes
// ---------------------------------------------------------------------------

export interface ScenarioEntry {
  id: string;
  endpoint: string;
  capability: string;
  title: string;
  status: 'observed' | 'intended';
  ui_routes: string[];
  steps: string[];
  text: string;
}

/** Every scenario of a snapshot by permanent id, read from its scenario files. */
export function scenarioIndex(
  paths: Paths,
  snapshot: string,
): Map<string, ScenarioEntry> {
  const ids = loadScenarioIds(paths);
  const out = new Map<string, ScenarioEntry>();
  for (const endpoint of dataIds(paths, snapshot, 'scenarios')) {
    const file = loadScenarios(paths, snapshot, endpoint);
    if (!file) continue;
    for (const s of file.scenarios) {
      const id = scenarioIdOf(ids, endpoint, s.title);
      if (!id) continue;
      const steps = s.steps.map((st) => `${st.kw} ${st.text}`);
      out.set(id, {
        id,
        endpoint,
        capability: file.capability,
        title: s.title,
        status: s.status,
        ui_routes: s.ui_routes,
        steps,
        text: [s.title, ...steps].join('\n'),
      });
    }
  }
  return out;
}

/** The newest snapshot with records the graph can load. */
export function latestSnapshot(paths: Paths): string {
  const config = loadConfig(paths);
  const s = loadableSnapshots(paths, config).at(-1);
  if (!s)
    throw new UserError(
      'no snapshot has a manifest, taxonomy and ledger yet; finish Phase 1 first',
    );
  return s;
}

/** The frontend repo the chat goes into: config chat.repo, else the only frontend repo. */
export function chatRepo(paths: Paths): string {
  const config = loadConfig(paths);
  if (config.chat) return config.chat.repo;
  const fronts = config.repos.filter((r) => r.role === 'frontend');
  if (fronts.length === 1) return fronts[0].id;
  throw new UserError(
    fronts.length
      ? `several frontend repos (${fronts.map((r) => r.id).join(', ')}); set chat.repo in capabilities.config.yaml (CHAT_FRONTEND_REPO)`
      : 'no frontend repo in capabilities.config.yaml; the chat panel needs one',
  );
}

// ---------------------------------------------------------------------------
// The design brief
// ---------------------------------------------------------------------------

/** Fields of the triage service's answers (packages/graph: TriageResult, /screen). */
export const ANSWER_FIELDS = [
  'outcome',
  'reason',
  'question',
  'snapshot',
  'scenarios',
  'changes',
  'similar_tickets',
  'evidence',
  'dropped',
  'model',
  'route',
  'routes',
];
/** Fields only staff ever see; the client projection never returns them. */
export const INTERNAL_FIELDS = [
  'changes',
  'similar_tickets',
  'evidence',
  'dropped',
  'model',
];
const REQUIRED_STATES = ['closed', 'open', 'loading', 'answer', 'error'];

/** The design subjects: the Phase 5.5 chat panel and the Phase 7 screens. */
export const DESIGN_SUBJECTS = ['chat', 'screens'] as const;
export type DesignSubject = (typeof DESIGN_SUBJECTS)[number];

export function designSubject(subject: string): DesignSubject {
  if (!(DESIGN_SUBJECTS as readonly string[]).includes(subject))
    throw new UserError(
      `unknown design subject "${subject}"; one of ${DESIGN_SUBJECTS.join(', ')}`,
    );
  return subject as DesignSubject;
}

/** A subject's design brief, checked against its own schema. */
export function loadBrief(paths: Paths, subject?: 'chat'): DesignBrief;
export function loadBrief(paths: Paths, subject: 'screens'): ScreensBrief;
export function loadBrief(
  paths: Paths,
  subject: string,
): DesignBrief | ScreensBrief;
export function loadBrief(
  paths: Paths,
  subject = 'chat',
): DesignBrief | ScreensBrief {
  return designSubject(subject) === 'screens'
    ? loadChecked<ScreensBrief>(paths.brief(subject), 'screens-brief')
    : loadChecked<DesignBrief>(paths.brief(subject), 'design-brief');
}

/** The subjects that have a brief, in a fixed order. */
export const subjectsWithBriefs = (paths: Paths): DesignSubject[] =>
  DESIGN_SUBJECTS.filter((s) => exists(paths.brief(s)));

/** The screen keys of a subject's brief. */
export const briefKeys = (paths: Paths, subject: string) =>
  loadBrief(paths, subject).screens.map((s) => s.key);

/**
 * What a client-facing prompt must not carry: ticket keys, the text of a
 * ticket, or the internal records a client never sees. Saying a state shows
 * "no ticket numbers" is fine; naming them is not.
 */
function internalPhrases(
  issues: Map<string, { summary?: string }>,
): (prompt: string) => string[] {
  const summaries = [...issues.values()]
    .map((i) => i.summary?.trim())
    .filter((x): x is string => !!x && x.length >= 16)
    .map((x) => x.toLowerCase());
  const words =
    /\b(?:(?:similar|related|linked|matching) (?:tickets?|issues?)|pull requests?|commits?|source code|stack traces?|jira)\b/gi;
  return (prompt) => {
    const out = new Set<string>();
    for (const m of prompt.matchAll(/\b[A-Z][A-Z0-9]{1,9}-\d+\b/g))
      out.add(`ticket key ${m[0]}`);
    for (const m of prompt.matchAll(words)) out.add(`"${m[0]}"`);
    const lower = prompt.toLowerCase();
    for (const summary of summaries)
      if (lower.includes(summary)) out.add(`ticket text "${summary}"`);
    return [...out];
  };
}

/** Every problem with redesign/chat/brief.json: states covered, fields real, quotes found, clients shown nothing internal. */
export function checkBrief(paths: Paths): string[] {
  const brief = loadBrief(paths);
  const problems: string[] = [];
  const config = loadConfig(paths);
  if (!loadableSnapshots(paths, config).includes(brief.snapshot))
    problems.push(`snapshot ${brief.snapshot} has no loadable records`);
  let repo: string | null = null;
  try {
    repo = chatRepo(paths);
  } catch (err) {
    problems.push((err as Error).message);
  }
  if (repo && brief.repo !== repo)
    problems.push(
      `the brief is for ${brief.repo}, but the chat goes into ${repo}`,
    );
  const scenarios = scenarioIndex(paths, brief.snapshot);
  const issues = exists(paths.issues) ? loadIssues(paths) : new Map();

  // Client mode is built in the same phase as internal mode (D29).
  for (const a of ['internal', 'client'] as const)
    if (!brief.audiences.includes(a))
      problems.push(
        `the brief's audiences leave out ${a}; the panel serves both staff and clients (D29)`,
      );
  const projection = loadOptional<ClientProjection>(
    join(paths.root, 'client-projection.yaml'),
    'client-projection',
    true,
  );
  const internalText = internalPhrases(issues);

  const keys = new Set<string>();
  for (const s of brief.screens) {
    const at = `screen "${s.key}"`;
    if (keys.has(s.key)) problems.push(`${at}: key used twice`);
    keys.add(s.key);
    if (s.state === 'result' && !s.outcome)
      problems.push(`${at}: a result state names the outcome it shows`);
    if (s.state !== 'result' && s.outcome)
      problems.push(`${at}: only a result state names an outcome`);
    if (s.audience !== 'internal' && !brief.audiences.includes('client'))
      problems.push(
        `${at}: audience ${s.audience}, but the brief's audiences leave out client`,
      );
    if (s.audience !== 'client' && !brief.audiences.includes('internal'))
      problems.push(
        `${at}: audience ${s.audience}, but the brief's audiences leave out internal`,
      );
    for (const f of s.shows) {
      if (!ANSWER_FIELDS.includes(f))
        problems.push(
          `${at}: shows "${f}", which no answer of the triage service has (${ANSWER_FIELDS.join(', ')})`,
        );
      else if (s.audience !== 'internal' && INTERNAL_FIELDS.includes(f))
        problems.push(
          `${at}: a client sees this state, but "${f}" is internal only`,
        );
    }
    if (s.audience !== 'internal')
      for (const hit of internalText(s.prompt))
        problems.push(
          `${at}: a client sees this state, but its prompt carries internal detail: ${hit}`,
        );
    if (
      s.state === 'result' &&
      s.outcome === 'unclear' &&
      !s.shows.includes('question')
    )
      problems.push(`${at}: an unclear result shows the question to ask back`);
    for (const q of s.examples) {
      const scenario = scenarios.get(q.source);
      const issue = issues.get(q.source);
      if (scenario) {
        if (!quoteIn(q.quote, scenario.text))
          problems.push(`${at}: "${q.quote}" is not in scenario ${q.source}`);
        if (s.audience !== 'internal') {
          const shown = projection?.capabilities.find(
            (c) => c.capability === scenario.capability,
          );
          if (!projection)
            problems.push(
              `${at}: a client sees this state, but there is no client-projection.yaml to say which scenarios clients may see`,
            );
          else if (
            shown?.tenants !== 'all' ||
            !projection.statuses.includes(scenario.status)
          )
            problems.push(
              `${at}: a client sees this state, but client-projection.yaml does not show scenario ${q.source} to every client`,
            );
        }
      } else if (issue) {
        if (s.audience !== 'internal')
          problems.push(
            `${at}: a client sees this state, so its examples quote scenarios, not ticket ${q.source}`,
          );
        else if (!quoteIn(q.quote, ticketText(issue)))
          problems.push(`${at}: "${q.quote}" is not in ticket ${q.source}`);
      } else
        problems.push(
          `${at}: ${q.source} is neither a scenario of ${brief.snapshot} nor a ticket`,
        );
    }
  }
  const has = (state: string, audience: 'internal' | 'client') =>
    brief.screens.some(
      (s) =>
        s.state === state && (s.audience === audience || s.audience === 'both'),
    );
  for (const audience of brief.audiences) {
    for (const state of REQUIRED_STATES)
      if (!has(state, audience))
        problems.push(`no "${state}" state for the ${audience} audience`);
    for (const outcome of TRIAGE_OUTCOMES)
      if (
        !brief.screens.some(
          (s) =>
            s.state === 'result' &&
            s.outcome === outcome &&
            (s.audience === audience || s.audience === 'both'),
        )
      )
        problems.push(
          `no result state for "${outcome}" for the ${audience} audience`,
        );
  }
  if (brief.audiences.includes('client') && !has('report-sent', 'client'))
    problems.push(
      'no "report-sent" state for the client audience: client reports go to the support team',
    );
  if (!brief.screens.some((s) => s.examples.length))
    problems.push('no state quotes an example from the scenarios or tickets');
  return problems;
}

// ---------------------------------------------------------------------------
// normalize-design
// ---------------------------------------------------------------------------

export interface DesignSource {
  screen: string;
  source: 'stitch' | 'claude-design';
  path: string;
}

/** Where each screen's HTML comes from: a person's Claude Design export wins over Stitch's. */
export function designSources(
  paths: Paths,
  subject: string,
  screens: string[],
): { found: DesignSource[]; missing: string[] } {
  const found: DesignSource[] = [];
  const missing: string[] = [];
  for (const screen of screens) {
    const claude = paths.claudeDesign(screen);
    const html = listFiles(claude).find((f) => /(^|\/)index\.html?$/i.test(f));
    if (html) {
      found.push({
        screen,
        source: 'claude-design',
        path: join(claude, html),
      });
      continue;
    }
    const stitch = join(paths.designDir(subject, screen), 'source.html');
    if (exists(stitch)) found.push({ screen, source: 'stitch', path: stitch });
    else missing.push(screen);
  }
  return { found, missing };
}

export interface NormalizedScreen {
  screen: string;
  html: string;
  record: DesignNormalize;
}

/**
 * Normalize every screen of a subject. Without company tokens, the
 * provisional tokens are derived from the designs first (D33) and written,
 * unless `write` is false.
 */
export function normalizeSubject(
  paths: Paths,
  env: NodeJS.ProcessEnv,
  subject: string,
  screens: string[],
  o: { write: boolean },
): {
  results: NormalizedScreen[];
  missing: string[];
  provisionalWritten: boolean;
  /** The provisional tokens the designs give, when there is no company theme. */
  provisionalText: string | null;
} {
  const { found, missing } = designSources(paths, subject, screens);
  // Without a company theme, the provisional tokens are always taken afresh
  // from the current designs, so a regenerated screen never goes unmapped.
  // There is one theme, so they come from every subject's designs (the chat
  // first), whichever subject is being normalized.
  const hasCompany = exists(companyTokensPath(paths, env));
  let tokens = hasCompany ? loadTokens(paths, env) : null;
  let provisionalWritten = false;
  let provisionalText: string | null = null;
  if (!tokens) {
    const all = subjectsWithBriefs(paths).flatMap((s) =>
      s === subject
        ? found
        : designSources(paths, s, briefKeys(paths, s)).found,
    );
    if (!subjectsWithBriefs(paths).includes(subject as DesignSubject))
      all.push(...found);
    if (!all.length)
      return {
        results: [],
        missing,
        provisionalWritten: false,
        provisionalText: null,
      };
    const json = provisionalTokens(
      all.map((f) => readFileSync(f.path, 'utf8')),
    );
    const text = `${JSON.stringify(json, null, 2)}\n`;
    provisionalText = text;
    const current = exists(paths.provisionalTokens)
      ? readFileSync(paths.provisionalTokens, 'utf8')
      : null;
    if (o.write && current !== text) {
      writeText(paths.provisionalTokens, text);
      provisionalWritten = true;
    }
    tokens = {
      path: rel(paths, paths.provisionalTokens),
      provisional: true,
      set: parseTokens(text, rel(paths, paths.provisionalTokens)),
    };
  }
  const results: NormalizedScreen[] = [];
  for (const f of found) {
    const dir = paths.designDir(subject, f.screen);
    const source = readFileSync(f.path, 'utf8');
    const { html, report } = normalizeHtml({
      html: source,
      tokens: tokens.set.tokens,
      themeHref: relative(dir, paths.theme).split('\\').join('/'),
    });
    const record: DesignNormalize = {
      screen: f.screen,
      source: f.source,
      source_path: rel(paths, f.path),
      source_hash: sha256(source),
      tokens: {
        path: tokens.path,
        hash: tokens.set.hash,
        provisional: tokens.provisional,
      },
      ...report,
    };
    const invalid = validate('design-normalize', record);
    if (invalid.length)
      throw new Error(
        `normalize.json would not match its schema: ${invalid.join('; ')}`,
      );
    if (o.write) {
      writeJson(join(dir, 'normalize.json'), record);
      if (!report.unmapped.length)
        writeText(join(dir, 'normalized.html'), html);
    }
    results.push({ screen: f.screen, html, record });
  }
  return { results, missing, provisionalWritten, provisionalText };
}

/** Problems with the normalized files of a subject: missing, unmapped values, or not what the tool gives. */
export function normalizeDrift(
  paths: Paths,
  env: NodeJS.ProcessEnv,
  subject: string,
  screens: string[],
): string[] {
  const out: string[] = [];
  const { results, missing, provisionalText } = normalizeSubject(
    paths,
    env,
    subject,
    screens,
    { write: false },
  );
  if (
    provisionalText !== null &&
    (!exists(paths.provisionalTokens) ||
      readFileSync(paths.provisionalTokens, 'utf8') !== provisionalText)
  )
    out.push(
      `${rel(paths, paths.provisionalTokens)} differs from what normalize-design takes from the designs; never edit it by hand`,
    );
  for (const m of missing)
    if (exists(join(paths.designDir(subject, m), 'normalize.json')))
      out.push(
        `${subject}/${m}: normalize.json exists but its source HTML does not`,
      );
  for (const r of results) {
    const dir = paths.designDir(subject, r.screen);
    const at = rel(paths, dir);
    const record = loadOptional<DesignNormalize>(
      join(dir, 'normalize.json'),
      'design-normalize',
    );
    if (!record) {
      out.push(`${at}: not normalized; run kit-tools normalize-design`);
      continue;
    }
    if (JSON.stringify(record) !== JSON.stringify(r.record))
      out.push(
        `${at}/normalize.json differs from what normalize-design gives now; run kit-tools normalize-design`,
      );
    for (const u of r.record.unmapped)
      out.push(`${at}: ${u.what} (${u.value}) maps onto no token`);
    const normalized = join(dir, 'normalized.html');
    if (!r.record.unmapped.length) {
      if (!exists(normalized))
        out.push(
          `${at}/normalized.html is missing; run kit-tools normalize-design`,
        );
      else if (readFileSync(normalized, 'utf8') !== r.html)
        out.push(
          `${at}/normalized.html differs from what normalize-design gives; never edit it by hand`,
        );
    }
  }
  return out;
}

/** The screens of a subject's brief that have normalized HTML and nothing unmapped. */
export function normalizedScreens(paths: Paths, subject: string): string[] {
  if (!exists(paths.brief(subject))) return [];
  return loadBrief(paths, subject)
    .screens.map((s) => s.key)
    .filter((key) => {
      const dir = paths.designDir(subject, key);
      const record = loadOptional<DesignNormalize>(
        join(dir, 'normalize.json'),
        'design-normalize',
      );
      return (
        !!record &&
        !record.unmapped.length &&
        exists(join(dir, 'normalized.html'))
      );
    });
}

/** The existing app's screens, from the frontend inventory at the snapshot. */
export function appRoutes(paths: Paths, snapshot: string, repo: string) {
  const config = loadConfig(paths);
  return loadInventories(paths, config, snapshot)
    .filter((i) => i.repo === repo)
    .flatMap((i) => (i.routes ?? []).map((r) => r.path))
    .sort();
}
