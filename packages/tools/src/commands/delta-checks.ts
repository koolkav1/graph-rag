// Phase 2 gates. Like the Phase 1 checks they never repair anything: they
// report and fail, and no flag skips them.

import { checkoutPath, loadConfig, repoById } from '../lib/config.js';
import {
  type Command,
  type Ctx,
  list,
  report,
  required,
} from '../lib/command.js';
import { git } from '../lib/git.js';
import { UserError } from '../lib/io.js';
import type { Paths } from '../lib/paths.js';
import {
  dayOf,
  fromOf,
  loadChanges,
  loadDelta,
  loadDeltaVerify,
  loadIssues,
  loadMatches,
  refsNeedingMatch,
  scenarioShape,
  StepGit,
  ticketText,
  ticketsOf,
} from '../lib/phase2.js';
import {
  loadEvidence,
  loadLedger,
  loadOptional,
  loadScenarioIds,
  loadScenarios,
} from '../lib/snapshot.js';
import type {
  Changes,
  Config,
  Delta,
  DeltaVerify,
  Evidence,
  Issue,
  Ledger,
  LedgerRow,
  Matches,
  ScenarioFile,
  ScenarioIdRow,
} from '../lib/types.js';
import { scenarioIdOf } from './ledger.js';

const MIN_QUOTE = 4;

/** Message and patch of a commit, for checking that a quote came from it. */
export type CommitReader = (repo: string, sha: string) => string;

/**
 * The text a quote may come from: the commit message, the new side of its
 * diff and the old side, each without the diff's +, - and space prefixes, so
 * a quote of several consecutive lines matches. Sections and hunks are joined
 * with a NUL line, so no quote spans two of them.
 */
export function commitQuoteText(raw: string): string {
  const cut = raw.indexOf('\0');
  const message = (cut < 0 ? raw : raw.slice(0, cut)).trim();
  const diff = cut < 0 ? '' : raw.slice(cut + 1);
  const newSide: string[] = [];
  const oldSide: string[] = [];
  let inHunk = false;
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) {
      inHunk = false;
      continue;
    }
    if (line.startsWith('@@')) {
      inHunk = true;
      newSide.push('\0');
      oldSide.push('\0');
      continue;
    }
    if (!inHunk) continue;
    const body = line.slice(1);
    if (line.startsWith(' ')) {
      newSide.push(body);
      oldSide.push(body);
    } else if (line.startsWith('+')) newSide.push(body);
    else if (line.startsWith('-')) oldSide.push(body);
  }
  return [message, newSide.join('\n'), oldSide.join('\n')].join('\n\0\n');
}

export function gitCommitReader(paths: Paths, config: Config): CommitReader {
  const cache = new Map<string, string>();
  return (repo, sha) => {
    const key = `${repo}\0${sha}`;
    if (!cache.has(key))
      cache.set(
        key,
        commitQuoteText(
          git(checkoutPath(paths, repoById(config, repo)), [
            'show',
            '--no-color',
            '--no-ext-diff',
            // A merge shows its change against the first parent, not a combined diff.
            '--diff-merges=first-parent',
            '--format=%s%n%n%b%x00',
            sha,
          ]),
        ),
      );
    return cache.get(key)!;
  };
}

// ---------------------------------------------------------------------------
// check-matches
// ---------------------------------------------------------------------------

const same = (a: string | null | undefined, b: string | null | undefined) =>
  !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Every match must rest on quotes that are really in the ticket and the code
 * or commit, and its confidence is recomputed from its signals: high is three
 * or more signal types including a, medium is two including a. Anything less
 * is not a match. Pass a null reader to skip reading commits from git.
 */
export function matchProblems(
  changes: Changes,
  matches: Matches,
  issues: Map<string, Issue>,
  read: CommitReader | null,
): string[] {
  const problems: string[] = [];
  const needing = new Set(refsNeedingMatch(changes));
  const commitsOf = (ref: string) =>
    changes.endpoints.find((e) => e.endpoint_id === ref)?.commits ??
    changes.unattached.find((u) => u.id === ref)?.commits ??
    [];
  const meta = new Map(changes.commits.map((c) => [c.sha, c]));
  const mentioned = new Set<string>();
  const pairs = new Set<string>();

  for (const [i, m] of matches.matches.entries()) {
    const at = `match ${i} (${m.change_ref} -> ${m.ticket_key})`;
    // A rejected match accounts for nothing: the change must then be untracked.
    if (m.decision !== 'rejected') mentioned.add(m.change_ref);
    if (!needing.has(m.change_ref)) {
      problems.push(
        `${at}: ${m.change_ref} is not a change without a ticket key`,
      );
      continue;
    }
    if (pairs.has(`${m.change_ref} ${m.ticket_key}`))
      problems.push(`${at}: listed twice`);
    pairs.add(`${m.change_ref} ${m.ticket_key}`);
    const issue = issues.get(m.ticket_key);
    if (!issue) {
      problems.push(`${at}: ${m.ticket_key} is not in jira/issues.json`);
      continue;
    }
    const types = new Set<string>();
    for (const [j, s] of m.signals.entries()) {
      const where = `${at} signal ${j} (${s.type})`;
      const commit = meta.get(s.commit);
      if (!commit || !commitsOf(m.change_ref).includes(s.commit)) {
        problems.push(
          `${where}: commit ${s.commit.slice(0, 12)} is not one of this change's commits`,
        );
        continue;
      }
      const short = (q: string) => q.trim().length < MIN_QUOTE;
      let ok = true;
      if (s.type === 'a') {
        if (
          short(s.ticket_quote) ||
          !ticketText(issue).includes(s.ticket_quote)
        ) {
          problems.push(
            `${where}: ticket_quote is not an exact substring of the ticket's summary, description or acceptance criteria`,
          );
          ok = false;
        }
        if (short(s.code_or_commit_quote)) {
          problems.push(`${where}: code_or_commit_quote is empty or too short`);
          ok = false;
        } else if (
          read &&
          !read(commit.repo, s.commit).includes(s.code_or_commit_quote)
        ) {
          problems.push(
            `${where}: code_or_commit_quote is not in commit ${s.commit.slice(0, 12)} (message or diff)`,
          );
          ok = false;
        }
      } else if (s.type === 'b') {
        if (!same(commit.author, issue.assignee)) {
          problems.push(
            `${where}: commit author "${commit.author}" is not the assignee "${issue.assignee ?? 'none'}"`,
          );
          ok = false;
        }
      } else if (s.type === 'c') {
        const d = dayOf(commit.date);
        const start = dayOf(issue.created);
        const end = dayOf(issue.resolved) || '9999-12-31';
        if (!start || d < start || d > end) {
          problems.push(
            `${where}: commit date ${d} is not between ${start || 'unknown'} and ${dayOf(issue.resolved) || 'open'}`,
          );
          ok = false;
        }
      } else if (s.type === 'd') {
        if (short(s.ticket_quote) || !issue.summary.includes(s.ticket_quote)) {
          problems.push(
            `${where}: ticket_quote is not an exact substring of the summary`,
          );
          ok = false;
        }
        if (
          short(s.code_or_commit_quote) ||
          !commit.subject.includes(s.code_or_commit_quote)
        ) {
          problems.push(
            `${where}: code_or_commit_quote is not an exact substring of the commit subject`,
          );
          ok = false;
        }
      }
      if (ok) types.add(s.type);
    }
    const computed = !types.has('a')
      ? null
      : types.size >= 3
        ? 'high'
        : types.size === 2
          ? 'medium'
          : null;
    if (!computed)
      problems.push(
        `${at}: the checked signals (${[...types].sort().join(', ') || 'none'}) do not make a match; list the change as untracked`,
      );
    else if (computed !== m.confidence)
      problems.push(
        `${at}: confidence is ${m.confidence}, but the signals make it ${computed}`,
      );
    if (m.confidence === 'high' && m.decision !== 'accepted')
      problems.push(
        `${at}: a high match is accepted; decision must be "accepted"`,
      );
  }

  for (const [i, u] of matches.untracked.entries()) {
    mentioned.add(u.change_ref);
    if (!needing.has(u.change_ref))
      problems.push(
        `untracked ${i}: ${u.change_ref} is not a change without a ticket key`,
      );
    if (u.nearest_ticket && !issues.has(u.nearest_ticket))
      problems.push(
        `untracked ${i}: nearest_ticket ${u.nearest_ticket} is not in jira/issues.json`,
      );
  }
  for (const ref of needing)
    if (!mentioned.has(ref))
      problems.push(
        `${ref}: has no ticket key and is neither matched nor listed as untracked`,
      );
  return problems;
}

/** check-matches as a list of problems, for ci. */
export function checkMatchesStep(
  ctx: Ctx,
  config: Config,
  to: string,
): string[] {
  const changes = loadChanges(ctx.paths, to);
  const matches = loadMatches(ctx.paths, to);
  if (!matches)
    return refsNeedingMatch(changes).length
      ? ['diff/matches.json missing for changes with no ticket key']
      : [];
  return matchProblems(
    changes,
    matches,
    loadIssues(ctx.paths),
    gitCommitReader(ctx.paths, config),
  );
}

/** check-deltas over every verified Phase 2 row, recomputing changed items from git, for ci. */
export function checkDeltasStep(
  ctx: Ctx,
  config: Config,
  to: string,
): string[] {
  const ledger = loadLedger(ctx.paths, to);
  if (!ledger.from) return [];
  const shared = deltaContext(ctx.paths, config, to, true);
  return [
    ...ledger.rows
      .filter((r) => r.change !== 'carried' && r.status === 'verified')
      .flatMap((r) => deltaProblems(loadDeltaInputs(ctx.paths, to, r, shared))),
    ...removedEndpointProblems(ctx.paths, to, shared),
  ];
}

/** A removed endpoint's delta removes every scenario it had, each by its permanent id. */
export function removedDeltaProblems(
  id: string,
  delta: Delta | null,
  previous: ScenarioFile | null,
  scenarioIds: ScenarioIdRow[],
): string[] {
  if (!delta) return [`${id}: removed endpoint has no data/deltas/${id}.json`];
  const problems: string[] = [];
  if (delta.change !== 'removed' || delta.scenarios.length)
    problems.push(
      `${id}: a removed endpoint's delta has change "removed" and no scenarios`,
    );
  const removed = new Set(delta.removed.map((r) => r.id));
  for (const s of previous?.scenarios ?? []) {
    const sid = scenarioIdOf(scenarioIds, id, s.title);
    if (!sid)
      problems.push(
        `${id}: scenario "${s.title}" has no permanent id; run register-ids for the previous snapshot`,
      );
    else if (!removed.has(sid))
      problems.push(
        `${id}: removed endpoint, but ${sid} from its previous snapshot is not removed`,
      );
  }
  return problems;
}

function removedEndpointProblems(
  paths: Paths,
  to: string,
  shared: ReturnType<typeof deltaContext>,
): string[] {
  const scenarioIds = loadScenarioIds(paths);
  return shared.changes.endpoints
    .filter((e) => e.change === 'removed')
    .flatMap((e) => {
      const verified =
        shared.previousLedger.rows.find((r) => r.endpoint_id === e.endpoint_id)
          ?.status === 'verified';
      return removedDeltaProblems(
        e.endpoint_id,
        loadDelta(paths, to, e.endpoint_id),
        verified ? loadScenarios(paths, shared.from, e.endpoint_id) : null,
        scenarioIds,
      );
    });
}

export const checkMatchesCommand: Command = {
  name: 'check-matches',
  summary:
    'Phase 2: every match quote is in the ticket and the commit, every confidence follows from its signals',
  usage: '--snapshot <label>',
  options: { snapshot: { type: 'string' } },
  run(ctx) {
    const to = required(ctx, 'snapshot');
    const config = loadConfig(ctx.paths);
    const changes = loadChanges(ctx.paths, to);
    const matches = loadMatches(ctx.paths, to);
    const needing = refsNeedingMatch(changes);
    if (!matches) {
      return report(
        ctx,
        'check-matches',
        needing.length
          ? [
              `diff/matches.json missing; ${needing.length} changes have no ticket key`,
            ]
          : [],
        'ok (every change carries a ticket key)',
      );
    }
    const pending = matches.matches.filter(
      (m) => m.decision === 'pending',
    ).length;
    return report(
      ctx,
      'check-matches',
      matchProblems(
        changes,
        matches,
        loadIssues(ctx.paths),
        gitCommitReader(ctx.paths, config),
      ),
      `ok (${matches.matches.length} matches, ${pending} waiting for a person, ${matches.untracked.length} untracked)`,
    );
  },
};

// ---------------------------------------------------------------------------
// check-deltas
// ---------------------------------------------------------------------------

export interface DeltaInputs {
  id: string;
  from: string;
  to: string;
  change: 'added' | 'changed';
  delta: Delta | null;
  deltaVerify: DeltaVerify | null;
  scenarios: ScenarioFile | null;
  evidence: Evidence[];
  /** Scenarios at `from`, when the endpoint was verified there. */
  previous: ScenarioFile | null;
  scenarioIds: ScenarioIdRow[];
  tickets: string[];
  issues: Map<string, Issue>;
  /** Recompute changed items from git; omitted where the source repos are not at hand. */
  recompute?: (pack: Evidence) => { ev: string; commits: string[] }[];
}

export function loadDeltaInputs(
  paths: Paths,
  to: string,
  row: LedgerRow,
  shared: {
    from: string;
    changes: Changes;
    matches: Matches | null;
    issues: Map<string, Issue>;
    previousLedger: Ledger;
    step?: StepGit;
  },
): DeltaInputs {
  const id = row.endpoint_id;
  const verifiedBefore =
    shared.previousLedger.rows.find((r) => r.endpoint_id === id)?.status ===
    'verified';
  return {
    id,
    from: shared.from,
    to,
    change: row.change as 'added' | 'changed',
    delta: loadDelta(paths, to, id),
    deltaVerify: loadDeltaVerify(paths, to, id),
    scenarios: loadScenarios(paths, to, id),
    evidence: loadEvidence(paths, to, id),
    previous: verifiedBefore ? loadScenarios(paths, shared.from, id) : null,
    scenarioIds: loadScenarioIds(paths),
    tickets: ticketsOf(shared.changes, shared.matches, id),
    issues: shared.issues,
    recompute: shared.step
      ? (pack) => shared.step!.changedItems(pack)
      : undefined,
  };
}

export function deltaProblems(x: DeltaInputs): string[] {
  const at = x.id;
  const problems: string[] = [];
  const { delta, scenarios } = x;
  if (!delta) return [`${at}: no data/deltas/${at}.json`];
  if (!scenarios) return [`${at}: no data/scenarios/${at}.json`];
  if (delta.endpoint_id !== x.id || delta.from !== x.from || delta.to !== x.to)
    problems.push(
      `${at}: delta names ${delta.endpoint_id} ${delta.from} -> ${delta.to}`,
    );
  if (delta.change !== x.change)
    problems.push(
      `${at}: delta says ${delta.change}, the ledger says ${x.change}`,
    );

  // Every scenario now, and every scenario before, is accounted for exactly once.
  const now = new Map(scenarios.scenarios.map((s) => [s.local_key, s]));
  const relation = new Map<string, Delta['scenarios'][number]>();
  for (const r of delta.scenarios) {
    if (relation.has(r.local_key))
      problems.push(`${at} ${r.local_key}: listed twice in the delta`);
    relation.set(r.local_key, r);
    if (!now.has(r.local_key))
      problems.push(
        `${at} ${r.local_key}: in the delta but not in the scenario file`,
      );
  }
  for (const k of now.keys())
    if (!relation.has(k))
      problems.push(`${at} ${k}: in the scenario file but not in the delta`);

  const before = new Map<string, ScenarioFile['scenarios'][number]>();
  for (const s of x.previous?.scenarios ?? []) {
    const sid = scenarioIdOf(x.scenarioIds, x.id, s.title);
    if (!sid)
      problems.push(
        `${at}: scenario "${s.title}" at ${x.from} has no permanent id; run register-ids for ${x.from}`,
      );
    else before.set(sid, s);
  }
  const accounted = new Map<string, number>();
  const bump = (sid: string) =>
    accounted.set(sid, (accounted.get(sid) ?? 0) + 1);
  for (const r of delta.scenarios) {
    const s = now.get(r.local_key);
    if (r.relation === 'added') {
      if (r.was)
        problems.push(
          `${at} ${r.local_key}: an added scenario continues nothing; was must be null`,
        );
      continue;
    }
    if (!r.was || !before.has(r.was)) {
      problems.push(
        `${at} ${r.local_key}: ${r.relation} must name a scenario of ${x.from} in was (got ${r.was ?? 'null'})`,
      );
      continue;
    }
    bump(r.was);
    if (!s) continue;
    const shapeNow = scenarioShape(s);
    const shapeBefore = scenarioShape(before.get(r.was)!);
    if (r.relation === 'unchanged' && shapeNow !== shapeBefore)
      problems.push(
        `${at} ${r.local_key}: marked unchanged but its title, kind or steps differ from ${r.was}; do not reword unchanged scenarios`,
      );
    if (r.relation === 'changed' && shapeNow === shapeBefore)
      problems.push(
        `${at} ${r.local_key}: marked changed but reads exactly as ${r.was}; mark it unchanged`,
      );
  }
  for (const r of delta.removed) {
    if (!before.has(r.id))
      problems.push(`${at}: removed ${r.id} is not a scenario of ${x.from}`);
    else bump(r.id);
  }
  for (const sid of before.keys()) {
    const n = accounted.get(sid) ?? 0;
    if (n === 0)
      problems.push(
        `${at}: ${sid} from ${x.from} is neither kept, changed nor removed`,
      );
    if (n > 1)
      problems.push(`${at}: ${sid} from ${x.from} is accounted for ${n} times`);
  }

  // Intent comes only from a ticket of this change, quoted exactly.
  const tickets = new Set(x.tickets);
  const inTicket = (ticket: string, quote: string) => {
    const issue = x.issues.get(ticket);
    return (
      !!issue &&
      quote.trim().length >= MIN_QUOTE &&
      ticketText(issue).includes(quote)
    );
  };
  for (const s of scenarios.scenarios) {
    if ((s.status === 'intended') !== !!s.intent)
      problems.push(
        `${at} ${s.local_key}: status intended and an intent quote go together`,
      );
    if (s.intent) {
      if (!tickets.has(s.intent.ticket))
        problems.push(
          `${at} ${s.local_key}: intent names ${s.intent.ticket}, which is not a ticket of this change (${[...tickets].join(', ') || 'none'})`,
        );
      else if (!inTicket(s.intent.ticket, s.intent.quote))
        problems.push(
          `${at} ${s.local_key}: intent quote is not an exact substring of ${s.intent.ticket}'s summary, description or acceptance criteria`,
        );
    }
  }

  const isEvidenceQuote = (q: string) =>
    q.trim().length >= MIN_QUOTE && snippets.some((sn) => sn.includes(q));

  // Every changed line is reflected somewhere.
  const evIds = new Set(x.evidence.flatMap((p) => p.evidence.map((e) => e.ev)));
  const snippets = x.evidence.flatMap((p) => p.evidence.map((e) => e.snippet));
  const changed = new Set<string>();
  for (const pack of x.evidence) {
    if (!pack.changed_items) {
      problems.push(
        `${at}: ${pack.side} evidence has no changed_items; run mark-changes`,
      );
      continue;
    }
    if (x.recompute) {
      const fresh = x.recompute(pack);
      if (JSON.stringify(fresh) !== JSON.stringify(pack.changed_items))
        problems.push(
          `${at}: ${pack.side} changed_items differ from git; run mark-changes again`,
        );
    }
    pack.changed_items.forEach((c) => changed.add(c.ev));
  }
  const reflected = new Set<string>();
  for (const r of delta.scenarios) {
    if (r.relation === 'unchanged') continue;
    for (const st of now.get(r.local_key)?.steps ?? [])
      st.ev.forEach((e) => reflected.add(e));
  }
  delta.removed.forEach((r) => r.ev.forEach((e) => reflected.add(e)));
  for (const n of delta.neutral) {
    if (!changed.has(n.ev))
      problems.push(`${at}: neutral ${n.ev} is not a changed item`);
    reflected.add(n.ev);
  }
  for (const ev of changed)
    if (!reflected.has(ev))
      problems.push(
        `${at}: changed item ${ev} is in no changed, added or removed scenario and not listed as neutral`,
      );
  for (const r of delta.removed)
    for (const ev of r.ev)
      if (!evIds.has(ev))
        problems.push(`${at}: removed ${r.id} cites unknown ${ev}`);
  for (const [i, m] of delta.mismatches.entries()) {
    if (!tickets.has(m.ticket))
      problems.push(
        `${at} mismatch ${i}: ${m.ticket} is not a ticket of this change`,
      );
    else if (!inTicket(m.ticket, m.ticket_quote))
      problems.push(
        `${at} mismatch ${i}: ticket_quote is not an exact substring of ${m.ticket}`,
      );
    for (const ev of m.code_ev)
      if (!evIds.has(ev))
        problems.push(`${at} mismatch ${i}: cites unknown ${ev}`);
  }

  // The delta verifier's file, when there is one.
  const v = x.deltaVerify;
  if (v) {
    if (v.endpoint_id !== x.id || v.snapshot !== x.to)
      problems.push(
        `${at}: delta-verify names ${v.endpoint_id} at ${v.snapshot}`,
      );
    const findings =
      v.uncovered_changes.length +
      v.rejected_neutral.length +
      v.intent_failures.length +
      v.bad_removals.length +
      v.missed_mismatches.length;
    if (v.verdict === 'pass' && findings)
      problems.push(
        `${at}: delta-verify says pass but lists ${findings} findings`,
      );
    if (v.verdict === 'fail' && !findings)
      problems.push(`${at}: delta-verify says fail but lists no finding`);
    for (const u of v.uncovered_changes)
      if (!changed.has(u.ev))
        problems.push(
          `${at}: delta-verify uncovered ${u.ev} is not a changed item`,
        );
    for (const r of v.rejected_neutral)
      if (!delta.neutral.some((n) => n.ev === r.ev))
        problems.push(
          `${at}: delta-verify rejects neutral ${r.ev}, which is not listed as neutral`,
        );
    for (const f of v.intent_failures)
      if (!now.get(f.local_key)?.intent)
        problems.push(
          `${at}: delta-verify intent failure names ${f.local_key}, which has no intent`,
        );
    for (const b of v.bad_removals) {
      if (!delta.removed.some((r) => r.id === b.id))
        problems.push(`${at}: delta-verify bad removal ${b.id} is not removed`);
      if (!isEvidenceQuote(b.quote))
        problems.push(
          `${at}: delta-verify bad removal ${b.id}: quote is shorter than ${MIN_QUOTE} characters or not an exact substring of a snippet`,
        );
    }
    for (const m of v.missed_mismatches) {
      if (!tickets.has(m.ticket) || !inTicket(m.ticket, m.ticket_quote))
        problems.push(
          `${at}: delta-verify missed mismatch: ticket_quote is not an exact substring of a ticket of this change`,
        );
      if (!isEvidenceQuote(m.code_quote))
        problems.push(
          `${at}: delta-verify missed mismatch: code_quote is not an exact substring of a snippet`,
        );
    }
  }
  return problems;
}

/** True when the delta passes every check and its verifier passed it. */
export function isDeltaVerified(x: DeltaInputs): boolean {
  return (
    !!x.deltaVerify &&
    x.deltaVerify.verdict === 'pass' &&
    deltaProblems(x).length === 0
  );
}

/** Everything the delta checks of one Phase 2 snapshot share, loaded once. */
export function deltaContext(
  paths: Paths,
  config: Config,
  to: string,
  withGit: boolean,
) {
  const from = fromOf(config, to);
  const changes = loadChanges(paths, to);
  return {
    from,
    changes,
    matches: loadMatches(paths, to),
    issues: loadIssues(paths),
    previousLedger: loadLedger(paths, from),
    step: withGit ? new StepGit(paths, config, changes) : undefined,
  };
}

export const checkDeltasCommand: Command = {
  name: 'check-deltas',
  summary:
    'Phase 2: every scenario before and after accounted for, unchanged ones unreworded, changed lines reflected, intent quoted',
  usage: '--snapshot <label> [--ids EP-0001,...]',
  options: {
    snapshot: { type: 'string' },
    ids: { type: 'string', multiple: true },
  },
  run(ctx) {
    const to = required(ctx, 'snapshot');
    const config = loadConfig(ctx.paths);
    const ledger = loadLedger(ctx.paths, to);
    if (!ledger.from) throw new UserError(`${to} is not a Phase 2 snapshot`);
    const shared = deltaContext(ctx.paths, config, to, true);
    const only = list(ctx, 'ids');
    // Without --ids: every verified row (a missing delta is then a problem),
    // every row with a delta, and every removed endpoint.
    const rows = ledger.rows.filter(
      (r) =>
        r.change !== 'carried' &&
        (only.length
          ? only.includes(r.endpoint_id)
          : r.status === 'verified' ||
            loadOptional(ctx.paths.delta(to, r.endpoint_id), 'delta')),
    );
    const problems = [
      ...rows.flatMap((r) =>
        deltaProblems(loadDeltaInputs(ctx.paths, to, r, shared)),
      ),
      ...(only.length ? [] : removedEndpointProblems(ctx.paths, to, shared)),
    ];
    return report(
      ctx,
      'check-deltas',
      problems,
      `ok (${rows.length} endpoints)`,
    );
  },
};
