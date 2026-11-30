// Phase 5: the roadmap. kit-graph gaps writes the signals (roadmap/signals.json)
// from the graph; the gap-analyst role proposes items from them
// (roadmap/proposals.json); this file checks the proposals, turns them into
// records with permanent ids (roadmap/roadmap.json), and keeps a person's
// decision on each. A decision counts only for the evidence it was made on,
// and only a person sets one: the pull request rule below keeps decisions out
// of any pull request that changes the proposals.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { graphLoadedPath, hashFiles } from './graph-inputs.js';
import { exists, listFiles, UserError, writeJson } from './io.js';
import type { Paths } from './paths.js';
import { loadIssues, ticketText } from './phase2.js';
import {
  loadChecked,
  loadOptional,
  loadScenarioIds,
  loadScenarios,
  loadTaxonomy,
} from './snapshot.js';
import { attributeTraffic, loadTraffic, snapshotEndpoints } from './traffic.js';
import { scenarioIdOf } from '../commands/ledger.js';
import { showFile } from './git.js';
import type {
  GapSignal,
  GapSignals,
  GraphLoaded,
  Roadmap,
  RoadmapDecision,
  RoadmapItem,
  RoadmapProposal,
  RoadmapProposals,
  SignalKind,
} from './types.js';
import { validate } from './schemas.js';

export const loadSignals = (p: Paths) =>
  loadChecked<GapSignals>(p.gapSignals, 'gap-signals');
export const loadProposals = (p: Paths) =>
  loadChecked<RoadmapProposals>(p.roadmapProposals, 'roadmap-proposals');
export const loadRoadmap = (p: Paths) =>
  loadOptional<Roadmap>(p.roadmap, 'roadmap');

/** Entry classes that are live integrations or plumbing: never retired on a missing screen. */
export const PROTECTED_ENTRY_CLASSES = [
  'public_api',
  'partner_api',
  'webhook',
  'job',
  'message',
  'health',
  'unknown',
];

/** Signal kinds each item type may rest on; every item needs at least one. */
const SUPPORTS: Record<RoadmapProposal['type'], SignalKind[]> = {
  build: ['repeated_ask', 'declined', 'parked', 'asymmetry', 'orphan'],
  generalise: ['single_client'],
  merge: ['duplicate'],
  retire: ['orphan', 'single_client'],
};
/** Item types whose decision gates anything downstream (the plan: confirmed by a person). */
export const GATED_TYPES: RoadmapProposal['type'][] = ['retire', 'merge'];

const MIN_QUOTE = 4;
const squash = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
/** A quote counts when it appears, ignoring case and runs of whitespace. */
export const quoteIn = (quote: string, text: string) =>
  squash(quote).length >= MIN_QUOTE && squash(text).includes(squash(quote));

/** The scenario's title and steps as the snapshot's scenario file has them. */
function scenarioTexts(
  paths: Paths,
  signals: GapSignals,
): (id: string) => string | null {
  const ids = loadScenarioIds(paths);
  const cache = new Map<string, string | null>();
  return (id) => {
    if (cache.has(id)) return cache.get(id)!;
    const endpoint = signals.scenarios[id]?.endpoint_id;
    let text: string | null = null;
    if (endpoint) {
      const file = loadScenarios(paths, signals.snapshot, endpoint);
      const s = file?.scenarios.find(
        (x) => scenarioIdOf(ids, endpoint, x.title) === id,
      );
      if (s)
        text = [s.title, ...s.steps.map((st) => `${st.kw} ${st.text}`)].join(
          '\n',
        );
    }
    cache.set(id, text);
    return text;
  };
}

/** Hashes of the inputs the signals read besides the graph; a change means the signals are behind. */
export function gapInputs(paths: Paths): GapSignals['inputs'] {
  const triage = listFiles(join(paths.root, 'triage'))
    .filter((f) => f === 'labels.json' || f.startsWith('eval/'))
    .map((f) => `triage/${f}`);
  return {
    traffic: exists(paths.traffic)
      ? hashFiles(paths.root, ['inputs/traffic.json'])
      : null,
    triage: triage.length ? hashFiles(paths.root, triage) : null,
  };
}

/** Why roadmap/signals.json no longer describes the repo, if it does not. */
export function signalsBehind(paths: Paths, signals: GapSignals): string[] {
  const out: string[] = [];
  const loaded = loadOptional<GraphLoaded>(
    graphLoadedPath(paths),
    'graph-loaded',
  );
  if (!loaded || JSON.stringify(loaded.units) !== JSON.stringify(signals.graph))
    out.push(
      'roadmap/signals.json was computed from another graph load; run kit-graph gaps again',
    );
  const now = gapInputs(paths);
  if (now.traffic !== signals.inputs.traffic)
    out.push(
      'inputs/traffic.json changed since roadmap/signals.json was computed; run kit-graph gaps again',
    );
  if (now.triage !== signals.inputs.triage)
    out.push(
      'triage/ changed since roadmap/signals.json was computed; run kit-graph gaps again',
    );
  return out;
}

/**
 * Why an endpoint can never be retired, judged from the repo itself (the
 * snapshot's inventory and inputs/traffic.json), never from signals.json: a
 * live integration, plumbing, an unclassified entry point, or traffic.
 */
export function retireBlockers(
  paths: Paths,
  snapshot: string,
  item: Pick<RoadmapProposal, 'capability' | 'evidence'>,
  signals: GapSignals | null,
): string[] {
  const endpoints = snapshotEndpoints(paths, snapshot);
  // An item naming no endpoint, or resting on a single-client signal,
  // retires the whole capability: every endpoint in it counts.
  const whole =
    !item.evidence.endpoints.length ||
    item.evidence.signals.some((id) => id.startsWith('single_client:'));
  const ids = new Set(item.evidence.endpoints);
  if (whole && item.capability) {
    if (!exists(paths.taxonomy(snapshot)))
      return [
        `no taxonomy for ${snapshot}, so the endpoints of ${item.capability} are unknown`,
      ];
    for (const area of loadTaxonomy(paths, snapshot).areas)
      for (const c of area.capabilities)
        if (`${area.slug}.${c.slug}` === item.capability)
          for (const e of c.endpoint_ids) ids.add(e);
  }
  const traffic = loadTraffic(paths);
  const requests = traffic
    ? attributeTraffic(traffic, [...endpoints.values()]).requests
    : new Map<string, number>();
  const kept = new Map(
    (signals?.kept ?? []).map((k) => [k.endpoint_id, k.reason]),
  );
  const out: string[] = [];
  for (const id of [...ids].sort()) {
    const ep = endpoints.get(id);
    if (!ep) out.push(`${id} is not in the ${snapshot} inventory`);
    else if (PROTECTED_ENTRY_CLASSES.includes(ep.entry_class))
      out.push(
        `${id} is a ${ep.entry_class} entry point; live integrations are never retire candidates`,
      );
    else if (requests.get(id))
      out.push(`${id} had ${requests.get(id)} requests in inputs/traffic.json`);
    else if (kept.has(id))
      out.push(`${id} is never retired here: ${kept.get(id)}`);
  }
  return out;
}

/** Every problem with roadmap/proposals.json, judged against the signals, Jira, the scenarios and the inventory. */
export function checkProposals(paths: Paths): string[] {
  const problems: string[] = [];
  const signals = loadSignals(paths);
  const proposals = loadProposals(paths);
  const issues = loadIssues(paths);
  const scenarioText = scenarioTexts(paths, signals);
  const byId = new Map(signals.signals.map((s) => [s.id, s]));
  const capabilities = new Set(signals.capabilities.map((c) => c.key));

  if (proposals.snapshot !== signals.snapshot)
    problems.push(
      `proposals are for ${proposals.snapshot}, but the signals are for ${signals.snapshot}; propose again from roadmap/signals.json`,
    );
  const keys = new Set<string>();
  const cited = new Set<string>();
  for (const item of proposals.items) {
    const at = `${item.type} "${item.key}"`;
    if (keys.has(item.key)) problems.push(`${at}: key used twice`);
    keys.add(item.key);
    const own: GapSignal[] = [];
    for (const id of item.evidence.signals) {
      const s = byId.get(id);
      if (!s) problems.push(`${at}: no signal "${id}" in roadmap/signals.json`);
      else {
        own.push(s);
        cited.add(id);
      }
    }
    // Evidence must come from the item's own signals: nothing invented.
    for (const field of [
      'tickets',
      'clients',
      'scenarios',
      'endpoints',
    ] as const) {
      const held = new Set(own.flatMap((s) => s[field]));
      for (const x of item.evidence[field])
        if (!held.has(x))
          problems.push(
            `${at}: cites ${field.slice(0, -1)} ${x}, which none of its signals holds`,
          );
    }
    if (item.capability) {
      if (!capabilities.has(item.capability))
        problems.push(
          `${at}: no capability "${item.capability}" in the signals`,
        );
      else {
        const near = new Set([
          ...own.map((s) => s.capability),
          ...item.evidence.scenarios.map(
            (id) => signals.scenarios[id]?.capability,
          ),
          ...item.evidence.endpoints.map(
            (id) => signals.endpoints[id]?.capability,
          ),
        ]);
        if (!near.has(item.capability))
          problems.push(
            `${at}: capability ${item.capability} is not the capability of any signal, scenario or endpoint it cites`,
          );
      }
    }
    for (const q of item.evidence.quotes) {
      let text: string | null = null;
      if (item.evidence.tickets.includes(q.source)) {
        const issue = issues.get(q.source);
        text = issue ? ticketText(issue) : null;
        if (!issue)
          problems.push(`${at}: ticket ${q.source} is not in jira/issues.json`);
      } else if (item.evidence.scenarios.includes(q.source)) {
        text = scenarioText(q.source);
        if (text == null)
          problems.push(
            `${at}: scenario ${q.source} has no scenario file entry in ${signals.snapshot}`,
          );
      } else {
        problems.push(
          `${at}: a quote's source ${q.source} is not a ticket or scenario the item cites`,
        );
        continue;
      }
      if (text != null && !quoteIn(q.quote, text))
        problems.push(`${at}: "${q.quote}" is not in ${q.source}`);
    }
    // Type rules.
    const allowed = SUPPORTS[item.type];
    if (!own.some((s) => allowed.includes(s.kind)))
      problems.push(
        `${at}: a ${item.type} item needs a signal of kind ${allowed.join(' or ')}`,
      );
    if (item.type === 'retire') {
      for (const s of own) {
        if (!allowed.includes(s.kind))
          problems.push(
            `${at}: a retire item rests only on orphan or single-client signals, not ${s.id}`,
          );
        if (s.kind === 'single_client' && s.also_reported_by?.length)
          problems.push(
            `${at}: ${s.id} cannot support retiring: tickets from ${s.also_reported_by.join(', ')} also land on it, so it is in use`,
          );
      }
      if (!item.evidence.endpoints.length && !item.capability)
        problems.push(
          `${at}: a retire item names the endpoints or the capability it retires`,
        );
      for (const b of retireBlockers(paths, signals.snapshot, item, signals))
        problems.push(`${at}: ${b}`);
    }
    if (item.type === 'merge' && item.evidence.scenarios.length < 2)
      problems.push(`${at}: a merge item names at least two scenarios`);
  }
  // Coverage: every signal is either used or set aside with a reason.
  const setAside = new Set<string>();
  for (const n of proposals.not_proposed) {
    if (!byId.has(n.signal))
      problems.push(`not_proposed names unknown signal "${n.signal}"`);
    if (cited.has(n.signal))
      problems.push(
        `${n.signal} is cited by an item and also listed as not proposed`,
      );
    setAside.add(n.signal);
  }
  for (const s of signals.signals)
    if (!cited.has(s.id) && !setAside.has(s.id))
      problems.push(
        `${s.id} is neither cited by an item nor listed in not_proposed with a reason`,
      );
  return problems;
}

/**
 * The evidence a decision is made on: what is proposed, on which facts (the
 * cited ids and the full content of the cited signals), not its wording.
 */
export function evidenceHash(
  p: RoadmapProposal,
  signals: GapSignals | null,
): string {
  const sorted = (xs: string[]) => [...xs].sort();
  const e = p.evidence;
  const byId = new Map((signals?.signals ?? []).map((s) => [s.id, s]));
  return `sha256:${createHash('sha256')
    .update(
      JSON.stringify({
        snapshot: signals?.snapshot ?? null,
        type: p.type,
        capability: p.capability,
        size: p.size,
        signals: sorted(e.signals).map((id) => ({
          id,
          at: byId.get(id) ?? null,
        })),
        tickets: sorted(e.tickets),
        clients: sorted(e.clients),
        scenarios: sorted(e.scenarios),
        endpoints: sorted(e.endpoints),
      }),
    )
    .digest('hex')}`;
}

const PENDING: RoadmapDecision = {
  verdict: 'pending',
  by: null,
  date: null,
  note: null,
  evidence_hash: null,
  previous: null,
};

const PROPOSAL_FIELDS = [
  'key',
  'type',
  'title',
  'capability',
  'evidence',
  'rationale',
  'size',
  'size_reason',
] as const;

const proposalOf = (item: RoadmapProposal) =>
  JSON.stringify(Object.fromEntries(PROPOSAL_FIELDS.map((f) => [f, item[f]])));

/**
 * roadmap/roadmap.json from the checked proposals: an item keeps its id while
 * its key and type stay; new items get the next id and wait for a person;
 * items no longer proposed are kept as withdrawn. A decision made on other
 * evidence goes back to pending, with the old one kept under `previous`.
 */
export function applyRoadmap(paths: Paths): {
  roadmap: Roadmap;
  added: string[];
  reset: string[];
  withdrawn: string[];
} {
  const problems = checkProposals(paths);
  if (problems.length)
    throw new UserError(
      `roadmap/proposals.json fails check-roadmap:\n  ${problems.join('\n  ')}`,
    );
  const signals = loadSignals(paths);
  const proposals = loadProposals(paths);
  const before = loadRoadmap(paths)?.items ?? [];
  const dupes = duplicates(before);
  if (dupes.length)
    throw new UserError(
      `roadmap/roadmap.json: ${dupes.join('; ')}; restore it from the main branch`,
    );
  const footprint = new Map(
    signals.capabilities.map((c) => [c.key, c.footprint]),
  );
  let next = Math.max(0, ...before.map((i) => Number(i.id.slice(3)))) + 1;
  const added: string[] = [];
  const reset: string[] = [];
  const seen = new Set<string>();
  const items: RoadmapItem[] = [];
  for (const p of proposals.items) {
    const old = before.find((i) => i.key === p.key && i.type === p.type);
    const hash = evidenceHash(p, signals);
    let decision: RoadmapDecision;
    if (!old) decision = { ...PENDING };
    else if (old.decision.verdict === 'pending') decision = old.decision;
    else if (old.decision.evidence_hash === hash) decision = old.decision;
    else {
      decision = {
        ...PENDING,
        previous: {
          verdict: old.decision.verdict,
          by: old.decision.by,
          date: old.decision.date,
          note: old.decision.note,
        },
      };
      reset.push(old.id);
    }
    const id = old?.id ?? `RM-${String(next++).padStart(4, '0')}`;
    if (!old) added.push(id);
    seen.add(id);
    items.push({
      ...p,
      id,
      status: 'proposed',
      first_seen: old?.first_seen ?? signals.snapshot,
      footprint: (p.capability && footprint.get(p.capability)) || null,
      evidence_hash: hash,
      model: proposals.model,
      decision,
    });
  }
  const withdrawn: string[] = [];
  for (const old of before)
    if (!seen.has(old.id)) {
      if (old.status === 'proposed') withdrawn.push(old.id);
      items.push({ ...old, status: 'withdrawn' });
    }
  items.sort((a, b) => (a.id < b.id ? -1 : 1));
  const roadmap: Roadmap = { snapshot: signals.snapshot, items };
  const invalid = validate('roadmap', roadmap);
  if (invalid.length)
    throw new Error(
      `roadmap.json would not match its schema: ${invalid.join('; ')}`,
    );
  writeJson(paths.roadmap, roadmap);
  return { roadmap, added, reset, withdrawn };
}

/** Ids used twice, and key and type proposed twice. */
function duplicates(items: RoadmapItem[]): string[] {
  const out: string[] = [];
  const ids = new Set<string>();
  const keys = new Set<string>();
  for (const i of items) {
    if (ids.has(i.id)) out.push(`${i.id} appears twice`);
    ids.add(i.id);
    const k = `${i.type} "${i.key}"`;
    if (i.status === 'proposed' && keys.has(k))
      out.push(`${k} is proposed twice`);
    keys.add(k);
  }
  return out;
}

/** Problems with roadmap/roadmap.json itself: duplicates, hand edits, hashes that do not match the evidence. */
export function roadmapDrift(paths: Paths): string[] {
  const roadmap = loadRoadmap(paths);
  const hasProposals = exists(paths.roadmapProposals);
  if (!roadmap)
    return hasProposals
      ? [
          'roadmap/proposals.json has no roadmap/roadmap.json; run kit-tools roadmap',
        ]
      : [];
  const problems = duplicates(roadmap.items);
  const current = roadmap.items.filter((i) => i.status === 'proposed');
  const signals = loadOptional<GapSignals>(paths.gapSignals, 'gap-signals');
  if (current.length && !hasProposals)
    problems.push(
      'roadmap/roadmap.json has proposed items but roadmap/proposals.json is missing',
    );
  if (current.length && !signals)
    problems.push(
      'roadmap/roadmap.json has proposed items but roadmap/signals.json is missing',
    );
  if (hasProposals) {
    const proposals = loadProposals(paths);
    for (const p of proposals.items) {
      const item = current.find((i) => i.key === p.key && i.type === p.type);
      if (!item)
        problems.push(
          `${p.type} "${p.key}" is proposed but not in roadmap.json; run kit-tools roadmap`,
        );
      else if (proposalOf(item) !== proposalOf(p))
        problems.push(
          `${item.id} differs from its proposal; never edit roadmap.json by hand, run kit-tools roadmap`,
        );
    }
    for (const i of current)
      if (!proposals.items.some((p) => p.key === i.key && p.type === i.type))
        problems.push(
          `${i.id} is marked proposed but no proposal has its key; run kit-tools roadmap`,
        );
  }
  for (const i of current)
    if (signals && i.evidence_hash !== evidenceHash(i, signals))
      problems.push(
        `${i.id}: evidence_hash does not match its evidence; run kit-tools roadmap`,
      );
  return problems;
}

/**
 * A decision that counts: made by a person on the item's current evidence.
 * The hash is recomputed from the item and the signals, never trusted.
 */
export function decided(i: RoadmapItem, signals: GapSignals | null): boolean {
  if (i.decision.verdict === 'pending' || !signals) return false;
  const hash = evidenceHash(i, signals);
  return i.evidence_hash === hash && i.decision.evidence_hash === hash;
}

/**
 * The items anything downstream may act on: proposed, and accepted by a
 * person on their current evidence. A retire item is left out while the
 * repo shows what it would remove is in use. Retire and merge candidates
 * reach nothing downstream any other way.
 */
export function approvedRoadmap(paths: Paths): RoadmapItem[] {
  const roadmap = loadRoadmap(paths);
  const signals = loadOptional<GapSignals>(paths.gapSignals, 'gap-signals');
  if (!roadmap || duplicates(roadmap.items).length) return [];
  return roadmap.items.filter(
    (i) =>
      i.status === 'proposed' &&
      decided(i, signals) &&
      i.decision.verdict === 'accept' &&
      (i.type !== 'retire' ||
        !retireBlockers(paths, roadmap.snapshot, i, signals).length),
  );
}

export interface RoadmapState {
  signals: GapSignals | null;
  roadmap: Roadmap | null;
  /** Retire and merge items no person has decided on their current evidence. */
  gated: RoadmapItem[];
  /** Build and generalise items still undecided. */
  open: RoadmapItem[];
}

export function roadmapState(paths: Paths): RoadmapState {
  const signals = loadOptional<GapSignals>(paths.gapSignals, 'gap-signals');
  const roadmap = loadRoadmap(paths);
  const undecided = (roadmap?.items ?? []).filter(
    (i) => i.status === 'proposed' && !decided(i, signals),
  );
  return {
    signals,
    roadmap,
    gated: undecided.filter((i) => GATED_TYPES.includes(i.type)),
    open: undecided.filter((i) => !GATED_TYPES.includes(i.type)),
  };
}

// ---------------------------------------------------------------------------
// Pull request rule
// ---------------------------------------------------------------------------

const decisionOf = (i: RoadmapItem) =>
  JSON.stringify({
    verdict: i.decision.verdict,
    by: i.decision.by,
    date: i.decision.date,
    note: i.decision.note,
    evidence_hash: i.decision.evidence_hash,
  });
const contentOf = (i: RoadmapItem) => JSON.stringify({ ...i, decision: null });

function readRoadmapAt(
  text: string | null,
  where: string,
  problems: string[],
): RoadmapItem[] | null {
  if (text == null) return [];
  try {
    const data = JSON.parse(text) as Roadmap;
    const invalid = validate('roadmap', data);
    if (invalid.length) {
      problems.push(
        `roadmap/roadmap.json (${where}) does not match its schema: ${invalid.join('; ')}`,
      );
      return null;
    }
    return data.items;
  } catch (err) {
    problems.push(
      `roadmap/roadmap.json (${where}) is not valid JSON: ${(err as Error).message}`,
    );
    return null;
  }
}

export interface DeciderRules {
  /** The pull request's author (a login); every decision it sets must be signed by them. */
  author?: string;
  /** Logins allowed to set decisions; anyone when empty. */
  deciders?: string[];
}

/**
 * Decisions belong to people: a pull request that sets a decision changes
 * nothing else under roadmap/, every decision it sets names the evidence it
 * was made on, and (in CI) is signed by the pull request's author, who must
 * be one of the deciders when they are configured. A pull request that changes
 * the roadmap cannot set one. Items are never removed, renumbered or retyped,
 * and ids are never used twice. A decision goes back to pending only when the
 * tool reset it because the evidence changed.
 */
export function checkRoadmapPr(
  root: string,
  base: string,
  changed: string[],
  rules: DeciderRules = {},
): string[] {
  const file = 'roadmap/roadmap.json';
  if (!changed.includes(file)) return [];
  const problems: string[] = [];
  const before = readRoadmapAt(showFile(root, base, file), base, problems);
  const now = readRoadmapAt(
    exists(`${root}/${file}`) ? readFileSync(`${root}/${file}`, 'utf8') : null,
    'this pull request',
    problems,
  );
  if (!before || !now) return problems;
  for (const d of duplicates(now)) problems.push(`${file}: ${d}`);
  const signed: RoadmapItem[] = [];
  let contentChanged = changed.some(
    (f) => f === 'roadmap/proposals.json' || f === 'roadmap/signals.json',
  );
  for (const old of before) {
    const matches = now.filter((i) => i.id === old.id);
    const cur = matches[0];
    if (
      !cur ||
      matches.length > 1 ||
      cur.key !== old.key ||
      cur.type !== old.type
    ) {
      problems.push(
        `${file}: ${old.id} was removed, renumbered, retyped or copied; items are permanent`,
      );
      continue;
    }
    if (contentOf(cur) !== contentOf(old)) contentChanged = true;
    if (decisionOf(cur) === decisionOf(old)) continue;
    if (cur.decision.verdict !== 'pending') signed.push(cur);
    else if (old.decision.verdict !== 'pending') {
      const kept = cur.decision.previous;
      const same =
        kept &&
        kept.verdict === old.decision.verdict &&
        kept.by === old.decision.by &&
        kept.date === old.decision.date &&
        kept.note === old.decision.note;
      if (!same || cur.evidence_hash === old.evidence_hash)
        problems.push(
          `${file}: the decision on ${cur.id} was withdrawn; only kit-tools roadmap resets a decision, when the evidence changes`,
        );
    }
  }
  for (const cur of now)
    if (!before.some((o) => o.id === cur.id)) {
      contentChanged = true;
      if (cur.decision.verdict !== 'pending')
        problems.push(
          `${file}: new item ${cur.id} must start pending; a person decides it in a later pull request`,
        );
    }
  if (!signed.length) return problems;
  if (contentChanged)
    problems.push(
      `${file}: decisions on ${signed.map((i) => i.id).join(', ')} are set in a pull request that also changes the roadmap; a person sets decisions in a pull request that changes nothing else under roadmap/`,
    );
  for (const i of signed)
    if (i.decision.evidence_hash !== i.evidence_hash)
      problems.push(
        `${file}: the decision on ${i.id} names evidence ${i.decision.evidence_hash ?? 'none'}, not the item's ${i.evidence_hash}; copy the item's evidence_hash after reading its evidence`,
      );
  if (rules.author) {
    for (const i of signed)
      if (i.decision.by !== rules.author)
        problems.push(
          `${file}: the decision on ${i.id} is signed "${i.decision.by}" but the pull request is by ${rules.author}; decide in your own pull request, signed with your login`,
        );
    if (rules.deciders?.length && !rules.deciders.includes(rules.author))
      problems.push(
        `${file}: ${rules.author} is not one of the roadmap deciders (ROADMAP_DECIDERS); only they set decisions`,
      );
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

const cell = (s: string) => s.replaceAll('|', '\\|').replaceAll('\n', ' ');

/** The roadmap as Markdown, for the pull request description. */
export function roadmapMarkdown(paths: Paths): string {
  const roadmap = loadRoadmap(paths);
  if (!roadmap)
    throw new UserError(
      'roadmap/roadmap.json not found; run kit-tools roadmap',
    );
  const signals = loadOptional<GapSignals>(paths.gapSignals, 'gap-signals');
  const proposals = loadOptional<RoadmapProposals>(
    paths.roadmapProposals,
    'roadmap-proposals',
  );
  const current = roadmap.items.filter((i) => i.status === 'proposed');
  const verdict = (i: RoadmapItem) =>
    decided(i, signals)
      ? `${i.decision.verdict} (${i.decision.by}, ${i.decision.date})`
      : i.decision.previous
        ? `pending (was ${i.decision.previous.verdict}; evidence changed)`
        : 'pending';
  const lines = [
    `# Roadmap for ${roadmap.snapshot}`,
    '',
    `${current.length} items proposed from ${signals?.signals.length ?? '?'} gap signals${proposals ? `, by ${proposals.model}` : ''}. ` +
      'Every item waits for a person; retire and merge items reach nothing downstream until a person accepts them.',
    '',
    '| Id | Type | Item | Capability | Clients | Size | Decision |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...current.map(
      (i) =>
        `| ${i.id} | ${i.type} | ${cell(i.title)} | ${i.capability ?? 'new'} | ${i.evidence.clients.join(', ') || '-'} | ${i.size} | ${verdict(i)} |`,
    ),
    '',
  ];
  for (const i of current) {
    lines.push(`## ${i.id}: ${i.title}`, '', i.rationale, '');
    lines.push(`- Type: ${i.type}; size ${i.size}: ${i.size_reason}`);
    lines.push(`- Evidence hash: \`${i.evidence_hash}\``);
    if (i.footprint)
      lines.push(
        `- Footprint of ${i.capability}: ${Object.entries(i.footprint)
          .map(([k, v]) => `${v} ${k.replace('_', ' ')}`)
          .join(', ')}`,
      );
    lines.push(`- Signals: ${i.evidence.signals.join(', ')}`);
    for (const [label, xs] of [
      ['Tickets', i.evidence.tickets],
      ['Scenarios', i.evidence.scenarios],
      ['Endpoints', i.evidence.endpoints],
    ] as const)
      if (xs.length) lines.push(`- ${label}: ${xs.join(', ')}`);
    for (const q of i.evidence.quotes)
      lines.push(`- ${q.source}: "${q.quote}"`);
    lines.push('');
  }
  const withdrawn = roadmap.items.filter((i) => i.status === 'withdrawn');
  if (withdrawn.length) {
    lines.push('## Withdrawn', '');
    for (const i of withdrawn) lines.push(`- ${i.id} (${i.type}): ${i.title}`);
    lines.push('');
  }
  if (proposals?.not_proposed.length) {
    lines.push('## Signals not proposed', '');
    for (const n of proposals.not_proposed)
      lines.push(`- ${n.signal}: ${n.why}`);
    lines.push('');
  }
  if (signals?.kept.length) {
    lines.push('## Kept off the retire list', '');
    for (const k of signals.kept) lines.push(`- ${k.endpoint_id}: ${k.reason}`);
    lines.push('');
  }
  if (signals?.unmatched_traffic.length) {
    lines.push('## Traffic that fits no endpoint', '');
    for (const t of signals.unmatched_traffic)
      lines.push(
        `- ${t.endpoint_id ?? `${t.verb} ${t.route}`}: ${t.requests} requests`,
      );
    lines.push('');
  }
  if (signals?.notes.length) {
    lines.push('## Notes', '');
    for (const n of signals.notes) lines.push(`- ${n}`);
    lines.push('');
  }
  lines.push(
    '## Deciding',
    '',
    "Open your own pull request that changes nothing else under `roadmap/`. For each item in `roadmap/roadmap.json`, read its evidence above, then set `decision.verdict` to `accept`, `reject` or `defer`, `by` to your login, `date`, and copy the item's `evidence_hash` into `decision.evidence_hash`. " +
      "A decision counts only for the evidence it names: if a later run changes an item's evidence, the decision no longer counts and goes back to pending.",
    '',
  );
  return lines.join('\n');
}
