// Phase 7: the first screens of the redesign (D36). A script gathers each
// user job's ranking facts (Jira ticket volume, the clients asking, the
// entry points it covers); the screen-ranker role ranks every job; the first
// five are the proposed screens, one per job. A person approves them or
// swaps others in, in redesign/screens/decision.json, naming the evidence
// hash they read; nothing is designed until that decision counts. The
// design brief for the approved screens is a role's, checked here.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { scenarioIndex } from './design.js';
import { exists, toJson, UserError } from './io.js';
import { checkJobs, loadJobInputs, loadJobs } from './jobs.js';
import type { Paths } from './paths.js';
import { loadIssues, ticketText } from './phase2.js';
import { quoteIn } from './roadmap.js';
import { validate } from './schemas.js';
import { loadChecked, loadOptional } from './snapshot.js';
import { sha256 } from './tokens.js';
import type {
  DesignBrief,
  ScreenDecision,
  ScreenInputs,
  ScreenRanking,
  ScreensBrief,
} from './types.js';

/** How many screens Phase 7 designs (D36). */
export const SCREEN_COUNT = 5;

/** Folders of apps/redesign-web/src/app/ that are not screens, and what they hold. */
export const RESERVED_SCREEN_KEYS = new Map([
  ['api', 'its API client'],
  ['ui', 'its reusable components'],
  ['mock-api', "Next.js's route for the mock's answers"],
  ['preview', 'the chat designs preview'],
]);

export const loadScreenInputs = (paths: Paths) =>
  loadChecked<ScreenInputs>(paths.screenInputs, 'screen-inputs');
export const loadScreenRanking = (paths: Paths) =>
  loadChecked<ScreenRanking>(paths.screenRanking, 'screen-ranking');
export const loadScreenDecision = (paths: Paths) =>
  loadChecked<ScreenDecision>(paths.screenDecision, 'screen-decision');

const sorted = (xs: Iterable<string>) => [...new Set(xs)].sort();

/** The evidence a decision is bound to: everything in the inputs but the hash itself. */
export const screenEvidenceHash = (i: Omit<ScreenInputs, 'evidence_hash'>) =>
  sha256(
    JSON.stringify({ snapshot: i.snapshot, count: i.count, jobs: i.jobs }),
  );

/** What the screen-ranker reads, from the checked user jobs and their inputs. */
export function screenInputs(paths: Paths): ScreenInputs {
  if (!exists(paths.jobs))
    throw new UserError(
      'redesign/jobs/jobs.json not found; Phase 6 comes first (prompts/phase6-jobs.md)',
    );
  const failing = checkJobs(paths);
  if (failing.length)
    throw new UserError(
      `redesign/jobs/jobs.json fails check-jobs, so its jobs cannot be ranked; follow prompts/phase6-jobs.md first:\n  ${failing.join('\n  ')}`,
    );
  const jobs = loadJobs(paths);
  const inputs = loadJobInputs(paths);
  const caps = new Map(inputs.capabilities.map((c) => [c.key, c]));
  const out: ScreenInputs['jobs'] = [...jobs.jobs]
    .sort((a, b) => (a.key < b.key ? -1 : 1))
    .map((j) => {
      const own = j.capabilities
        .map((k) => caps.get(k))
        .filter((c): c is NonNullable<typeof c> => !!c);
      const entry = new Map<
        string,
        ScreenInputs['jobs'][0]['entry_points'][0]
      >();
      for (const c of own)
        for (const e of c.endpoints)
          entry.set(e.id, {
            id: e.id,
            call: e.call,
            entry_class: e.entry_class,
            screens: sorted([
              ...(entry.get(e.id)?.screens ?? []),
              ...e.screens,
            ]),
          });
      const tickets = sorted(own.flatMap((c) => c.tickets));
      const clients = sorted(own.flatMap((c) => c.clients));
      const entry_points = [...entry.values()].sort((a, b) =>
        a.id < b.id ? -1 : 1,
      );
      return {
        key: j.key,
        title: j.title,
        role: j.role,
        goal: j.goal,
        capabilities: sorted(j.capabilities),
        use_cases: j.use_cases.map((u) => ({ key: u.key, title: u.title })),
        tickets,
        clients,
        entry_points,
        measures: {
          tickets: tickets.length,
          clients: clients.length,
          entry_points: entry_points.length,
        },
      };
    });
  const body = {
    snapshot: jobs.snapshot,
    count: Math.min(SCREEN_COUNT, out.length),
    jobs: out,
  };
  const result: ScreenInputs = {
    ...body,
    evidence_hash: screenEvidenceHash(body),
  };
  const invalid = validate('screen-inputs', result);
  if (invalid.length)
    throw new Error(
      `inputs.json would not match its schema: ${invalid.join('; ')}`,
    );
  return result;
}

type Job = ScreenInputs['jobs'][number];
const measures = (j: Job) =>
  `${j.measures.tickets} tickets, ${j.measures.clients} clients, ${j.measures.entry_points} entry points`;
/** b beats a on every measure: as many or more of each, and more of one. */
const dominates = (b: Job, a: Job) => {
  const [x, y] = [b.measures, a.measures];
  const ge =
    x.tickets >= y.tickets &&
    x.clients >= y.clients &&
    x.entry_points >= y.entry_points;
  return (
    ge &&
    (x.tickets > y.tickets ||
      x.clients > y.clients ||
      x.entry_points > y.entry_points)
  );
};

/** The reason names the job's key as a word of its own, not inside a longer key. */
const names = (reason: string, key: string) =>
  new RegExp(`(?<![a-z0-9-])${key}(?![a-z0-9-])`).test(reason);

/** Problems with the screen-ranker's ranking, judged against the inputs. */
export function rankingProblems(
  inputs: ScreenInputs,
  ranking: ScreenRanking,
): string[] {
  const problems: string[] = [];
  const jobs = new Map(inputs.jobs.map((j) => [j.key, j]));
  if (ranking.snapshot !== inputs.snapshot)
    problems.push(
      `the ranking is for ${ranking.snapshot}, but the inputs are for ${inputs.snapshot}`,
    );
  const seen = new Set<string>();
  for (const r of ranking.ranking) {
    if (!jobs.has(r.job))
      problems.push(
        `ranking names "${r.job}", which is not a job in the inputs`,
      );
    if (seen.has(r.job)) problems.push(`"${r.job}" is ranked twice`);
    seen.add(r.job);
  }
  for (const j of inputs.jobs)
    if (!seen.has(j.key)) problems.push(`job "${j.key}" is not ranked`);
  // A judgement may go against the numbers, but must say so.
  const ranked = ranking.ranking.filter((r) => jobs.has(r.job));
  for (const [i, r] of ranked.entries()) {
    const a = jobs.get(r.job)!;
    for (const later of ranked.slice(i + 1)) {
      const b = jobs.get(later.job)!;
      if (dominates(b, a) && !names(r.reason, b.key))
        problems.push(
          `"${a.key}" (${measures(a)}) is ranked above "${b.key}" (${measures(b)}), which has as many or more of each; its reason must name ${b.key} and say why`,
        );
    }
  }
  return problems;
}

/** Problems with a decision that names the current evidence: the screens are jobs, as many as the inputs ask. */
export function decisionProblems(
  inputs: ScreenInputs,
  d: ScreenDecision,
): string[] {
  const problems: string[] = [];
  const jobs = new Set(inputs.jobs.map((j) => j.key));
  for (const s of d.screens)
    if (!jobs.has(s))
      problems.push(
        `the decision names "${s}", which is not a job in the inputs`,
      );
  // A screen's code lives in apps/redesign-web/src/app/<key>/, and
  // src/app/api/ is the API client's (D36), src/app/ui/ the reusable
  // components' (D31), src/app/mock-api/ Next.js's route for the mock's
  // answers, src/app/preview/ the chat designs preview.
  for (const [key, why] of RESERVED_SCREEN_KEYS)
    if (d.screens.includes(key))
      problems.push(
        `the decision names "${key}", which is reserved: the redesign app keeps ${why} in src/app/${key}/ (D36); a person renames the job`,
      );
  // A screen's acceptance tests are apps/redesign-web-e2e/src/<key>.spec.ts,
  // and smoke.spec.ts is the shell's smoke test.
  if (d.screens.includes('smoke'))
    problems.push(
      'the decision names "smoke", which is reserved: apps/redesign-web-e2e/src/smoke.spec.ts is the smoke test (D36); a person renames the job',
    );
  if (d.screens.length !== inputs.count)
    problems.push(
      `the decision names ${d.screens.length} screens; Phase 7 designs ${inputs.count} (D36)`,
    );
  return problems;
}

/**
 * Problems with redesign/screens/: the inputs as the tool wrote them (and,
 * when `current`, as it would write them now), the ranking, and a decision
 * made on the evidence in the repo. A decision on other evidence has lapsed;
 * that is a matter for status, not a failure.
 */
export function checkScreens(paths: Paths, o: { current: boolean }): string[] {
  const problems: string[] = [];
  if (!exists(paths.screenInputs)) {
    if (exists(paths.screenRanking) || exists(paths.screenDecision))
      problems.push(
        'redesign/screens/inputs.json is missing; run kit-tools screen-inputs',
      );
    return problems;
  }
  const inputs = loadScreenInputs(paths);
  if (screenEvidenceHash(inputs) !== inputs.evidence_hash)
    problems.push(
      'redesign/screens/inputs.json does not match its evidence_hash; never edit it by hand, run kit-tools screen-inputs',
    );
  if (o.current) {
    const now = screenInputs(paths);
    if (readFileSync(paths.screenInputs, 'utf8') !== toJson(now))
      problems.push(
        'redesign/screens/inputs.json differs from what screen-inputs gives now (the user jobs changed); run kit-tools screen-inputs and the screen-ranker again',
      );
  }
  if (exists(paths.screenRanking))
    problems.push(...rankingProblems(inputs, loadScreenRanking(paths)));
  if (exists(paths.screenDecision)) {
    const d = loadScreenDecision(paths);
    if (d.evidence_hash === inputs.evidence_hash)
      problems.push(...decisionProblems(inputs, d));
  }
  return problems;
}

export interface ScreensState {
  inputs: ScreenInputs | null;
  /** The screens a person approved on the current evidence, in navigation order. */
  approved: string[] | null;
  /** Why no approval counts, when one does not. */
  why: string | null;
}

/**
 * The approval anything downstream may act on: a person's decision naming
 * the evidence the jobs give now. The hash is recomputed, never trusted.
 */
export function screensState(paths: Paths): ScreensState {
  try {
    return screensStateOf(paths);
  } catch (err) {
    // A file that cannot be read is no approval; ci and validate report it.
    return { inputs: null, approved: null, why: (err as Error).message };
  }
}

function screensStateOf(paths: Paths): ScreensState {
  if (!exists(paths.screenInputs))
    return { inputs: null, approved: null, why: 'the jobs are not ranked yet' };
  let now: ScreenInputs;
  try {
    now = screenInputs(paths);
  } catch (err) {
    return { inputs: null, approved: null, why: (err as Error).message };
  }
  const committed = loadOptional<ScreenInputs>(
    paths.screenInputs,
    'screen-inputs',
  );
  // The hash is recomputed from the file, never taken as written.
  if (
    !committed ||
    screenEvidenceHash(committed) !== now.evidence_hash ||
    committed.evidence_hash !== now.evidence_hash
  )
    return {
      inputs: now,
      approved: null,
      why: 'the user jobs changed since the screens were ranked',
    };
  if (!exists(paths.screenDecision))
    return {
      inputs: now,
      approved: null,
      why: 'no person has approved the screens yet',
    };
  let d: ScreenDecision;
  try {
    d = loadScreenDecision(paths);
  } catch (err) {
    // An unreadable decision is no approval; validate and ci report it.
    return { inputs: now, approved: null, why: (err as Error).message };
  }
  if (d.evidence_hash !== now.evidence_hash)
    return {
      inputs: now,
      approved: null,
      why: `the decision names evidence ${d.evidence_hash}, not the current ${now.evidence_hash}`,
    };
  const bad = decisionProblems(now, d);
  if (bad.length) return { inputs: now, approved: null, why: bad.join('; ') };
  return { inputs: now, approved: d.screens, why: null };
}

/** The approved screens, or a UserError saying why nothing may be designed yet. */
export function requireApprovedScreens(paths: Paths): string[] {
  const s = screensState(paths);
  if (!s.approved)
    throw new UserError(
      `no approval of the screens counts (${s.why}); nothing is designed until a person approves them in redesign/screens/decision.json`,
    );
  return s.approved;
}

// ---------------------------------------------------------------------------
// The design brief for the approved screens
// ---------------------------------------------------------------------------

/** Every problem with redesign/screens/brief.json: approved screens only, real endpoints, quotes found. */
export function checkScreensBrief(paths: Paths): string[] {
  const problems: string[] = [];
  let approved: string[];
  try {
    approved = requireApprovedScreens(paths);
  } catch (err) {
    return [(err as Error).message];
  }
  const brief = loadChecked<ScreensBrief>(
    paths.brief('screens'),
    'screens-brief',
  );
  const inputs = loadScreenInputs(paths);
  const jobs = new Map(inputs.jobs.map((j) => [j.key, j]));
  if (brief.snapshot !== inputs.snapshot)
    problems.push(
      `the brief is for ${brief.snapshot}, but the screens were ranked for ${inputs.snapshot}`,
    );
  const chatKeys = new Set(
    loadOptional<DesignBrief>(paths.brief('chat'), 'design-brief')?.screens.map(
      (s) => s.key,
    ) ?? [],
  );
  const scenarios = scenarioIndex(paths, inputs.snapshot);
  const issues = exists(paths.issues) ? loadIssues(paths) : new Map();
  const keys = new Set<string>();
  for (const s of brief.screens) {
    const at = `screen "${s.key}"`;
    if (keys.has(s.key)) problems.push(`${at}: key used twice`);
    keys.add(s.key);
    if (!approved.includes(s.key)) {
      problems.push(
        `${at}: not one of the screens a person approved (${approved.join(', ')})`,
      );
      continue;
    }
    if (chatKeys.has(s.key))
      problems.push(
        `${at}: the chat brief has a screen with this key; Claude Design exports share redesign/inputs/claude-design/<key>/`,
      );
    const job = jobs.get(s.key)!;
    const own = new Set(job.entry_points.map((e) => e.id));
    for (const e of s.endpoints)
      if (!own.has(e))
        problems.push(
          `${at}: endpoint ${e} is not an entry point of the job's capabilities (${[...own].join(', ') || 'none'})`,
        );
    if (own.size && !s.endpoints.length)
      problems.push(`${at}: names none of the job's endpoints it calls`);
    const caps = new Set(job.capabilities);
    const tickets = new Set(job.tickets);
    for (const q of s.examples) {
      const scenario = scenarios.get(q.source);
      if (scenario && caps.has(scenario.capability)) {
        if (!quoteIn(q.quote, scenario.text))
          problems.push(`${at}: "${q.quote}" is not in scenario ${q.source}`);
      } else if (tickets.has(q.source)) {
        const issue = issues.get(q.source);
        if (!issue)
          problems.push(`${at}: ticket ${q.source} is not in jira/issues.json`);
        else if (!quoteIn(q.quote, ticketText(issue)))
          problems.push(`${at}: "${q.quote}" is not in ticket ${q.source}`);
      } else
        problems.push(
          `${at}: ${q.source} is neither a scenario nor a ticket of the job's capabilities`,
        );
    }
  }
  for (const a of approved)
    if (!keys.has(a))
      problems.push(`approved screen "${a}" has no entry in the brief`);
  return problems;
}

// ---------------------------------------------------------------------------
// Pull request rule
// ---------------------------------------------------------------------------

export interface ScreenDeciderRules {
  author?: string;
  /** Logins allowed to approve the screens; anyone when empty. */
  deciders?: string[];
}

/**
 * The approval is a person's: a pull request that changes
 * redesign/screens/decision.json changes nothing else under
 * redesign/screens/ or redesign/jobs/, names the evidence in the repo, and
 * (in CI) is signed by its author, who must be a screen decider when they
 * are configured. The file is never deleted.
 */
export function checkScreenDecisionPr(
  root: string,
  changed: string[],
  rules: ScreenDeciderRules = {},
): string[] {
  const file = 'redesign/screens/decision.json';
  if (!changed.includes(file)) return [];
  const path = join(root, file);
  if (!exists(path))
    return [
      `${file} was deleted; the approval is a person's record, so a person changes it instead`,
    ];
  const problems: string[] = [];
  const others = changed.filter(
    (f) =>
      f !== file &&
      (f.startsWith('redesign/screens/') || f.startsWith('redesign/jobs/')),
  );
  if (others.length)
    problems.push(
      `${file} is set in a pull request that also changes ${others.join(', ')}; a person approves the screens in a pull request that changes nothing else under redesign/screens/ or redesign/jobs/`,
    );
  let d: ScreenDecision;
  try {
    d = JSON.parse(readFileSync(path, 'utf8')) as ScreenDecision;
  } catch (err) {
    return [
      ...problems,
      `${file} is not valid JSON: ${(err as Error).message}`,
    ];
  }
  const invalid = validate('screen-decision', d);
  if (invalid.length)
    return [
      ...problems,
      `${file} does not match its schema: ${invalid.join('; ')}`,
    ];
  const inputsPath = join(root, 'redesign', 'screens', 'inputs.json');
  let inputs: ScreenInputs | null = null;
  try {
    inputs = exists(inputsPath)
      ? (JSON.parse(readFileSync(inputsPath, 'utf8')) as ScreenInputs)
      : null;
  } catch (err) {
    return [
      ...problems,
      `redesign/screens/inputs.json is not valid JSON: ${(err as Error).message}`,
    ];
  }
  if (!inputs)
    problems.push(
      `${file} is set, but there is no redesign/screens/inputs.json`,
    );
  else if (d.evidence_hash !== inputs.evidence_hash)
    problems.push(
      `${file} names evidence ${d.evidence_hash}, not the screens' ${inputs.evidence_hash}; copy evidence_hash from redesign/screens/inputs.json after reading the ranking`,
    );
  else
    problems.push(...decisionProblems(inputs, d).map((p) => `${file}: ${p}`));
  if (rules.author) {
    if (d.by !== rules.author)
      problems.push(
        `${file} is signed "${d.by}" but the pull request is by ${rules.author}; approve in your own pull request, signed with your login`,
      );
    if (rules.deciders?.length && !rules.deciders.includes(rules.author))
      problems.push(
        `${file}: ${rules.author} is not one of the screen deciders (SCREEN_DECIDERS, else ROADMAP_DECIDERS); only they approve the screens`,
      );
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

const cell = (s: string) => s.replaceAll('|', '\\|').replaceAll('\n', ' ');

/** The ranking as Markdown, for the pull request description and the person deciding. */
export function screensMarkdown(paths: Paths): string {
  if (!exists(paths.screenInputs))
    throw new UserError(
      'redesign/screens/inputs.json not found; run kit-tools screen-inputs',
    );
  const inputs = loadScreenInputs(paths);
  const ranking = loadOptional<ScreenRanking>(
    paths.screenRanking,
    'screen-ranking',
  );
  const state = screensState(paths);
  const jobs = new Map(inputs.jobs.map((j) => [j.key, j]));
  const ranked = ranking
    ? [...new Set(ranking.ranking.map((r) => r.job))].filter((k) => jobs.has(k))
    : [];
  // Jobs the ranking leaves out still appear, after the ranked ones.
  const order = [
    ...ranked,
    ...inputs.jobs.map((j) => j.key).filter((k) => !ranked.includes(k)),
  ];
  const reasons = new Map(ranking?.ranking.map((r) => [r.job, r.reason]) ?? []);
  const proposed = order.slice(0, inputs.count);
  const lines = [
    `# The first screens of the redesign (${inputs.snapshot})`,
    '',
    `${inputs.jobs.length} user jobs ranked${ranking ? ` by ${ranking.model}` : ''}; the first ${inputs.count} are proposed, one screen per job. ` +
      'Nothing is designed until a person approves them or swaps others in. ' +
      'The designs that follow come from AI design tools, which can hallucinate: they are a starting point for how the app could look, not a specification.',
    '',
    '| Rank | Job | Role | Tickets | Clients | Entry points | Proposed | Why |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...order.map((k, i) => {
      const j = jobs.get(k)!;
      return `| ${i + 1} | ${cell(j.title)} (\`${k}\`) | ${j.role} | ${j.measures.tickets} | ${j.measures.clients} | ${j.measures.entry_points} | ${i < inputs.count ? 'yes' : ''} | ${cell(reasons.get(k) ?? '')} |`;
    }),
    '',
    `Evidence hash: \`${inputs.evidence_hash}\``,
    '',
  ];
  for (const k of order) {
    const j = jobs.get(k)!;
    lines.push(`## ${j.title} (\`${k}\`)`, '', j.goal, '');
    lines.push(`- Role: ${j.role}; capabilities: ${j.capabilities.join(', ')}`);
    lines.push(
      `- Use cases: ${j.use_cases.map((u) => u.title).join('; ') || 'none'}`,
    );
    if (j.tickets.length) lines.push(`- Tickets: ${j.tickets.join(', ')}`);
    if (j.clients.length) lines.push(`- Clients: ${j.clients.join(', ')}`);
    for (const e of j.entry_points)
      lines.push(
        `- ${e.id} \`${e.call}\` (${e.entry_class})${e.screens.length ? `, called from ${e.screens.join(', ')}` : ''}`,
      );
    lines.push('');
  }
  lines.push(
    '## Approving',
    '',
    state.approved
      ? `Approved by a person: ${state.approved.join(', ')}.`
      : `No approval counts yet (${state.why}).`,
    '',
    'Read the ranking above, then open your own pull request that adds or changes only `redesign/screens/decision.json`, signed with your login. List the jobs to design, in navigation order: keep the proposed ones or swap others in. Copy the evidence hash above: a decision counts only for the evidence it names.',
    '',
    '```json',
    JSON.stringify(
      {
        screens: proposed,
        by: '<your login>',
        date: '<yyyy-mm-dd>',
        note: null,
        evidence_hash: inputs.evidence_hash,
      },
      null,
      2,
    ),
    '```',
    '',
  );
  return lines.join('\n');
}
