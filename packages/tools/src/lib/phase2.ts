// Shared by the Phase 2 commands and gates: loading the step's files, which
// tickets a change belongs to, and line-level git facts per repo.

import { checkoutPath, previousSnapshot, repoById } from './config.js';
import {
  commitsTouchingLines,
  type Hunk,
  overlapsNew,
  repoHunks,
} from './diff.js';
import { UserError } from './io.js';
import type { Paths } from './paths.js';
import { loadChecked, loadOptional } from './snapshot.js';
import type {
  Changes,
  Commit,
  Config,
  Delta,
  DeltaVerify,
  Evidence,
  Issue,
  Manifest,
  Matches,
  Scenario,
} from './types.js';

export const loadChanges = (p: Paths, s: string) =>
  loadChecked<Changes>(p.changes(s), 'changes');
export const loadMatches = (p: Paths, s: string) =>
  loadOptional<Matches>(p.matches(s), 'matches');
export const loadDelta = (p: Paths, s: string, id: string) =>
  loadOptional<Delta>(p.delta(s, id), 'delta');
export const loadDeltaVerify = (p: Paths, s: string, id: string) =>
  loadOptional<DeltaVerify>(p.deltaVerify(s, id), 'delta-verify');

export function loadIssues(p: Paths): Map<string, Issue> {
  const file = loadOptional<{ issues: Issue[] }>(p.issues, 'issues');
  if (!file)
    throw new UserError(
      'jira/issues.json not found; follow prompts/phase0-history.md first',
    );
  return new Map(file.issues.map((i) => [i.key, i]));
}

/** The snapshot a Phase 2 step walks from; fails for the first snapshot. */
export function fromOf(config: Config, to: string): string {
  const from = previousSnapshot(config, to);
  if (!from)
    throw new UserError(
      `${to} is the first snapshot; Phase 2 walks from one snapshot to the next`,
    );
  return from;
}

/** Fix versions that mean a snapshot in Jira: configured, or the label itself. */
export function fixVersionsOf(config: Config, label: string): string[] {
  const snap = config.snapshots.find((s) => s.label === label);
  return snap?.fixVersions?.length ? snap.fixVersions : [label];
}

/** The ticket text quotes may come from: summary, description, acceptance criteria. */
export function ticketText(issue: Issue): string {
  return [issue.summary, issue.description, issue.acceptance_criteria ?? '']
    .filter(Boolean)
    .join('\n');
}

/** References that need a ticket matcher: changes with no literal ticket key. */
export function refsNeedingMatch(changes: Changes): string[] {
  return [
    ...changes.endpoints
      .filter((e) => e.change !== 'carried' && !e.ticket_keys.length)
      .map((e) => e.endpoint_id),
    ...changes.unattached.filter((u) => !u.ticket_keys.length).map((u) => u.id),
  ];
}

/** Tickets of a change: its literal keys plus accepted matches. */
export function ticketsOf(
  changes: Changes,
  matches: Matches | null,
  ref: string,
): string[] {
  const literal =
    changes.endpoints.find((e) => e.endpoint_id === ref)?.ticket_keys ??
    changes.unattached.find((u) => u.id === ref)?.ticket_keys ??
    [];
  const matched = (matches?.matches ?? [])
    .filter((m) => m.change_ref === ref && m.decision === 'accepted')
    .map((m) => m.ticket_key);
  return [...new Set([...literal, ...matched])].sort();
}

/** Title, kinds and step wording of a scenario, without citations: what "unchanged" compares. */
export function scenarioShape(s: Scenario): string {
  return JSON.stringify([
    s.title.trim(),
    s.kind,
    s.steps.map((st) => [st.kw, st.text.trim()]),
  ]);
}

/** Line-level git facts for one step, cached per repo. */
export class StepGit {
  private hunks = new Map<string, Map<string, Hunk[]>>();
  constructor(
    private readonly paths: Paths,
    private readonly config: Config,
    readonly changes: Changes,
  ) {}

  dir(repo: string): string {
    return checkoutPath(this.paths, repoById(this.config, repo));
  }

  commits(repo: string): { from: string; to: string } {
    const r = this.changes.repos[repo];
    if (!r) throw new UserError(`repo ${repo} is not in diff/changes.json`);
    return { from: r.from_commit, to: r.to_commit };
  }

  fileHunks(repo: string, file: string): Hunk[] {
    if (!this.hunks.has(repo)) {
      const { from, to } = this.commits(repo);
      this.hunks.set(repo, repoHunks(this.dir(repo), from, to));
    }
    return this.hunks.get(repo)!.get(file) ?? [];
  }

  /** Evidence items of a pack whose lines changed in this step, with the commits that changed them. */
  changedItems(ev: Evidence): { ev: string; commits: string[] }[] {
    const out: { ev: string; commits: string[] }[] = [];
    for (const item of ev.evidence) {
      if (!overlapsNew(this.fileHunks(item.repo, item.file), item.lines))
        continue;
      const { from, to } = this.commits(item.repo);
      out.push({
        ev: item.ev,
        commits: commitsTouchingLines(
          this.dir(item.repo),
          from,
          to,
          item.file,
          item.lines,
        ).sort(),
      });
    }
    return out.sort((a, b) => Number(a.ev.slice(1)) - Number(b.ev.slice(1)));
  }
}

/** Repos whose mined history does not contain the commit a snapshot pins (history mined before the snapshot was added). */
export function historyGaps(
  paths: Paths,
  config: Config,
  label: string,
): string[] {
  const manifest = loadOptional<Manifest>(paths.manifest(label), 'manifest');
  if (!manifest) return [];
  return config.repos
    .filter((r) => {
      const pinned = manifest.repos[r.id]?.commit;
      const mined = loadOptional<{ commits: Commit[] }>(
        paths.commits(r.id),
        'commits',
      );
      return !pinned || !mined || !mined.commits.some((c) => c.sha === pinned);
    })
    .map((r) => r.id);
}

/** Day of an ISO-like date ("2026-01-12T09:00:00Z", "2026-01-12 09:00"), for comparisons. */
export const dayOf = (date: string | null | undefined) =>
  (date ?? '').slice(0, 10);
