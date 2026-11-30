// Phase 2, the snapshot walk: what changed between two snapshots, and the
// bookkeeping around the delta batches. Everything here is deterministic; the
// judgement (taxonomy placement, ticket matching, deltas) is done by roles and
// checked by the gates in delta-checks.ts.

import { checkoutPath, loadConfig } from '../lib/config.js';
import {
  type Command,
  type Ctx,
  flag,
  list,
  required,
} from '../lib/command.js';
import {
  commitsBehindLines,
  commitsChangingString,
  commitsTouchingFile,
  commitsTouchingLines,
  type Hunk,
  introducers,
  mapRange,
  overlapsNew,
  repoHunks,
} from '../lib/diff.js';
import { exists, UserError, writeJson, writeYaml } from '../lib/io.js';
import type { Paths } from '../lib/paths.js';
import {
  fixVersionsOf,
  fromOf,
  loadChanges,
  loadIssues,
  loadMatches,
  refsNeedingMatch,
  StepGit,
} from '../lib/phase2.js';
import {
  capabilityOf,
  endpointsById,
  type EndpointRef,
  loadEvidence,
  loadInventories,
  loadLedger,
  loadManifest,
  loadOptional,
  loadScenarioIds,
  loadScenarios,
  loadTaxonomy,
  loadVerify,
} from '../lib/snapshot.js';
import type {
  ChangeCommit,
  Changes,
  Commit,
  Config,
  Delta,
  Evidence,
  Inventory,
  Join,
  Ledger,
  RunConfig,
  Taxonomy,
} from '../lib/types.js';
import { gitCommitReader, matchProblems } from './delta-checks.js';
import { scenarioIdOf, taxonomyProblems } from './ledger.js';

// ---------------------------------------------------------------------------
// diff
// ---------------------------------------------------------------------------

type Symbols = Map<
  string,
  { file: string; lines: [number, number]; hash: string }
>;

function symbolsOf(inv: Inventory): Symbols {
  return new Map((inv.symbols ?? []).map((s) => [s.symbol, s]));
}

/** Frontend calls linked to each endpoint, keyed so that renumbered HC ids still compare equal. */
function linkedCalls(
  inventories: Inventory[],
  joinData: Join | null,
): Map<
  string,
  Map<
    string,
    {
      repo: string;
      call: NonNullable<Inventory['http_calls']>[number];
      hash: string | null;
    }
  >
> {
  const out = new Map<
    string,
    Map<
      string,
      {
        repo: string;
        call: NonNullable<Inventory['http_calls']>[number];
        hash: string | null;
      }
    >
  >();
  if (!joinData) return out;
  const byRepo = new Map(inventories.map((i) => [i.repo, i]));
  for (const link of joinData.links) {
    const inv = byRepo.get(link.repo);
    const call = inv?.http_calls?.find((c) => c.id === link.http_call_id);
    if (!inv || !call) continue;
    const key = `${link.repo} ${call.verb.toUpperCase()} ${call.url_pattern} ${call.service_symbol ?? ''}`;
    const hash = call.service_symbol
      ? (symbolsOf(inv).get(call.service_symbol)?.hash ?? null)
      : null;
    if (!out.has(link.endpoint_id)) out.set(link.endpoint_id, new Map());
    out.get(link.endpoint_id)!.set(key, { repo: link.repo, call, hash });
  }
  return out;
}

const list2 = (v: string[]) => `[${v.join(', ')}]`;

function methodName(symbol: string): string {
  return symbol.split(/[.#:]/).at(-1) ?? symbol;
}

interface RepoStep {
  dir: string;
  from: string;
  to: string;
  hunks: Map<string, Hunk[]>;
  intro: Map<string, string>;
  history: Map<string, Commit>;
}

/** Why an endpoint present in both snapshots changed; empty when it did not. */
function endpointReasons(
  before: EndpointRef,
  after: EndpointRef,
  fromSymbols: Symbols,
  toSymbols: Symbols,
  fromCalls:
    | Map<string, { call: { callers: string[] }; hash: string | null }>
    | undefined,
  toCalls:
    | Map<string, { call: { callers: string[] }; hash: string | null }>
    | undefined,
  fromEvidence: Evidence[],
  steps: Map<string, RepoStep>,
): {
  reasons: string[];
  stale: {
    repo: string;
    file: string;
    lines: [number, number];
    snippet: string;
  }[];
} {
  const a = before.endpoint;
  const b = after.endpoint;
  const reasons: string[] = [];
  for (const field of [
    'verb',
    'route',
    'entry_class',
    'request_type',
    'response_type',
  ] as const) {
    if (a[field] !== b[field])
      reasons.push(
        `${field} changed: ${a[field] ?? 'none'} -> ${b[field] ?? 'none'}`,
      );
  }
  for (const field of ['auth', 'calls', 'db_objects', 'flags'] as const) {
    const x = [...a[field]].sort();
    const y = [...b[field]].sort();
    if (x.join('\n') !== y.join('\n'))
      reasons.push(`${field} changed: ${list2(x)} -> ${list2(y)}`);
  }
  let symbolKnown = false;
  for (const sym of [b.action_symbol, ...b.calls]) {
    const x = fromSymbols.get(sym);
    const y = toSymbols.get(sym);
    if (x && y) {
      if (sym === b.action_symbol) symbolKnown = true;
      if (x.hash !== y.hash) reasons.push(`symbol ${sym} changed`);
    } else if (x && !y && toSymbols.size) reasons.push(`symbol ${sym} removed`);
    else if (!x && y && fromSymbols.size) reasons.push(`symbol ${sym} added`);
  }
  if (!symbolKnown) {
    // No symbol hashes: fall back to the handler's own lines.
    const step = steps.get(after.repo)!;
    if (overlapsNew(step.hunks.get(b.file) ?? [], b.lines))
      reasons.push(
        `handler lines changed (${b.file} L${b.lines[0]}-L${b.lines[1]})`,
      );
  }
  const fc = fromCalls ?? new Map();
  const tc = toCalls ?? new Map();
  for (const key of new Set([...fc.keys(), ...tc.keys()])) {
    const x = fc.get(key);
    const y = tc.get(key);
    if (!x) reasons.push(`frontend call added: ${key}`);
    else if (!y) reasons.push(`frontend call removed: ${key}`);
    else if (
      [...x.call.callers].sort().join('\n') !==
        [...y.call.callers].sort().join('\n') ||
      x.hash !== y.hash
    )
      reasons.push(`frontend call changed: ${key}`);
  }
  const stale: {
    repo: string;
    file: string;
    lines: [number, number];
    snippet: string;
  }[] = [];
  for (const pack of fromEvidence) {
    for (const item of pack.evidence) {
      const step = steps.get(item.repo);
      if (!step) continue;
      if (!mapRange(step.hunks.get(item.file) ?? [], item.lines)) {
        reasons.push(
          `evidence ${item.ev} changed (${item.file} L${item.lines[0]}-L${item.lines[1]})`,
        );
        // Old lines; commitsBehindLines maps them to where the change landed.
        stale.push({
          repo: item.repo,
          file: item.file,
          lines: item.lines,
          snippet: item.snippet,
        });
      }
    }
  }
  return { reasons: [...new Set(reasons)], stale };
}

/** Line ranges at `to` where a change to an endpoint can show: handler, its symbols, its frontend calls. */
function endpointRanges(
  ref: EndpointRef,
  symbols: Symbols,
  calls:
    | Map<
        string,
        {
          repo: string;
          call: {
            file: string;
            lines: [number, number];
            service_symbol: string | null;
          };
        }
      >
    | undefined,
  symbolsByRepo: Map<string, Symbols>,
): { repo: string; file: string; lines: [number, number] }[] {
  const e = ref.endpoint;
  const out = [{ repo: ref.repo, file: e.file, lines: e.lines }];
  for (const sym of [e.action_symbol, ...e.calls]) {
    const s = symbols.get(sym);
    if (s) out.push({ repo: ref.repo, file: s.file, lines: s.lines });
  }
  for (const { repo, call } of calls?.values() ?? []) {
    out.push({ repo, file: call.file, lines: call.lines });
    const s = call.service_symbol
      ? symbolsByRepo.get(repo)?.get(call.service_symbol)
      : undefined;
    if (s) out.push({ repo, file: s.file, lines: s.lines });
  }
  return out;
}

export function computeChanges(
  paths: Paths,
  config: Config,
  to: string,
): Changes {
  const from = fromOf(config, to);
  const fromManifest = loadManifest(paths, from);
  const toManifest = loadManifest(paths, to);
  const fromInv = loadInventories(paths, config, from);
  const toInv = loadInventories(paths, config, to);
  if (!toInv.length)
    throw new UserError(
      `no inventories for ${to}; follow prompts/phase0-extract.md for snapshot ${to}`,
    );
  const toJoin = loadOptional<Join>(paths.join(to), 'join');
  if (!toJoin)
    throw new UserError(
      `snapshots/${to}/inventory/join.json missing; run join --snapshot ${to}`,
    );
  const fromJoin = loadOptional<Join>(paths.join(from), 'join');
  const fromEps = endpointsById(fromInv);
  const toEps = endpointsById(toInv);
  const fromLedger = loadOptional<Ledger>(paths.ledger(from), 'ledger');

  // Per repo: the commits, hunks, merges and mined history of this step.
  const steps = new Map<string, RepoStep>();
  const repos: Changes['repos'] = {};
  for (const repo of config.repos) {
    const a = fromManifest.repos[repo.id]?.commit;
    const b = toManifest.repos[repo.id]?.commit;
    if (!a || !b)
      throw new UserError(
        `${repo.id} is missing from the ${a ? to : from} manifest; run pin-sources`,
      );
    repos[repo.id] = { from_commit: a, to_commit: b };
    const dir = checkoutPath(paths, repo);
    const mined = loadOptional<{ commits: Commit[] }>(
      paths.commits(repo.id),
      'commits',
    );
    if (!mined)
      throw new UserError(
        `history/${repo.id}.commits.json missing; follow prompts/phase0-history.md`,
      );
    const history = new Map(mined.commits.map((c) => [c.sha, c]));
    const intro = introducers(dir, a, b);
    const missing = [...intro.keys()].filter((sha) => !history.has(sha));
    if (missing.length)
      throw new UserError(
        `history/${repo.id}.commits.json lacks ${missing.length} commits between ${from} and ${to}; follow prompts/phase0-history.md again`,
      );
    steps.set(repo.id, {
      dir,
      from: a,
      to: b,
      hunks: repoHunks(dir, a, b),
      intro,
      history,
    });
  }

  const symbols = (invs: Inventory[]) =>
    new Map(invs.map((i) => [i.repo, symbolsOf(i)]));
  const fromSymbols = symbols(fromInv);
  const toSymbols = symbols(toInv);
  const fromCalls = linkedCalls(fromInv, fromJoin);
  const toCalls = linkedCalls(toInv, toJoin);

  const commitIndex = new Map<string, ChangeCommit>();
  const describe = (repo: string, sha: string): ChangeCommit => {
    const key = `${repo}\0${sha}`;
    const known = commitIndex.get(key);
    if (known) return known;
    const step = steps.get(repo)!;
    const own = step.history.get(sha);
    if (!own)
      throw new UserError(
        `commit ${sha.slice(0, 12)} of ${repo} is not in history/${repo}.commits.json; follow prompts/phase0-history.md again`,
      );
    const merge = step.history.get(step.intro.get(sha) ?? sha) ?? own;
    const c: ChangeCommit = {
      sha,
      repo,
      date: own.date,
      author: own.author,
      subject: own.subject,
      pr: own.pr ?? merge.pr,
      branch: own.branch ?? merge.branch,
      ticket_keys: [
        ...new Set([...own.ticket_keys, ...merge.ticket_keys]),
      ].sort(),
    };
    commitIndex.set(key, c);
    return c;
  };

  const endpoints: Changes['endpoints'] = [];
  const attached = new Set<string>();
  const ids = [...new Set([...fromEps.keys(), ...toEps.keys()])].sort();
  for (const id of ids) {
    const before = fromEps.get(id);
    const after = toEps.get(id);
    let change: Changes['endpoints'][number]['change'];
    let reasons: string[] = [];
    const touched: { repo: string; sha: string }[] = [];
    const repo = (after ?? before)!.repo;
    if (!before) {
      change = 'added';
      reasons = ['new endpoint'];
    } else if (!after) {
      change = 'removed';
      reasons = ['endpoint no longer in the inventory'];
      // The commits that removed the handler: those that changed how often its name occurs.
      const step = steps.get(before.repo)!;
      const name = methodName(before.endpoint.action_symbol);
      let shas = commitsChangingString(
        step.dir,
        step.from,
        step.to,
        before.endpoint.file,
        name,
      );
      if (!shas.length)
        shas = commitsTouchingFile(
          step.dir,
          step.from,
          step.to,
          before.endpoint.file,
        );
      for (const sha of shas) touched.push({ repo: before.repo, sha });
    } else {
      const status = fromLedger?.rows.find((r) => r.endpoint_id === id)?.status;
      const result = endpointReasons(
        before,
        after,
        fromSymbols.get(before.repo) ?? new Map(),
        toSymbols.get(after.repo) ?? new Map(),
        fromCalls.get(id),
        toCalls.get(id),
        status === 'verified' ? loadEvidence(paths, from, id) : [],
        steps,
      );
      reasons = result.reasons;
      change = reasons.length ? 'changed' : 'carried';
      for (const { repo: r, file, lines, snippet } of result.stale) {
        const step = steps.get(r)!;
        for (const sha of commitsBehindLines(
          step.dir,
          step.from,
          step.to,
          file,
          step.hunks.get(file) ?? [],
          lines,
          snippet,
        ))
          touched.push({ repo: r, sha });
      }
    }
    if (after && change !== 'carried') {
      for (const range of endpointRanges(
        after,
        toSymbols.get(after.repo) ?? new Map(),
        toCalls.get(id),
        toSymbols,
      )) {
        const step = steps.get(range.repo)!;
        if (!overlapsNew(step.hunks.get(range.file) ?? [], range.lines))
          continue;
        for (const sha of commitsTouchingLines(
          step.dir,
          step.from,
          step.to,
          range.file,
          range.lines,
        ))
          touched.push({ repo: range.repo, sha });
      }
    }
    for (const t of touched) attached.add(`${t.repo}\0${t.sha}`);
    const commits = [
      ...new Map(touched.map((t) => [`${t.repo}\0${t.sha}`, t])).values(),
    ].map((t) => describe(t.repo, t.sha));
    endpoints.push({
      endpoint_id: id,
      repo,
      change,
      reasons,
      commits: [...new Set(commits.map((c) => c.sha))].sort(),
      ticket_keys: [...new Set(commits.flatMap((c) => c.ticket_keys))].sort(),
      rename_candidate: null,
    });
  }

  // Rename candidates: reported, never applied (an id never changes).
  for (const gone of endpoints.filter((e) => e.change === 'removed')) {
    const x = fromEps.get(gone.endpoint_id)!.endpoint;
    for (const added of endpoints.filter(
      (e) => e.change === 'added' && e.repo === gone.repo,
    )) {
      const y = toEps.get(added.endpoint_id)!.endpoint;
      const reason =
        x.verb === y.verb && x.route === y.route
          ? 'same verb and route'
          : methodName(x.action_symbol) === methodName(y.action_symbol)
            ? 'same method name'
            : null;
      if (!reason) continue;
      gone.rename_candidate ??= { endpoint_id: added.endpoint_id, reason };
      added.rename_candidate ??= { endpoint_id: gone.endpoint_id, reason };
    }
  }

  // Commits that touched no endpoint, grouped by the merge (or direct commit) that brought them in.
  const unattached: Changes['unattached'] = [];
  for (const repo of config.repos) {
    const step = steps.get(repo.id)!;
    const groups = new Map<string, string[]>();
    for (const [sha, introducer] of step.intro) {
      if (!groups.has(introducer)) groups.set(introducer, []);
      groups.get(introducer)!.push(sha);
    }
    const ordered = [...groups.entries()].sort(([a], [b]) => {
      const x = step.history.get(a)!;
      const y = step.history.get(b)!;
      return x.date.localeCompare(y.date) || a.localeCompare(b);
    });
    for (const [, members] of ordered) {
      if (members.some((sha) => attached.has(`${repo.id}\0${sha}`))) continue;
      const described = members.map((sha) => describe(repo.id, sha));
      unattached.push({
        id: `U${unattached.length + 1}`,
        repo: repo.id,
        commits: described.map((c) => c.sha).sort(),
        files: [
          ...new Set(members.flatMap((sha) => step.history.get(sha)!.files)),
        ].sort(),
        ticket_keys: [
          ...new Set(described.flatMap((c) => c.ticket_keys)),
        ].sort(),
      });
    }
  }

  // Tickets in scope: fixed in this snapshot, or named by a commit in it.
  const issues = loadIssues(paths);
  const fixVersions = new Set(fixVersionsOf(config, to));
  const why = new Map<string, Set<string>>();
  const add = (key: string, reason: string) => {
    if (!why.has(key)) why.set(key, new Set());
    why.get(key)!.add(reason);
  };
  for (const issue of issues.values())
    for (const v of issue.fix_versions)
      if (fixVersions.has(v)) add(issue.key, `fix version ${v}`);
  for (const c of commitIndex.values())
    for (const k of c.ticket_keys)
      add(
        k,
        issues.has(k)
          ? 'key in commits'
          : 'key in commits; not in jira/issues.json',
      );
  const tickets = [...why.entries()]
    .sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))
    .map(([key, reasons]) => ({ key, why: [...reasons].sort() }));

  return {
    from,
    to,
    repos,
    endpoints,
    unattached,
    commits: [...commitIndex.values()].sort(
      (a, b) => a.date.localeCompare(b.date) || a.sha.localeCompare(b.sha),
    ),
    tickets,
  };
}

export const diffCommand: Command = {
  name: 'diff',
  summary:
    'Phase 2: what changed since the previous snapshot, per endpoint, with commits and literal ticket keys',
  usage: '--snapshot <label>',
  options: { snapshot: { type: 'string' } },
  run(ctx) {
    const to = required(ctx, 'snapshot');
    const config = loadConfig(ctx.paths);
    const changes = computeChanges(ctx.paths, config, to);
    writeJson(ctx.paths.changes(to), changes);
    const count = (k: string) =>
      changes.endpoints.filter((e) => e.change === k).length;
    const moving = changes.endpoints.filter((e) => e.change !== 'carried');
    const keyed = moving.filter((e) => e.ticket_keys.length).length;
    ctx.out(
      `diff ${changes.from} -> ${to}: ${count('added')} added, ${count('changed')} changed, ${count('removed')} removed, ` +
        `${count('carried')} unchanged; ${changes.unattached.length} unattached commit groups`,
    );
    ctx.out(
      `  ${keyed} of ${moving.length} endpoint changes carry a literal ticket key; ${refsNeedingMatch(changes).length} changes need the ticket matcher`,
    );
    ctx.out(`  ${changes.tickets.length} tickets in scope`);
    for (const e of changes.endpoints.filter(
      (x) => x.rename_candidate && x.change === 'removed',
    ))
      ctx.out(
        `  rename candidate: ${e.endpoint_id} -> ${e.rename_candidate!.endpoint_id} (${e.rename_candidate!.reason}); not applied`,
      );
    return 0;
  },
};

// ---------------------------------------------------------------------------
// extend-taxonomy
// ---------------------------------------------------------------------------

/** The why written for a new endpoint until the taxonomy role places it. */
export const NOT_PLACED = 'new in this snapshot; not placed yet';

/** The previous taxonomy minus removed endpoints, with new endpoints waiting in "unassigned". */
export function extendTaxonomy(previous: Taxonomy, changes: Changes): Taxonomy {
  const removed = new Set(
    changes.endpoints
      .filter((e) => e.change === 'removed')
      .map((e) => e.endpoint_id),
  );
  const next: Taxonomy = structuredClone(previous);
  for (const area of next.areas)
    for (const cap of area.capabilities)
      cap.endpoint_ids = cap.endpoint_ids.filter((id) => !removed.has(id));
  for (const area of next.areas)
    area.capabilities = area.capabilities.filter((c) => c.endpoint_ids.length);
  next.areas = next.areas.filter((a) => a.capabilities.length);
  next.unassigned = next.unassigned.filter((u) => !removed.has(u.endpoint_id));
  next.disagreements = next.disagreements.filter(
    (d) => !removed.has(d.endpoint_id),
  );
  for (const e of changes.endpoints.filter((x) => x.change === 'added'))
    next.unassigned.push({ endpoint_id: e.endpoint_id, why: NOT_PLACED });
  return next;
}

/** A snapshot's taxonomy may only place new endpoints: everything else keeps its place. */
export function taxonomyExtensionProblems(
  previous: Taxonomy,
  next: Taxonomy,
  changes: Changes,
  endpointIds: string[],
): string[] {
  const problems = taxonomyProblems(endpointIds, next);
  const before = capabilityOf(previous);
  const after = capabilityOf(next);
  for (const e of changes.endpoints) {
    if (e.change === 'removed' || e.change === 'added') continue;
    if (
      (before.get(e.endpoint_id) ?? null) !== (after.get(e.endpoint_id) ?? null)
    )
      problems.push(
        `${e.endpoint_id}: moved from ${before.get(e.endpoint_id) ?? 'unassigned'} to ${after.get(e.endpoint_id) ?? 'unassigned'}; ` +
          'only new endpoints are placed in Phase 2 (a move is a taxonomy change of its own)',
      );
  }
  const names = new Map(
    previous.areas.flatMap((a) =>
      a.capabilities.map((c) => [`${a.slug}.${c.slug}`, c.name] as const),
    ),
  );
  for (const a of next.areas)
    for (const c of a.capabilities) {
      const was = names.get(`${a.slug}.${c.slug}`);
      if (was && was !== c.name)
        problems.push(
          `${a.slug}.${c.slug}: renamed from "${was}"; existing capabilities keep their names`,
        );
    }
  for (const u of next.unassigned)
    if (u.why === NOT_PLACED)
      problems.push(
        `${u.endpoint_id}: not placed yet; the capability-taxonomy role places new endpoints`,
      );
  return problems;
}

export const extendTaxonomyCommand: Command = {
  name: 'extend-taxonomy',
  summary:
    "Phase 2: start a snapshot's capabilities.yaml from the previous one; --check verifies only new endpoints were placed",
  usage: '--snapshot <label> [--check]',
  options: { snapshot: { type: 'string' }, check: { type: 'boolean' } },
  run(ctx) {
    const to = required(ctx, 'snapshot');
    const config = loadConfig(ctx.paths);
    const from = fromOf(config, to);
    const changes = loadChanges(ctx.paths, to);
    const previous = loadTaxonomy(ctx.paths, from);
    if (flag(ctx, 'check')) {
      const ids = [
        ...endpointsById(loadInventories(ctx.paths, config, to)).keys(),
      ];
      const problems = taxonomyExtensionProblems(
        previous,
        loadTaxonomy(ctx.paths, to),
        changes,
        ids,
      );
      for (const p of problems) ctx.err(`extend-taxonomy: ${p}`);
      if (problems.length) return 1;
      ctx.out('extend-taxonomy: ok');
      return 0;
    }
    if (exists(ctx.paths.taxonomy(to)))
      throw new UserError(
        `snapshots/${to}/capabilities.yaml exists; edit it, or delete it to start again`,
      );
    const next = extendTaxonomy(previous, changes);
    writeYaml(
      ctx.paths.taxonomy(to),
      next,
      `# Capabilities at ${to}, extended from ${from} by kit-tools extend-taxonomy.\n# Only new endpoints may be placed; everything else keeps its capability.`,
    );
    const waiting = next.unassigned.filter((u) => u.why === NOT_PLACED).length;
    ctx.out(
      waiting
        ? `extend-taxonomy: ${waiting} new endpoints wait in "unassigned"; dispatch capability-taxonomy in extend mode`
        : 'extend-taxonomy: no new endpoints to place',
    );
    return 0;
  },
};

// ---------------------------------------------------------------------------
// plan-deltas
// ---------------------------------------------------------------------------

const UNASSIGNED = 'unassigned in capabilities.yaml';

/** A copy of an evidence pack at the next snapshot, every item moved to its new lines. */
export function carryEvidence(
  pack: Evidence,
  to: string,
  hunksOf: (repo: string, file: string) => Hunk[],
): Evidence {
  const copy: Evidence = structuredClone(pack);
  copy.snapshot = to;
  delete copy.changed_items;
  for (const item of copy.evidence) {
    const moved = mapRange(hunksOf(item.repo, item.file), item.lines);
    if (!moved)
      throw new UserError(
        `${pack.endpoint_id} ${item.ev}: lines changed, so the endpoint is not unchanged; run diff again`,
      );
    item.lines = moved;
  }
  return copy;
}

export function planDeltas(
  ctx: Ctx,
  to: string,
): { ledger: Ledger; carried: number; removed: number } {
  const config = loadConfig(ctx.paths);
  const from = fromOf(config, to);
  const changes = loadChanges(ctx.paths, to);
  const previous = loadLedger(ctx.paths, from);
  if (previous.rows.some((r) => r.status === 'queued'))
    throw new UserError(
      `${from} still has queued endpoints; finish it before walking to ${to}`,
    );
  const existing = loadOptional<Ledger>(ctx.paths.ledger(to), 'ledger');
  if (
    existing?.rows.some((r) => r.status !== 'queued' && r.change !== 'carried')
  )
    throw new UserError(
      `snapshots/${to}/ledger.json already has delta work recorded; refusing to rebuild it`,
    );

  const toEps = endpointsById(loadInventories(ctx.paths, config, to));
  const ids = [...toEps.keys()].sort();
  const taxonomy = loadTaxonomy(ctx.paths, to);
  const taxProblems = taxonomyExtensionProblems(
    loadTaxonomy(ctx.paths, from),
    taxonomy,
    changes,
    ids,
  );
  if (taxProblems.length)
    throw new UserError(
      `capabilities.yaml for ${to}:\n  ${taxProblems.join('\n  ')}`,
    );

  if (refsNeedingMatch(changes).length) {
    const matches = loadMatches(ctx.paths, to);
    if (!matches)
      throw new UserError(
        `changes without a ticket key need diff/matches.json; dispatch ticket-matcher first`,
      );
    const problems = matchProblems(
      changes,
      matches,
      loadIssues(ctx.paths),
      gitCommitReader(ctx.paths, config),
    );
    if (problems.length)
      throw new UserError(`diff/matches.json:\n  ${problems.join('\n  ')}`);
    const pending = matches.matches.filter((m) => m.decision === 'pending');
    if (pending.length)
      throw new UserError(
        `${pending.length} medium-confidence matches wait for a person (decision "pending" in diff/matches.json)`,
      );
  }

  const caps = capabilityOf(taxonomy);
  const why = new Map(taxonomy.unassigned.map((u) => [u.endpoint_id, u.why]));
  const kind = new Map(changes.endpoints.map((e) => [e.endpoint_id, e.change]));
  const step = new StepGit(ctx.paths, config, changes);
  const ledger: Ledger = { snapshot: to, from, rows: [] };
  let carried = 0;
  for (const id of ids) {
    const change = kind.get(id);
    if (!change || change === 'removed')
      throw new UserError(
        `${id} is not in diff/changes.json; run diff --snapshot ${to} again`,
      );
    const capability = caps.get(id) ?? null;
    if (change === 'carried') {
      const before = previous.rows.find((r) => r.endpoint_id === id)!;
      ledger.rows.push({
        endpoint_id: id,
        change: 'carried',
        capability,
        status: before.status,
        attempts: 0,
        pull_request: null,
        last_error: before.last_error,
      });
      if (before.status !== 'verified') continue;
      carried++;
      for (const pack of loadEvidence(ctx.paths, from, id))
        writeJson(
          ctx.paths.evidence(to, id, pack.side),
          carryEvidence(pack, to, (repo, file) => step.fileHunks(repo, file)),
        );
      const scenarios = loadScenarios(ctx.paths, from, id)!;
      writeJson(ctx.paths.scenarios(to, id), {
        ...scenarios,
        snapshot: to,
        capability: capability ?? scenarios.capability,
      });
      writeJson(ctx.paths.verify(to, id), {
        ...loadVerify(ctx.paths, from, id)!,
        snapshot: to,
      });
      continue;
    }
    ledger.rows.push({
      endpoint_id: id,
      change,
      capability,
      status: capability ? 'queued' : 'needs_human',
      attempts: 0,
      pull_request: null,
      last_error: capability
        ? null
        : `${UNASSIGNED}: ${why.get(id) ?? 'no capability'}`,
    });
  }

  // Removed endpoints need no agent: every scenario they had is removed.
  const scenarioIds = loadScenarioIds(ctx.paths);
  let removed = 0;
  for (const e of changes.endpoints.filter((x) => x.change === 'removed')) {
    const before = loadScenarios(ctx.paths, from, e.endpoint_id);
    const delta: Delta = {
      endpoint_id: e.endpoint_id,
      from,
      to,
      change: 'removed',
      scenarios: [],
      removed: (before?.scenarios ?? []).map((s) => {
        const sid = scenarioIdOf(scenarioIds, e.endpoint_id, s.title);
        if (!sid)
          throw new UserError(
            `${e.endpoint_id}: scenario "${s.title}" at ${from} has no permanent id; run register-ids --snapshot ${from} first`,
          );
        return { id: sid, reason: `endpoint removed in ${to}`, ev: [] };
      }),
      neutral: [],
      mismatches: [],
      model: 'kit-tools plan-deltas',
    };
    writeJson(ctx.paths.delta(to, e.endpoint_id), delta);
    removed++;
  }

  writeJson(ctx.paths.ledger(to), ledger);
  if (!exists(ctx.paths.runConfig(to))) {
    const runConfig: RunConfig = {
      paused: false,
      batch_size: config.batchSize,
      pilot_capability: null,
    };
    writeJson(ctx.paths.runConfig(to), runConfig);
  }
  return { ledger, carried, removed };
}

export const planDeltasCommand: Command = {
  name: 'plan-deltas',
  summary:
    'Phase 2: write the ledger for a snapshot, carry unchanged endpoints forward, record removed ones',
  usage: '--snapshot <label>',
  options: { snapshot: { type: 'string' } },
  run(ctx) {
    const to = required(ctx, 'snapshot');
    const { ledger, carried, removed } = planDeltas(ctx, to);
    const count = (f: (r: Ledger['rows'][number]) => boolean) =>
      ledger.rows.filter(f).length;
    ctx.out(
      `plan-deltas: ${count((r) => r.status === 'queued')} endpoints queued for deltas, ` +
        `${carried} carried forward with their scenarios, ${count((r) => r.change === 'carried' && r.status === 'needs_human')} open items carried, ` +
        `${removed} removed endpoints recorded, ${count((r) => r.change !== 'carried' && r.status === 'needs_human')} unassigned`,
    );
    return 0;
  },
};

// ---------------------------------------------------------------------------
// mark-changes
// ---------------------------------------------------------------------------

export const markChangesCommand: Command = {
  name: 'mark-changes',
  summary:
    'Phase 2: mark the evidence items whose lines changed since the previous snapshot, with their commits',
  usage: '--snapshot <label> --ids EP-0001,...',
  options: {
    snapshot: { type: 'string' },
    ids: { type: 'string', multiple: true },
  },
  run(ctx) {
    const to = required(ctx, 'snapshot');
    const ids = list(ctx, 'ids');
    if (!ids.length) throw new UserError('--ids is required');
    const config = loadConfig(ctx.paths);
    const step = new StepGit(ctx.paths, config, loadChanges(ctx.paths, to));
    for (const id of ids) {
      const packs = loadEvidence(ctx.paths, to, id);
      if (!packs.length)
        throw new UserError(
          `${id}: no evidence at ${to}; run the explorers first`,
        );
      const counts: string[] = [];
      for (const pack of packs) {
        pack.changed_items = step.changedItems(pack);
        writeJson(ctx.paths.evidence(to, id, pack.side), pack);
        counts.push(
          `${pack.side} ${pack.changed_items.length}/${pack.evidence.length}`,
        );
      }
      ctx.out(`${id}: changed items ${counts.join(', ')}`);
    }
    return 0;
  },
};

// ---------------------------------------------------------------------------
// changes-report
// ---------------------------------------------------------------------------

export function changesReport(ctx: Ctx, to: string): string {
  const changes = loadChanges(ctx.paths, to);
  const matches = loadMatches(ctx.paths, to);
  const issues = loadIssues(ctx.paths);
  const count = (k: string) =>
    changes.endpoints.filter((e) => e.change === k).length;
  const lines = [
    `Walk from ${changes.from} to ${to}.`,
    '',
    '| Added | Changed | Removed | Unchanged | Unattached commit groups | Tickets in scope |',
    '| --- | --- | --- | --- | --- | --- |',
    `| ${count('added')} | ${count('changed')} | ${count('removed')} | ${count('carried')} | ${changes.unattached.length} | ${changes.tickets.length} |`,
    '',
    '**Commits per repo**',
    '',
  ];
  for (const [repo, r] of Object.entries(changes.repos)) {
    const n = changes.commits.filter((c) => c.repo === repo).length;
    lines.push(
      `- ${repo}: ${r.from_commit.slice(0, 12)}..${r.to_commit.slice(0, 12)}, ${n} commits referenced`,
    );
  }
  const moving = changes.endpoints.filter((e) => e.change !== 'carried');
  if (moving.length) {
    lines.push(
      '',
      '**Endpoint changes**',
      '',
      '| Endpoint | Change | Tickets (literal key) | Why |',
      '| --- | --- | --- | --- |',
    );
    for (const e of moving)
      lines.push(
        `| ${e.endpoint_id} | ${e.change} | ${e.ticket_keys.join(', ') || 'none'} | ${e.reasons.join('; ').replace(/\|/g, '\\|')} |`,
      );
  }
  const renames = changes.endpoints.filter(
    (e) => e.change === 'removed' && e.rename_candidate,
  );
  if (renames.length) {
    lines.push(
      '',
      '**Rename candidates** (not applied; the ids stay different)',
      '',
    );
    for (const e of renames)
      lines.push(
        `- ${e.endpoint_id} -> ${e.rename_candidate!.endpoint_id} (${e.rename_candidate!.reason})`,
      );
  }
  if (matches) {
    const medium = matches.matches.filter((m) => m.confidence === 'medium');
    lines.push(
      '',
      `**Ticket matcher**: ${matches.matches.filter((m) => m.confidence === 'high').length} high matches (accepted), ` +
        `${medium.length} medium, ${matches.untracked.length} untracked changes. Model: ${matches.model}.`,
    );
    if (medium.length) {
      lines.push(
        '',
        'Medium matches need a person: set `decision` to `accepted` or `rejected` in `diff/matches.json`.',
        '',
      );
      for (const m of medium)
        lines.push(
          `- [ ] ${m.change_ref} -> ${m.ticket_key} (${issues.get(m.ticket_key)?.summary ?? 'unknown ticket'}): ` +
            m.signals
              .map(
                (s) =>
                  `${s.type} "${s.ticket_quote}" / "${s.code_or_commit_quote}"`,
              )
              .join('; '),
        );
    }
  }
  const taxonomy = loadOptional<Taxonomy>(
    ctx.paths.taxonomy(to),
    'taxonomy',
    true,
  );
  if (taxonomy) {
    const caps = capabilityOf(taxonomy);
    const added = changes.endpoints.filter((e) => e.change === 'added');
    if (added.length) {
      lines.push(
        '',
        '**New endpoints placed** (review: this approves the taxonomy for them)',
        '',
      );
      for (const e of added)
        lines.push(
          `- ${e.endpoint_id} -> ${caps.get(e.endpoint_id) ?? `unassigned: ${taxonomy.unassigned.find((u) => u.endpoint_id === e.endpoint_id)?.why}`}`,
        );
    }
  }
  const ledger = loadOptional<Ledger>(ctx.paths.ledger(to), 'ledger');
  lines.push(
    '',
    ledger
      ? `Ledger written: ${ledger.rows.filter((r) => r.status === 'queued').length} endpoints queued for deltas.`
      : 'No ledger yet: it is written once every medium match has a decision.',
  );
  return lines.join('\n');
}

export const changesReportCommand: Command = {
  name: 'changes-report',
  summary: 'Phase 2: the pull request description for a changes step',
  usage: '--snapshot <label>',
  options: { snapshot: { type: 'string' } },
  run(ctx) {
    ctx.out(changesReport(ctx, required(ctx, 'snapshot')));
    return 0;
  },
};
