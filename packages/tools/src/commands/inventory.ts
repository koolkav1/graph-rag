import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkoutPath, loadConfig, previousSnapshot } from '../lib/config.js';
import { git } from '../lib/git.js';
import { GRPC_ROUTE, isGrpc } from '../lib/grpc.js';
import { dataFactProblems, mergeDataFacts } from '../lib/data-contract.js';
import { validate } from '../lib/schemas.js';
import {
  mergeShapes,
  shapeProblems,
  unresolvedReasons,
} from '../lib/shapes.js';
import { type Command, type Ctx, flag, required } from '../lib/command.js';
import { exists, readJson, UserError, writeJson } from '../lib/io.js';
import {
  endpointsById,
  loadEndpointIds,
  loadInventories,
  loadOptional,
} from '../lib/snapshot.js';
import type {
  Config,
  EndpointIdRow,
  Inventory,
  Join,
  Ledger,
  Manifest,
  RunConfig,
} from '../lib/types.js';

// ---------------------------------------------------------------------------
// assign-endpoint-ids
// ---------------------------------------------------------------------------

export interface AssignResult {
  added: string[];
  aliased: string[];
  /** Ids seen in the previous snapshot that this snapshot no longer has. */
  missing: {
    id: string;
    repo: string;
    verb: string;
    route: string;
    action_symbol: string;
  }[];
  /** New ids that might be one of the missing ones renamed: same repo, and same route or same method name. */
  renameCandidates: { missing: string; added: string; reason: string }[];
}

function methodName(symbol: string): string {
  return symbol.split(/[.#:]/).at(-1) ?? symbol;
}

/**
 * Give every endpoint a permanent id. Match on action symbol, then on verb plus
 * route, within the same repo; a match on one records the other as an alias.
 * Renames are reported, never applied: a person decides.
 */
export function assignEndpointIds(
  rows: EndpointIdRow[],
  inventories: Inventory[],
  snapshot: string,
  previousIds: Set<string>,
): AssignResult {
  const result: AssignResult = {
    added: [],
    aliased: [],
    missing: [],
    renameCandidates: [],
  };
  let next =
    rows.reduce((max, r) => Math.max(max, Number(r.id.slice(3))), 0) + 1;
  const seen = new Set<string>();

  for (const inv of inventories) {
    const symbolCount = new Map<string, number>();
    for (const e of inv.endpoints ?? []) {
      symbolCount.set(
        e.action_symbol,
        (symbolCount.get(e.action_symbol) ?? 0) + 1,
      );
    }
    const used = new Set<string>();
    for (const e of inv.endpoints ?? []) {
      const sameRepo = rows.filter(
        (r) => r.repo === inv.repo && !used.has(r.id),
      );
      const forms = (r: EndpointIdRow) => [r, ...r.aliases];
      const isSymbol = (r: EndpointIdRow) =>
        forms(r).some((f) => f.action_symbol === e.action_symbol);
      const isRoute = (r: EndpointIdRow) =>
        forms(r).some((f) => f.verb === e.verb && f.route === e.route);
      // One handler may serve several routes or verbs: then the symbol alone
      // does not identify an endpoint, and symbol plus route must match.
      const symbolUnique = symbolCount.get(e.action_symbol) === 1;
      const row =
        sameRepo.find((r) => isSymbol(r) && isRoute(r)) ??
        (symbolUnique ? sameRepo.find(isSymbol) : undefined) ??
        sameRepo.find(isRoute);
      if (row) {
        const known = forms(row).some(
          (f) =>
            f.action_symbol === e.action_symbol &&
            f.verb === e.verb &&
            f.route === e.route,
        );
        if (!known) {
          row.aliases.push({
            action_symbol: e.action_symbol,
            verb: e.verb,
            route: e.route,
            snapshot,
          });
          result.aliased.push(row.id);
        }
        e.id = row.id;
      } else {
        const id = `EP-${String(next++).padStart(4, '0')}`;
        rows.push({
          id,
          repo: inv.repo,
          action_symbol: e.action_symbol,
          verb: e.verb,
          route: e.route,
          first_seen: snapshot,
          aliases: [],
        });
        e.id = id;
        result.added.push(id);
      }
      used.add(e.id);
      seen.add(e.id);
    }
  }

  for (const id of previousIds) {
    if (seen.has(id)) continue;
    const row = rows.find((r) => r.id === id)!;
    result.missing.push({
      id,
      repo: row.repo,
      verb: row.verb,
      route: row.route,
      action_symbol: row.action_symbol,
    });
    for (const added of result.added) {
      const a = rows.find((r) => r.id === added)!;
      if (a.repo !== row.repo) continue;
      if (a.verb === row.verb && a.route === row.route) {
        result.renameCandidates.push({
          missing: id,
          added,
          reason: 'same verb and route',
        });
      } else if (
        methodName(a.action_symbol) === methodName(row.action_symbol)
      ) {
        result.renameCandidates.push({
          missing: id,
          added,
          reason: 'same method name',
        });
      }
    }
  }
  return result;
}

export const assignEndpointIdsCommand: Command = {
  name: 'assign-endpoint-ids',
  summary:
    'Give every endpoint in a snapshot a permanent EP-#### id (append-only ids/endpoints.json)',
  usage: '--snapshot <label>',
  options: { snapshot: { type: 'string' } },
  run(ctx) {
    const snapshot = required(ctx, 'snapshot');
    const config = loadConfig(ctx.paths);
    const inventories = loadInventories(ctx.paths, config, snapshot);
    if (!inventories.length)
      throw new UserError(
        `no inventories under snapshots/${snapshot}/inventory/`,
      );
    const rows = loadEndpointIds(ctx.paths);
    const prev = previousSnapshot(config, snapshot);
    const previousIds = new Set<string>();
    if (prev) {
      for (const inv of loadInventories(ctx.paths, config, prev)) {
        for (const e of inv.endpoints ?? []) if (e.id) previousIds.add(e.id);
      }
    }
    const result = assignEndpointIds(rows, inventories, snapshot, previousIds);
    writeJson(ctx.paths.idsEndpoints, { endpoints: rows });
    for (const inv of inventories)
      writeJson(ctx.paths.inventory(snapshot, inv.repo), inv);
    ctx.out(
      `new ids: ${result.added.length}; aliases recorded: ${result.aliased.length}`,
    );
    for (const m of result.missing) {
      ctx.out(
        `missing since ${prev}: ${m.id} ${m.verb} ${m.route} (${m.action_symbol})`,
      );
    }
    for (const r of result.renameCandidates) {
      ctx.out(
        `rename candidate: ${r.missing} -> ${r.added} (${r.reason}); not applied, a person decides`,
      );
    }
    return 0;
  },
};

// ---------------------------------------------------------------------------
// join
// ---------------------------------------------------------------------------

/** Lower-case path segments with every parameter written as {}. Query, host and trailing slash removed. */
export function normaliseRoute(route: string): string[] {
  let path = route.trim();
  path = path.replace(/^[a-z]+:\/\/[^/]+/i, ''); // scheme and host
  path = path.replace(/\?\/([\w-]+)/, '/$1'); // SvelteKit named form action ?/name
  path = path.replace(/[?#].*$/, '');
  return path
    .split('/')
    .filter(Boolean)
    .map((seg) => {
      if (
        /^(\*{1,2}|\{\*{1,2}.*\}|\{\.\.\..*\}|\[{1,2}\.\.\..*\]{1,2}|:.+[*+])$/.test(
          seg,
        )
      )
        return '**';
      if (
        /^\{.*\}$/.test(seg) ||
        /^:/.test(seg) ||
        /^\$\{.*\}$/.test(seg) ||
        /^<.*>$/.test(seg) ||
        /^\[.*\]$/.test(seg)
      ) {
        return '{}';
      }
      return seg.toLowerCase();
    });
}

/**
 * How well a backend route matches a call path: -1 when it cannot. A shared
 * literal segment scores 2, parameter against parameter 1, a parameter against
 * a literal 0, so "orders/{id}" beats "orders/recent" for a call to
 * "orders/{id}". A trailing catch-all ("**") matches the rest of the path.
 */
function matchScore(route: string[], call: string[]): number {
  const catchAll = route.indexOf('**');
  const fixed = catchAll >= 0 ? route.slice(0, catchAll) : route;
  if (catchAll >= 0 ? call.length < fixed.length : call.length !== route.length)
    return -1;
  let score = 0;
  for (let i = 0; i < fixed.length; i++) {
    if (fixed[i] === call[i]) score += fixed[i] === '{}' ? 1 : 2;
    else if (fixed[i] !== '{}' && call[i] !== '{}') return -1;
  }
  // A catch-all must share a literal, or it would swallow unrelated calls.
  return catchAll >= 0 && score < 2 ? -1 : score;
}

/** Keep only the candidates sharing the most literal segments with the call. */
function best<T extends { score: number }>(
  candidates: T[],
  minScore: number,
): T[] {
  const top = Math.max(-1, ...candidates.map((c) => c.score));
  return top < minScore ? [] : candidates.filter((c) => c.score === top);
}

/**
 * Link frontend calls to backend endpoints on verb plus path. Exact match
 * first; then the frontend path may carry a prefix the backend route lacks
 * (a base URL). Several matches are ambiguous and never resolved by guessing.
 * gRPC calls (verb GRPC) match a GRPC endpoint's full method name exactly.
 */
export function joinInventories(
  snapshot: string,
  inventories: Inventory[],
): Join {
  // Any repo may hold endpoints and calls: full-stack frameworks have both.
  const endpoints = inventories.flatMap((inv) =>
    (inv.endpoints ?? []).map((e) => ({
      id: e.id!,
      verb: e.verb.toUpperCase(),
      route: e.route,
      segs: normaliseRoute(e.route),
      entry: e.entry_class,
    })),
  );
  const join: Join = {
    snapshot,
    links: [],
    ambiguous: [],
    frontend_unmatched: [],
    backend_unmatched: [],
    join_rate: 0,
  };
  // One match links; several are ambiguous and never resolved by guessing.
  const record = (
    repo: string,
    http_call_id: string,
    hits: { id: string }[],
    match: 'exact' | 'pattern',
    reason: 'no_endpoint' | 'grpc_name_case' = 'no_endpoint',
  ) => {
    if (hits.length === 1)
      join.links.push({ endpoint_id: hits[0].id, repo, http_call_id, match });
    else if (hits.length > 1)
      join.ambiguous.push({
        repo,
        http_call_id,
        candidates: hits.map((h) => h.id).sort(),
      });
    else join.frontend_unmatched.push({ repo, http_call_id, reason });
  };

  for (const inv of inventories) {
    for (const call of inv.http_calls ?? []) {
      if (!call.resolved) {
        join.frontend_unmatched.push({
          repo: inv.repo,
          http_call_id: call.id,
          reason: 'unresolved_url',
        });
        continue;
      }
      const verb = call.verb.toUpperCase();
      let hits: { id: string }[] = [];
      let match: 'exact' | 'pattern' = 'exact';
      if (isGrpc(verb)) {
        // A gRPC method links only to a GRPC endpoint of the same full name:
        // case-sensitive and whole, never by a base-URL suffix, a parameter
        // or a handler for ANY verb, so a wrong name links to nothing.
        const grpc = endpoints.filter((e) => e.verb === 'GRPC');
        hits = GRPC_ROUTE.test(call.url_pattern)
          ? grpc.filter((e) => e.route === call.url_pattern)
          : [];
        // A name that differs only in case is still no match, but it is the
        // likeliest extractor bug (a JS key such as getInvoice), so say so.
        const lower = call.url_pattern.toLowerCase();
        const caseOnly = grpc.some((e) => e.route.toLowerCase() === lower);
        record(
          inv.repo,
          call.id,
          hits,
          match,
          caseOnly ? 'grpc_name_case' : 'no_endpoint',
        );
        continue;
      }
      const segs = normaliseRoute(call.url_pattern);
      // Handlers for this verb first; handlers accepting any verb only if none match.
      for (const candidates of [
        endpoints.filter((e) => e.verb === verb),
        endpoints.filter((e) => e.verb === 'ANY'),
      ]) {
        hits = best(
          candidates.map((e) => ({ ...e, score: matchScore(e.segs, segs) })),
          0,
        );
        match = 'exact';
        if (!hits.length) {
          // The call may carry a base URL prefix the route lacks: match the route
          // against the end of the call's path, and require a shared literal.
          const suffix = candidates.map((e) => ({
            ...e,
            score: Math.max(
              -1,
              ...segs
                .slice(1)
                .map((_, i) => matchScore(e.segs, segs.slice(i + 1))),
            ),
          }));
          hits = best(suffix, 2);
          match = 'pattern';
        }
        if (hits.length) break;
      }
      record(inv.repo, call.id, hits, match);
    }
  }

  const linked = new Set(join.links.map((l) => l.endpoint_id));
  const ui = endpoints.filter((e) => e.entry === 'ui');
  join.backend_unmatched = ui
    .filter((e) => !linked.has(e.id))
    .map((e) => e.id)
    .sort();
  join.join_rate = ui.length
    ? Math.round(
        (ui.filter((e) => linked.has(e.id)).length / ui.length) * 1000,
      ) / 1000
    : 0;
  return join;
}

export const joinCommand: Command = {
  name: 'join',
  summary:
    'Link frontend calls (HTTP and gRPC) to backend endpoints; reports the join rate',
  usage: '--snapshot <label>',
  options: { snapshot: { type: 'string' } },
  run(ctx) {
    const snapshot = required(ctx, 'snapshot');
    const config = loadConfig(ctx.paths);
    const inventories = loadInventories(ctx.paths, config, snapshot);
    endpointsById(inventories); // fails early when ids are missing
    const join = joinInventories(snapshot, inventories);
    writeJson(ctx.paths.join(snapshot), join);
    ctx.out(
      `join rate ${(join.join_rate * 100).toFixed(1)}%: ${join.links.length} links, ${join.ambiguous.length} ambiguous, ` +
        `${join.frontend_unmatched.length} frontend calls unmatched, ${join.backend_unmatched.length} UI endpoints with no caller`,
    );
    return 0;
  },
};

// ---------------------------------------------------------------------------
// init-snapshot
// ---------------------------------------------------------------------------

export const initSnapshotCommand: Command = {
  name: 'init-snapshot',
  summary:
    'Create the ledger (every endpoint queued) and run-config (paused) for a snapshot',
  usage: '--snapshot <label> [--force]',
  options: { snapshot: { type: 'string' }, force: { type: 'boolean' } },
  run(ctx: Ctx) {
    const snapshot = required(ctx, 'snapshot');
    const config = loadConfig(ctx.paths);
    if (!exists(ctx.paths.manifest(snapshot)))
      throw new UserError(`run pin-sources --snapshot ${snapshot} first`);
    const existing = loadOptional<Ledger>(ctx.paths.ledger(snapshot), 'ledger');
    if (existing?.rows.some((r) => r.status !== 'queued')) {
      throw new UserError(
        `snapshots/${snapshot}/ledger.json already has work recorded; refusing to reset it`,
      );
    }
    if (existing && !flag(ctx, 'force'))
      throw new UserError(`ledger exists; pass --force to rebuild it`);
    const ids = [
      ...endpointsById(loadInventories(ctx.paths, config, snapshot)).keys(),
    ].sort();
    if (!ids.length)
      throw new UserError(`no endpoints in snapshots/${snapshot}/inventory/`);
    const ledger: Ledger = {
      snapshot,
      rows: ids.map((id) => ({
        endpoint_id: id,
        capability: null,
        status: 'queued',
        attempts: 0,
        pull_request: null,
        last_error: null,
      })),
    };
    writeJson(ctx.paths.ledger(snapshot), ledger);
    if (!exists(ctx.paths.runConfig(snapshot))) {
      const runConfig: RunConfig = {
        paused: true,
        batch_size: config.batchSize,
        pilot_capability: null,
      };
      writeJson(ctx.paths.runConfig(snapshot), runConfig);
    }
    ctx.out(`ledger: ${ids.length} endpoints queued; run-config: paused`);
    return 0;
  },
};

// ---------------------------------------------------------------------------
// run-extractors
// ---------------------------------------------------------------------------

const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/**
 * Run one repo's extractor at the snapshot's pinned commit into `out`.
 * Returns the problems; the source repo must stay untouched.
 */
function runExtractor(
  ctx: Ctx,
  repo: Config['repos'][number],
  snapshot: string,
  manifest: Manifest,
  out: string,
): string[] {
  if (!repo.extractor)
    throw new UserError(
      `${repo.id} has no extractor; follow prompts/0.2-build-extractor.md`,
    );
  const pinned = manifest.repos[repo.id];
  if (!pinned)
    throw new UserError(
      `${repo.id} is not in snapshots/${snapshot}/manifest.json`,
    );
  const dir = checkoutPath(ctx.paths, repo);
  const head = git(dir, ['rev-parse', 'HEAD']).trim();
  if (head !== pinned.commit)
    throw new UserError(
      `${repo.id} is at ${head}, not ${pinned.commit}; run pin-sources`,
    );
  const command = repo.extractor
    .replaceAll('{repo}', shellQuote(dir))
    .replaceAll('{snapshot}', shellQuote(snapshot))
    .replaceAll('{commit}', shellQuote(pinned.commit))
    .replaceAll('{out}', shellQuote(out));
  ctx.out(`${repo.id}: ${command}`);
  try {
    execSync(command, {
      cwd: ctx.paths.root,
      stdio: ['ignore', 'inherit', 'inherit'],
    });
  } catch {
    return [`${repo.id}: extractor exited with an error`];
  }
  const problems: string[] = [];
  const dirty = git(dir, ['status', '--porcelain']).trim();
  if (dirty)
    problems.push(
      `${repo.id}: the extractor changed the source repo:\n${dirty}`,
    );
  if (!exists(out)) {
    problems.push(`${repo.id}: no inventory written to ${out}`);
    return problems;
  }
  const inv = readJson<Inventory>(out);
  const invalid = validate('inventory', inv);
  for (const p of invalid) problems.push(`${repo.id}: inventory ${p}`);
  if (!invalid.length)
    for (const p of [...shapeProblems(inv), ...dataFactProblems(inv)])
      problems.push(`${repo.id}: inventory ${p}`);
  if (inv.commit !== pinned.commit)
    problems.push(
      `${repo.id}: inventory commit ${inv.commit} is not ${pinned.commit}`,
    );
  return problems;
}

export const runExtractorsCommand: Command = {
  name: 'run-extractors',
  summary:
    "Run every repo's extractor at the snapshot's pinned commit; source repos must stay untouched",
  usage: '--snapshot <label> [--repo <id>]',
  options: { snapshot: { type: 'string' }, repo: { type: 'string' } },
  run(ctx) {
    const snapshot = required(ctx, 'snapshot');
    const config = loadConfig(ctx.paths);
    if (!exists(ctx.paths.manifest(snapshot)))
      throw new UserError(`run pin-sources --snapshot ${snapshot} first`);
    const manifest = readJson<Manifest>(ctx.paths.manifest(snapshot));
    const only = typeof ctx.opts.repo === 'string' ? ctx.opts.repo : null;
    const problems: string[] = [];
    for (const repo of config.repos.filter((r) => !only || r.id === only))
      problems.push(
        ...runExtractor(
          ctx,
          repo,
          snapshot,
          manifest,
          ctx.paths.inventory(snapshot, repo.id),
        ),
      );
    for (const p of problems) ctx.err(`run-extractors: ${p}`);
    return problems.length ? 1 : 0;
  },
};

// ---------------------------------------------------------------------------
// extract-types
// ---------------------------------------------------------------------------

/**
 * Runs a repo's extractor again for a committed inventory and merges what
 * `merge` takes from the fresh run; nothing else may change. Shared by
 * extract-types and extract-data.
 */
function extractAgain(
  ctx: Ctx,
  command: string,
  merge: (
    committed: Inventory,
    fresh: Inventory,
  ) => { inventory: Inventory } | { problems: string[] },
  check: (inv: Inventory) => string[],
  report: (repo: string, inv: Inventory) => void,
): number {
  const snapshot = required(ctx, 'snapshot');
  const repoId = required(ctx, 'repo');
  const config = loadConfig(ctx.paths);
  const repo = config.repos.find((r) => r.id === repoId);
  if (!repo)
    throw new UserError(`${repoId} is not a repo in capabilities.config.yaml`);
  if (repo.extractor && !repo.extractor.includes('{out}'))
    throw new UserError(
      `${repo.id}'s extractor command has no {out}: it would write over the committed inventory; give it --out {out}`,
    );
  const target = ctx.paths.inventory(snapshot, repo.id);
  if (!exists(target))
    throw new UserError(
      `snapshots/${snapshot}/inventory/${repo.id}.json does not exist; follow prompts/phase0-extract.md for ${snapshot} first`,
    );
  if (!exists(ctx.paths.manifest(snapshot)))
    throw new UserError(`run pin-sources --snapshot ${snapshot} first`);
  const manifest = readJson<Manifest>(ctx.paths.manifest(snapshot));
  const scratch = mkdtempSync(join(tmpdir(), `kit-${command}-`));
  try {
    const fresh = join(scratch, `${repo.id}.json`);
    const problems = runExtractor(ctx, repo, snapshot, manifest, fresh);
    if (!problems.length) {
      const merged = merge(
        readJson<Inventory>(target),
        readJson<Inventory>(fresh),
      );
      if ('problems' in merged) problems.push(...merged.problems);
      else {
        problems.push(
          ...validate('inventory', merged.inventory).map((p) => `merged: ${p}`),
          ...check(merged.inventory).map((p) => `merged: ${p}`),
        );
        if (!problems.length) {
          writeJson(target, merged.inventory);
          report(repo.id, merged.inventory);
        }
      }
    }
    for (const p of problems) ctx.err(`${command}: ${p}`);
    return problems.length ? 1 : 0;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export const extractTypesCommand: Command = {
  name: 'extract-types',
  summary:
    "Add the type shapes (types, params) to a committed inventory by running the repo's extractor again; nothing else may change",
  usage: '--snapshot <label> --repo <id>',
  options: { snapshot: { type: 'string' }, repo: { type: 'string' } },
  run: (ctx) =>
    extractAgain(
      ctx,
      'extract-types',
      mergeShapes,
      shapeProblems,
      (repo, inv) => {
        const types = inv.types ?? [];
        // Unresolved anywhere in a type: the type itself, a field, an item.
        const unresolved = types
          .map((t) => ({ name: t.name, why: unresolvedReasons(t.schema) }))
          .filter((t) => t.why.length);
        const withParams = (inv.endpoints ?? []).filter((e) => e.params).length;
        ctx.out(
          `${repo}: ${types.length} types (${unresolved.length} unresolved), params on ${withParams} endpoints; nothing else changed`,
        );
        for (const t of unresolved)
          ctx.out(`  unresolved in ${t.name}: ${t.why.join('; ')}`);
      },
    ),
};

// ---------------------------------------------------------------------------
// extract-data
// ---------------------------------------------------------------------------

/** The unresolved facts of a runtime section, as `<where>: <reason>`. */
function runtimeUnresolved(inv: Inventory): string[] {
  const out: string[] = [];
  const rt = inv.runtime;
  if (!rt) return out;
  const fact = (at: string, f: object) => {
    if ('unresolved' in f) out.push(`${at}: ${String(f.unresolved)}`);
  };
  if (rt.database)
    for (const k of ['engine', 'driver', 'sign_in', 'pooling'] as const)
      fact(`database.${k}`, rt.database[k]);
  fact('auth.scheme', rt.auth.scheme);
  fact('auth.roles_claim', rt.auth.roles_claim);
  fact('tenancy', rt.tenancy);
  return out;
}

export const extractDataCommand: Command = {
  name: 'extract-data',
  summary:
    "Add the database and runtime sections to a committed inventory by running the repo's extractor again; nothing else may change",
  usage: '--snapshot <label> --repo <id>',
  options: { snapshot: { type: 'string' }, repo: { type: 'string' } },
  run: (ctx) =>
    extractAgain(
      ctx,
      'extract-data',
      mergeDataFacts,
      dataFactProblems,
      (repo, inv) => {
        const db = inv.database!;
        const unresolved = runtimeUnresolved(inv);
        ctx.out(
          `${repo}: ${db.engine ?? 'no'} database (${db.tables.length} tables, ${db.indexes.length} indexes, ${db.views.length} views, ${db.routines.length} routines, ${db.triggers.length} triggers), runtime ${inv.runtime ? `with ${unresolved.length} unresolved facts` : 'not needed (no endpoints)'}; nothing else changed`,
        );
        for (const u of unresolved) ctx.out(`  unresolved ${u}`);
      },
    ),
};
