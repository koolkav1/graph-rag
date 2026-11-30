// Deterministic bookkeeping for Phase 1, so the orchestrator never has to
// decide anything a script can decide.

import { createHash } from 'node:crypto';
import { loadConfig } from '../lib/config.js';
import {
  type Command,
  type Ctx,
  flag,
  list,
  required,
  str,
} from '../lib/command.js';
import { git } from '../lib/git.js';
import { UserError, writeJson } from '../lib/io.js';
import {
  capabilityOf,
  endpointsById,
  loadEvidence,
  loadInventories,
  loadLedger,
  loadOptional,
  loadRunConfig,
  loadScenarioIds,
  loadScenarios,
  loadTaxonomy,
  loadVerify,
} from '../lib/snapshot.js';
import type {
  Ledger,
  RunConfig,
  ScenarioFile,
  ScenarioIdRow,
} from '../lib/types.js';
import { checkVerdicts, isVerifiedClean } from './checks.js';
import {
  deltaContext,
  deltaProblems,
  loadDeltaInputs,
} from './delta-checks.js';
import { loadDelta } from '../lib/phase2.js';

// ---------------------------------------------------------------------------
// apply-taxonomy
// ---------------------------------------------------------------------------

const UNASSIGNED = 'unassigned in capabilities.yaml';

export function taxonomyProblems(
  endpointIds: string[],
  taxonomy: ReturnType<typeof loadTaxonomy>,
): string[] {
  const problems: string[] = [];
  const counts = new Map<string, number>();
  const bump = (id: string) => counts.set(id, (counts.get(id) ?? 0) + 1);
  taxonomy.areas.forEach((a) =>
    a.capabilities.forEach((c) => c.endpoint_ids.forEach(bump)),
  );
  taxonomy.unassigned.forEach((u) => bump(u.endpoint_id));
  const known = new Set(endpointIds);
  for (const id of endpointIds) {
    const n = counts.get(id) ?? 0;
    if (n === 0)
      problems.push(
        `${id}: missing (every endpoint goes in exactly one capability or in "unassigned")`,
      );
    if (n > 1) problems.push(`${id}: listed ${n} times`);
  }
  for (const id of counts.keys())
    if (!known.has(id))
      problems.push(`${id}: not an endpoint of this snapshot`);
  const slugs = taxonomy.areas.flatMap((a) =>
    a.capabilities.map((c) => `${a.slug}.${c.slug}`),
  );
  for (const s of new Set(slugs))
    if (slugs.filter((x) => x === s).length > 1)
      problems.push(`${s}: capability slug used twice`);
  return problems;
}

export const applyTaxonomyCommand: Command = {
  name: 'apply-taxonomy',
  summary:
    'Check capabilities.yaml covers every endpoint once, then copy capabilities into the ledger',
  usage: '--snapshot <label> [--check-only]',
  options: { snapshot: { type: 'string' }, 'check-only': { type: 'boolean' } },
  run(ctx) {
    const snapshot = required(ctx, 'snapshot');
    const config = loadConfig(ctx.paths);
    const taxonomy = loadTaxonomy(ctx.paths, snapshot);
    const ids = [
      ...endpointsById(loadInventories(ctx.paths, config, snapshot)).keys(),
    ];
    const problems = taxonomyProblems(ids, taxonomy);
    for (const p of problems) ctx.err(`apply-taxonomy: ${p}`);
    if (problems.length) return 1;
    if (flag(ctx, 'check-only')) {
      ctx.out('apply-taxonomy: ok');
      return 0;
    }
    const ledger = loadLedger(ctx.paths, snapshot);
    const caps = capabilityOf(taxonomy);
    const why = new Map(taxonomy.unassigned.map((u) => [u.endpoint_id, u.why]));
    for (const row of ledger.rows) {
      if (row.status !== 'queued' && row.capability) continue; // never rewrite finished work
      row.capability = caps.get(row.endpoint_id) ?? null;
      if (
        row.status === 'needs_human' &&
        row.last_error?.startsWith(UNASSIGNED) &&
        row.capability
      ) {
        row.status = 'queued'; // a reviewer moved it into a capability
        row.last_error = null;
      }
      if (why.has(row.endpoint_id)) {
        row.status = 'needs_human';
        row.last_error = `${UNASSIGNED}: ${why.get(row.endpoint_id)}`;
      }
    }
    writeJson(ctx.paths.ledger(snapshot), ledger);
    ctx.out(
      `apply-taxonomy: ${caps.size} endpoints assigned, ${why.size} unassigned (now open items)`,
    );
    return 0;
  },
};

// ---------------------------------------------------------------------------
// next-batch
// ---------------------------------------------------------------------------

export type NextBatch =
  | { action: 'exit'; reason: string }
  | {
      action: 'run';
      /** 1 for the baseline, 2 for a snapshot reached by the walk. */
      phase: 1 | 2;
      prompt: string;
      snapshot: string;
      from: string | null;
      ids: string[];
      branch: string;
      pilot: string | null;
    };

/** The controller (class) part of an action symbol, used to keep one controller in one batch. */
function controllerOf(symbol: string): string {
  const parts = symbol.split(/[.#]/);
  return parts.length > 1 ? parts.slice(0, -1).join('.') : symbol;
}

export function pickBatch(
  ledger: Ledger,
  runConfig: RunConfig,
  controllerFor: (id: string) => string,
): { ids: string[]; pilot: string | null } {
  let queued = ledger.rows.filter((r) => r.status === 'queued');
  let pilot: string | null = null;
  if (
    runConfig.pilot_capability &&
    queued.some((r) => r.capability === runConfig.pilot_capability)
  ) {
    pilot = runConfig.pilot_capability;
    queued = queued.filter((r) => r.capability === pilot);
  }
  const ids: string[] = [];
  let i = 0;
  while (i < queued.length && ids.length < runConfig.batch_size) {
    const controller = controllerFor(queued[i].endpoint_id);
    const group: string[] = [];
    while (
      i < queued.length &&
      controllerFor(queued[i].endpoint_id) === controller
    )
      group.push(queued[i++].endpoint_id);
    if (ids.length && ids.length + group.length > runConfig.batch_size) break;
    ids.push(...group.slice(0, runConfig.batch_size - ids.length));
  }
  return { ids, pilot };
}

export function nextBatch(
  ctx: Ctx,
  opts: { openBranches: string[] },
): NextBatch {
  const config = loadConfig(ctx.paths);
  if (opts.openBranches.length) {
    return {
      action: 'exit',
      reason: `a batch is waiting for review (${opts.openBranches.join(', ')})`,
    };
  }
  for (const { label } of config.snapshots) {
    const ledger = loadOptional<Ledger>(ctx.paths.ledger(label), 'ledger');
    if (!ledger || !ledger.rows.some((r) => r.status === 'queued')) continue;
    const runConfig = loadRunConfig(ctx.paths, label);
    if (runConfig.paused)
      return {
        action: 'exit',
        reason: `snapshot ${label} is paused (run-config.json)`,
      };
    if (ledger.rows.some((r) => r.status === 'queued' && !r.capability)) {
      return {
        action: 'exit',
        reason: `snapshot ${label}: queued endpoints have no capability; merge the taxonomy and run apply-taxonomy`,
      };
    }
    const endpoints = endpointsById(loadInventories(ctx.paths, config, label));
    const { ids, pilot } = pickBatch(ledger, runConfig, (id) =>
      controllerOf(endpoints.get(id)?.endpoint.action_symbol ?? id),
    );
    return {
      action: 'run',
      phase: ledger.from ? 2 : 1,
      prompt: ledger.from
        ? 'prompts/phase2-batch.md'
        : 'prompts/phase1-batch.md',
      snapshot: label,
      from: ledger.from ?? null,
      ids,
      branch: `batch/${label}/${ids[0]}-${ids.at(-1)}`,
      pilot,
    };
  }
  return { action: 'exit', reason: 'nothing is queued in any snapshot' };
}

export const nextBatchCommand: Command = {
  name: 'next-batch',
  summary:
    'Decide whether a batch (Phase 1 or 2) should run and which endpoints it takes (prints JSON)',
  usage: '[--no-remote]',
  options: { 'no-remote': { type: 'boolean' } },
  run(ctx) {
    const openBranches = flag(ctx, 'no-remote')
      ? []
      : git(ctx.paths.root, ['ls-remote', '--heads', 'origin', 'batch/*'])
          .split('\n')
          .filter(Boolean)
          .map((l) => l.split('\t')[1].replace('refs/heads/', ''));
    ctx.out(JSON.stringify(nextBatch(ctx, { openBranches }), null, 2));
    return 0;
  },
};

// ---------------------------------------------------------------------------
// update-ledger
// ---------------------------------------------------------------------------

export const updateLedgerCommand: Command = {
  name: 'update-ledger',
  summary:
    'Record a batch: verified when the files prove it, needs_human with the reason you give',
  usage:
    '--snapshot <label> --ids EP-0001,... [--needs-human "EP-0002=reason"] [--pr <url>]',
  options: {
    snapshot: { type: 'string' },
    ids: { type: 'string', multiple: true },
    'needs-human': { type: 'string', multiple: true },
    pr: { type: 'string' },
  },
  run(ctx) {
    const snapshot = required(ctx, 'snapshot');
    const ledger = loadLedger(ctx.paths, snapshot);
    const human = new Map<string, string>();
    const raw = ctx.opts['needs-human'];
    for (const entry of Array.isArray(raw) ? raw : raw ? [String(raw)] : []) {
      const eq = entry.indexOf('=');
      if (eq < 0 || !entry.slice(eq + 1).trim())
        throw new UserError(`--needs-human "${entry}" must be ID=reason`);
      human.set(entry.slice(0, eq).trim(), entry.slice(eq + 1).trim());
    }
    const ids = [...new Set([...list(ctx, 'ids'), ...human.keys()])];
    if (!ids.length) throw new UserError('--ids is required');
    const problems: string[] = [];
    const phase2 = ledger.from
      ? deltaContext(ctx.paths, loadConfig(ctx.paths), snapshot, true)
      : null;
    for (const id of ids) {
      const row = ledger.rows.find((r) => r.endpoint_id === id);
      if (!row) {
        problems.push(`${id}: not in the ledger`);
        continue;
      }
      row.attempts += 1;
      row.pull_request = str(ctx, 'pr') ?? row.pull_request;
      if (human.has(id)) {
        row.status = 'needs_human';
        row.last_error = human.get(id)!;
        continue;
      }
      const scenarios = loadScenarios(ctx.paths, snapshot, id);
      const verify = loadVerify(ctx.paths, snapshot, id);
      const verdictProblems =
        scenarios && verify
          ? checkVerdicts(
              scenarios,
              verify,
              loadEvidence(ctx.paths, snapshot, id),
            )
          : ['files missing'];
      if (phase2 && row.change !== 'carried') {
        const inputs = loadDeltaInputs(ctx.paths, snapshot, row, phase2);
        verdictProblems.push(...deltaProblems(inputs));
        if (inputs.deltaVerify?.verdict !== 'pass')
          verdictProblems.push(`${id}: the delta verifier did not pass it`);
      }
      if (isVerifiedClean(scenarios, verify) && !verdictProblems.length) {
        row.status = 'verified';
        row.last_error = null;
      } else {
        problems.push(
          `${id}: the files do not prove it verified (${verdictProblems[0] ?? 'a scenario failed or a coverage gap remains'}); ` +
            'pass --needs-human "ID=reason" after the repair round',
        );
      }
    }
    for (const p of problems) ctx.err(`update-ledger: ${p}`);
    if (problems.length) return 1;
    writeJson(ctx.paths.ledger(snapshot), ledger);
    ctx.out(`update-ledger: recorded ${ids.length} endpoints`);
    const runConfig = loadRunConfig(ctx.paths, snapshot);
    const pilot = runConfig.pilot_capability;
    if (
      pilot &&
      !ledger.rows.some((r) => r.status === 'queued' && r.capability === pilot)
    ) {
      writeJson(ctx.paths.runConfig(snapshot), {
        ...runConfig,
        paused: true,
        pilot_capability: null,
      });
      ctx.out(
        `update-ledger: pilot ${pilot} finished; paused the snapshot for review (run-config.json)`,
      );
    }
    return 0;
  },
};

// ---------------------------------------------------------------------------
// register-ids
// ---------------------------------------------------------------------------

const normaliseTitle = (t: string) =>
  t.toLowerCase().replace(/\s+/g, ' ').trim();

const titlesOf = (r: ScenarioIdRow) => [
  r.title,
  ...(r.aliases ?? []).map((a) => a.title),
];

/**
 * Permanent ids for verified scenarios: <area>.<capability>.<4 hex>, 6 hex on
 * collision. A Phase 2 scenario that continues an earlier one (`was`) keeps
 * its id; a new title becomes an alias of that id.
 */
export function registerScenarioIds(
  rows: ScenarioIdRow[],
  entries: {
    endpoint_id: string;
    capability: string;
    title: string;
    was?: string | null;
  }[],
  snapshot: string,
): ScenarioIdRow[] {
  const added: ScenarioIdRow[] = [];
  for (const e of entries) {
    const title = normaliseTitle(e.title);
    if (e.was) {
      const row = rows.find((r) => r.id === e.was);
      if (!row) throw new UserError(`unknown scenario id ${e.was}`);
      if (!titlesOf(row).some((t) => normaliseTitle(t) === title))
        (row.aliases ??= []).push({ title: e.title, snapshot });
      continue;
    }
    if (
      rows.some(
        (r) =>
          r.endpoint_id === e.endpoint_id &&
          titlesOf(r).some((t) => normaliseTitle(t) === title),
      )
    )
      continue;
    const hash = createHash('sha256')
      .update(`${e.endpoint_id}\n${title}`)
      .digest('hex');
    let id = `${e.capability}.${hash.slice(0, 4)}`;
    if (rows.some((r) => r.id === id))
      id = `${e.capability}.${hash.slice(0, 6)}`;
    if (rows.some((r) => r.id === id))
      throw new UserError(
        `scenario id collision on ${id}; rename one scenario title`,
      );
    const row = {
      id,
      endpoint_id: e.endpoint_id,
      title: e.title,
      first_seen: snapshot,
    };
    rows.push(row);
    added.push(row);
  }
  return added;
}

/** The permanent id of a scenario, or null when it has not been registered. */
export function scenarioIdOf(
  rows: ScenarioIdRow[],
  endpointId: string,
  title: string,
): string | null {
  const t = normaliseTitle(title);
  return (
    rows.find(
      (r) =>
        r.endpoint_id === endpointId &&
        titlesOf(r).some((x) => normaliseTitle(x) === t),
    )?.id ?? null
  );
}

export const registerIdsCommand: Command = {
  name: 'register-ids',
  summary:
    'Give every scenario of a verified endpoint a permanent id (append-only ids/scenarios.json)',
  usage: '--snapshot <label>',
  options: { snapshot: { type: 'string' } },
  run(ctx) {
    const snapshot = required(ctx, 'snapshot');
    const ledger = loadLedger(ctx.paths, snapshot);
    const rows = loadScenarioIds(ctx.paths);
    const entries = ledger.rows
      .filter((r) => r.status === 'verified')
      .flatMap((r) => {
        const file = loadScenarios(ctx.paths, snapshot, r.endpoint_id);
        const delta =
          r.change && r.change !== 'carried'
            ? loadDelta(ctx.paths, snapshot, r.endpoint_id)
            : null;
        return (file?.scenarios ?? []).map((s) => ({
          endpoint_id: r.endpoint_id,
          capability: r.capability!,
          title: s.title,
          was:
            delta?.scenarios.find((d) => d.local_key === s.local_key)?.was ??
            null,
        }));
      });
    const aliasesBefore = rows.reduce(
      (n, r) => n + (r.aliases?.length ?? 0),
      0,
    );
    const added = registerScenarioIds(rows, entries, snapshot);
    const aliases =
      rows.reduce((n, r) => n + (r.aliases?.length ?? 0), 0) - aliasesBefore;
    writeJson(ctx.paths.idsScenarios, { scenarios: rows });
    ctx.out(
      `register-ids: ${added.length} new scenario ids${aliases ? `, ${aliases} new titles for existing ids` : ''}`,
    );
    return 0;
  },
};

// ---------------------------------------------------------------------------
// compare-second
// ---------------------------------------------------------------------------

/** Quoted strings and numbers in a scenario file's step texts. */
function literals(file: ScenarioFile): string[] {
  const out: string[] = [];
  for (const sc of file.scenarios) {
    for (const st of sc.steps) {
      for (const m of st.text.matchAll(/"([^"]+)"|\b\d+(?:\.\d+)?\b/g))
        out.push(m[1] ?? m[0]);
    }
  }
  return [...new Set(out)].sort();
}

/** Differences between two independent decipher outputs on kinds, count and literal values. */
export function compareSecond(
  first: ScenarioFile,
  second: ScenarioFile,
): string[] {
  const diffs: string[] = [];
  const kinds = (f: ScenarioFile) =>
    f.scenarios
      .map((s) => s.kind)
      .sort()
      .join(',');
  if (first.scenarios.length !== second.scenarios.length) {
    diffs.push(
      `scenario count ${first.scenarios.length} vs ${second.scenarios.length}`,
    );
  }
  if (kinds(first) !== kinds(second))
    diffs.push(`scenario kinds [${kinds(first)}] vs [${kinds(second)}]`);
  const a = literals(first);
  const b = literals(second);
  const onlyA = a.filter((x) => !b.includes(x));
  const onlyB = b.filter((x) => !a.includes(x));
  if (onlyA.length || onlyB.length) {
    diffs.push(
      `literal values only in the first: [${onlyA.join(' | ')}]; only in the second: [${onlyB.join(' | ')}]`,
    );
  }
  return diffs;
}

export const compareSecondCommand: Command = {
  name: 'compare-second',
  summary:
    'Compare second-opinion scenarios with the first on kinds, count and literal values',
  usage: '--snapshot <label> --ids EP-0010,...',
  options: {
    snapshot: { type: 'string' },
    ids: { type: 'string', multiple: true },
  },
  run(ctx) {
    const snapshot = required(ctx, 'snapshot');
    let differing = 0;
    for (const id of list(ctx, 'ids')) {
      const first = loadScenarios(ctx.paths, snapshot, id);
      const second = loadOptional<ScenarioFile>(
        ctx.paths.secondOpinion(snapshot, id),
        'scenarios',
      );
      if (!first || !second)
        throw new UserError(
          `${id}: needs both scenarios/${id}.json and scenarios/${id}.second.json`,
        );
      const diffs = compareSecond(first, second);
      if (diffs.length) differing++;
      ctx.out(
        diffs.length ? `${id}: DIFFERS: ${diffs.join('; ')}` : `${id}: same`,
      );
    }
    ctx.out(
      differing
        ? `compare-second: ${differing} endpoints differ; mark them needs_human with both files kept`
        : 'compare-second: all agree',
    );
    return 0;
  },
};
