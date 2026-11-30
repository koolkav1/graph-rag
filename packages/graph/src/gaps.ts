// Phase 5 gap signals: deterministic queries over the graph, written once
// above GraphStore (D25), so they run the same on every adapter. A graph of
// what exists cannot list what is missing by itself; these signals are what
// the plan reads against it. A model never runs here: the gap-analyst role
// reads the result and proposes roadmap items, which kit-tools checks.
//
//   repeated_ask   unmet asks placed in one capability from two or more clients
//   declined       asks resolved without being done, that no scenario matches
//   parked         asks still open, that no scenario matches
//   asymmetry      a resource that can be created but not read back or edited
//   single_client  a capability only one client asked for
//   orphan         a UI endpoint no screen calls and no traffic reaches
//   duplicate      near-identical scenarios in different capabilities

import {
  type AskState,
  exists,
  type Footprint,
  type GapSignal,
  type GapSignals,
  graphLoadedPath,
  type GraphLoaded,
  loadChecked,
  loadOptional,
  type Paths,
  SIGNAL_KINDS,
  type Traffic,
  type TriageContext,
  type TriageEvalPlan,
  type TriageEvalReport,
  type TriageJudgement,
  type TriageLabels,
  UserError,
  validate,
  writeJson,
} from '@graph-rag-kit/tools/lib';
import { AS_DESIGNED, DONE, evalPaths, FEATURE } from './eval.js';
import type { GraphNode, NodeRef } from './model.js';
import type { GraphStore } from './store.js';
import { classify } from './triage.js';

export interface GapOptions {
  snapshot?: string;
  /** A ticket is placed in a capability when its nearest scenario scores this or more. */
  matchScore?: number;
  /** Two scenarios in different capabilities this close are duplicate candidates. */
  duplicateScore?: number;
}

export const DEFAULT_MATCH_SCORE = 0.75;
export const DEFAULT_DUPLICATE_SCORE = 0.92;

/** Entry points that are plumbing, not resources a person works with: no asymmetry. */
const PLUMBING = ['webhook', 'job', 'message', 'health'];
const HTTP = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

const round = (n: number) => Math.round(n * 10_000) / 10_000;
const str = (v: unknown) => (v == null ? null : String(v));
const strs = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
const sorted = (xs: Iterable<string>) => [...new Set(xs)].sort();
const byKey = (a: string, b: string) =>
  a.localeCompare(b, 'en', { numeric: true });
/** Screen paths compare without leading or trailing slashes, as the loader joins them. */
const screen = (p: unknown) => String(p).replace(/^\/+|\/+$/g, '');

/** Route segments with parameters ("{id}", ":id") made anonymous, so logs and inventories compare. */
export function normaliseRoute(route: string): string[] {
  return route
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter(Boolean)
    .map((s) => (/^\{.*\}$|^:/.test(s) ? '{}' : s));
}

/** What an HTTP endpoint does to which resource; null for actions and non-HTTP entry points. */
export function operationOf(
  verb: string,
  route: string,
  hasBody: boolean,
): {
  resource: string;
  op: 'list' | 'read' | 'create' | 'update' | 'delete';
} | null {
  const v = verb.toUpperCase();
  if (!HTTP.has(v)) return null;
  const segs = normaliseRoute(route);
  const item = segs.at(-1) === '{}';
  const resource = (item ? segs.slice(0, -1) : segs).join('/');
  if (!resource) return null;
  if (v === 'GET') return { resource, op: item ? 'read' : 'list' };
  // A POST without a body is an action on its parent ("lock"), not a create.
  if (v === 'POST') return !item && hasBody ? { resource, op: 'create' } : null;
  if (v === 'PUT' || v === 'PATCH') return { resource, op: 'update' };
  return item ? { resource, op: 'delete' } : null;
}

interface Labels {
  hand: Map<string, string>;
  outcome: Map<string, string>;
}

/** Whether a ticket asks for something, and what became of it; null when it does not ask. */
export function askState(
  t: { type: string | null; resolution: string | null },
  hand?: string,
  outcome?: string,
): AskState | null {
  const resolution = t.resolution ?? '';
  const judged = hand ?? outcome;
  const wad =
    (!!resolution && AS_DESIGNED.test(resolution)) ||
    judged === 'works_as_designed';
  const asks =
    FEATURE.test(t.type ?? '') || wad || judged === 'feature_request';
  if (!asks) return null;
  if (wad) return 'works_as_designed';
  if (!resolution) return 'parked';
  return DONE.test(resolution) ? 'done' : 'declined';
}

function loadTraffic(paths: Paths): Traffic | null {
  const t = loadOptional<Traffic>(paths.traffic, 'traffic');
  for (const [i, e] of (t?.endpoints ?? []).entries())
    if (!e.endpoint_id && !(e.verb && e.route != null))
      throw new UserError(
        `inputs/traffic.json endpoints[${i}] names neither endpoint_id nor verb and route`,
      );
  return t;
}

/** Hand labels and the triage outcomes of the Phase 4 evaluation. */
function loadLabels(paths: Paths): Labels {
  const e = evalPaths(paths);
  const hand = new Map(
    (loadOptional<TriageLabels>(e.labels, 'triage-labels')?.labels ?? []).map(
      (l) => [l.ticket, l.label as string],
    ),
  );
  const outcome = new Map(
    (
      loadOptional<TriageEvalReport>(e.report, 'triage-eval-report')?.results ??
      []
    ).map((r) => [r.ticket, r.outcome as string]),
  );
  return { hand, outcome };
}

/** The scenarios the Phase 4 triage of each evaluated ticket rests on. */
function triageScenarios(paths: Paths): Map<string, string[]> {
  const e = evalPaths(paths);
  const out = new Map<string, string[]>();
  const plan = loadOptional<TriageEvalPlan>(e.plan, 'triage-eval-plan');
  for (const c of plan?.cases ?? []) {
    if (!exists(e.context(c.ticket)) || !exists(e.judgement(c.ticket)))
      continue;
    const result = classify(
      loadChecked<TriageContext>(e.context(c.ticket), 'triage-context'),
      loadChecked<TriageJudgement>(e.judgement(c.ticket), 'triage-judgement'),
    );
    if (result.scenarios.length)
      out.set(
        c.ticket,
        result.scenarios.map((s) => s.scenario_id),
      );
  }
  return out;
}

async function loadedSnapshots(store: GraphStore): Promise<string[]> {
  const units = await store.unitHashes();
  return (await store.find('Snapshot'))
    .filter((n) => units[n.key] && units[n.key] !== 'removed')
    .sort((a, b) => Number(a.props.ord) - Number(b.props.ord))
    .map((n) => n.key);
}

export async function computeGaps(
  store: GraphStore,
  paths: Paths,
  o: GapOptions = {},
): Promise<GapSignals> {
  const matchScore = o.matchScore ?? DEFAULT_MATCH_SCORE;
  const duplicateScore = o.duplicateScore ?? DEFAULT_DUPLICATE_SCORE;
  const loaded = loadOptional<GraphLoaded>(
    graphLoadedPath(paths),
    'graph-loaded',
  );
  if (!loaded)
    throw new UserError('graph/loaded.json not found; run kit-graph load');
  const snapshots = await loadedSnapshots(store);
  if (!snapshots.length)
    throw new UserError('the graph has no snapshots; run kit-graph load');
  const s = o.snapshot ?? snapshots.at(-1)!;
  if (!snapshots.includes(s))
    throw new UserError(
      `snapshot "${s}" is not loaded; loaded: ${snapshots.join(', ')}`,
    );
  const snap: NodeRef = { label: 'Snapshot', key: s };
  const at = { snapshot: s };
  const nb = (
    from: NodeRef,
    type: Parameters<GraphStore['neighbours']>[1],
    dir: 'in' | 'out',
    where?: Record<string, string>,
  ) => store.neighbours(from, type, dir, where);

  // --- What the snapshot holds -------------------------------------------
  const inSnap = await nb(snap, 'IN', 'in', at);
  const capNodes = inSnap.filter((n) => n.node.label === 'Capability');
  const endpointsAt = new Map(
    inSnap
      .filter((n) => n.node.label === 'Endpoint')
      .map((n) => [n.node.key, { node: n.node, at: n.edge }]),
  );

  const endpoints: GapSignals['endpoints'] = {};
  const scenarios: GapSignals['scenarios'] = {};
  const versionOf = new Map<string, GraphNode>();
  const capOfScenario = new Map<string, string>();
  const scenariosOfEndpoint = new Map<string, string[]>();
  const screensOfEndpoint = new Map<string, Set<string>>();
  const componentsOfEndpoint = new Map<string, Set<string>>();

  for (const [id, { at: e }] of endpointsAt) {
    const callers = await nb({ label: 'Endpoint', key: id }, 'CALLS', 'in', at);
    const components = callers.filter((c) => c.node.label === 'Component');
    const screens = new Set<string>();
    for (const c of components)
      for (const r of await nb(c.node, 'RENDERS', 'in', at))
        screens.add(screen(r.node.props.path));
    componentsOfEndpoint.set(id, new Set(components.map((c) => c.node.key)));
    screensOfEndpoint.set(id, screens);
    endpoints[id] = {
      call: `${e.verb} ${e.route}`,
      entry_class: String(e.entry_class ?? 'unknown'),
      capability: str(e.capability),
      frontend: components.length
        ? 'component'
        : callers.some((c) => c.node.label === 'Symbol')
          ? 'service'
          : 'none',
      screens: [],
      requests: null,
    };
  }

  const capabilities: GapSignals['capabilities'] = [];
  for (const { node: cap } of capNodes.sort((a, b) =>
    byKey(a.node.key, b.node.key),
  )) {
    const members = await nb(cap, 'BELONGS_TO', 'in', at);
    const eps = sorted(
      members.filter((m) => m.node.label === 'Endpoint').map((m) => m.node.key),
    );
    const scens = sorted(
      members.filter((m) => m.node.label === 'Scenario').map((m) => m.node.key),
    );
    const symbols = new Set<string>();
    const db = new Set<string>();
    const components = new Set<string>();
    const screens = new Set<string>();
    const files = new Set<string>();
    const roles = new Set<string>();
    for (const id of eps) {
      const e = endpointsAt.get(id);
      if (!e) continue;
      const ref = { label: 'Endpoint' as const, key: id };
      for (const t of ['IMPLEMENTED_BY', 'CALLS'] as const)
        for (const x of await nb(ref, t, 'out', at))
          if (x.node.label === 'Symbol') symbols.add(x.node.key);
      for (const x of await nb(ref, 'USES', 'out', at)) db.add(x.node.key);
      for (const c of componentsOfEndpoint.get(id) ?? []) components.add(c);
      for (const r of screensOfEndpoint.get(id) ?? []) screens.add(r);
      if (e.at.file) files.add(`${e.node.props.repo}:${e.at.file}`);
      for (const r of strs(e.at.auth)) roles.add(r);
    }
    for (const id of scens) {
      const v = (await nb({ label: 'Scenario', key: id }, 'HAS', 'out', at))[0]
        ?.node;
      if (!v) continue;
      versionOf.set(id, v);
      capOfScenario.set(id, cap.key);
      const endpoint = str(v.props.endpoint_id);
      scenarios[id] = {
        title: String(v.props.title),
        capability: cap.key,
        endpoint_id: endpoint,
        status: str(v.props.status),
        steps: strs(v.props.steps),
      };
      if (endpoint)
        scenariosOfEndpoint.set(endpoint, [
          ...(scenariosOfEndpoint.get(endpoint) ?? []),
          id,
        ]);
      const shown = [
        ...(await nb(v, 'ON_SCREEN', 'out', at)).map((r) => r.node.props.path),
        ...strs(v.props.ui_routes),
      ].map(screen);
      for (const p of shown) {
        screens.add(p);
        if (endpoint) screensOfEndpoint.get(endpoint)?.add(p);
      }
      for (const ev of await nb(v, 'CITES', 'out', at))
        files.add(`${ev.node.props.repo}:${ev.node.props.file}`);
    }
    const footprint: Footprint = {
      endpoints: eps.length,
      symbols: symbols.size,
      db_objects: db.size,
      components: components.size,
      screens: screens.size,
      files: files.size,
      scenarios: scens.length,
    };
    capabilities.push({
      key: cap.key,
      name: str(cap.props.name),
      area: str(cap.props.area),
      endpoints: eps,
      scenarios: scens,
      roles: sorted(roles),
      requesters: [],
      clients: [],
      footprint,
    });
  }
  for (const [id, set] of screensOfEndpoint)
    if (endpoints[id]) endpoints[id].screens = sorted(set);

  // --- Tickets and where they land ---------------------------------------
  const capsOfTicket = new Map<
    string,
    { caps: Set<string>; via: 'code' | 'triage' | 'nearest' }
  >();
  const link = (
    ticket: string,
    cap: string | null | undefined,
    via: 'code' | 'triage' | 'nearest',
  ) => {
    if (!cap) return;
    // Code links are made first, then triage, then nearest: the firmest wins.
    const cur = capsOfTicket.get(ticket);
    if (!cur) capsOfTicket.set(ticket, { caps: new Set([cap]), via });
    else if (cur.via === via) cur.caps.add(cap);
  };
  // Code: the changelog says which tickets touched an endpoint or added,
  // changed or stated a scenario.
  for (const id of endpointsAt.keys())
    for (const t of await nb({ label: 'Endpoint', key: id }, 'TOUCHED', 'in'))
      if (t.node.label === 'Ticket')
        link(t.node.key, endpoints[id].capability, 'code');
  for (const [id, v] of versionOf) {
    for (const type of ['ADDS', 'CHANGES'] as const)
      for (const t of await nb({ label: 'Scenario', key: id }, type, 'in'))
        if (t.node.label === 'Ticket')
          link(t.node.key, capOfScenario.get(id), 'code');
    for (const t of await nb(v, 'INTENDED_BY', 'out'))
      link(t.node.key, capOfScenario.get(id), 'code');
  }
  // Triage: the scenarios the Phase 4 evaluation of a ticket rests on.
  for (const [ticket, ids] of triageScenarios(paths))
    if (!capsOfTicket.has(ticket))
      for (const id of ids) link(ticket, capOfScenario.get(id), 'triage');

  const labels = loadLabels(paths);
  const ticketNodes = await store.find('Ticket');
  const tickets: GapSignals['tickets'] = {};
  const clientOf = new Map<string, string | null>();
  const nearestOf = new Map<string, NonNullable<GapSignal['nearest']>>();
  for (const t of ticketNodes) {
    const client = (await nb(t, 'REQUESTED_BY', 'out'))[0]?.node.key ?? null;
    clientOf.set(t.key, client);
    const ask = askState(
      { type: str(t.props.type), resolution: str(t.props.resolution) },
      labels.hand.get(t.key),
      labels.outcome.get(t.key),
    );
    // Nearest: unmet asks with no firmer link, by the ticket's own vector.
    if (ask && ask !== 'done' && !capsOfTicket.has(t.key)) {
      const vector = await store.embedding('Ticket', t.key);
      if (vector) {
        const hits = (await store.vectorSearch('ScenarioVersion', vector, 20))
          .filter((h) => h.node.units.includes(s))
          .map((h) => ({
            scenario: String(h.node.props.scenario_id),
            capability:
              capOfScenario.get(String(h.node.props.scenario_id)) ?? null,
            score: round(h.score),
          }))
          .filter(
            (h, i, all) =>
              all.findIndex((x) => x.scenario === h.scenario) === i,
          )
          .slice(0, 3);
        nearestOf.set(t.key, hits);
        if (hits[0] && hits[0].score >= matchScore)
          link(t.key, hits[0].capability, 'nearest');
      }
    }
    const placed = capsOfTicket.get(t.key);
    if (!ask && !placed) continue;
    tickets[t.key] = {
      type: str(t.props.type),
      status: str(t.props.status),
      resolution: str(t.props.resolution),
      client,
      summary: str(t.props.summary),
      ask,
      capabilities: sorted(placed?.caps ?? []),
      via: placed?.via ?? null,
    };
  }

  // --- Signals ------------------------------------------------------------
  const signals: GapSignal[] = [];
  const clientsOf = (keys: string[]) =>
    sorted(keys.map((k) => clientOf.get(k)).filter((c): c is string => !!c));
  const ticketsIn = (cap: string) =>
    Object.entries(tickets)
      .filter(([, t]) => t.capabilities.includes(cap))
      .map(([k]) => k)
      .sort(byKey);

  for (const c of capabilities) {
    const here = ticketsIn(c.key);
    c.clients = clientsOf(here);
    // Who asked for it: asks the changelog ties to its code.
    const asked = here.filter(
      (k) => tickets[k].ask && tickets[k].via === 'code',
    );
    c.requesters = clientsOf(asked);
    const unmet = here.filter(
      (k) => tickets[k].ask && tickets[k].ask !== 'done',
    );
    const unmetClients = clientsOf(unmet);
    if (unmetClients.length >= 2)
      signals.push({
        id: `repeated_ask:${c.key}`,
        kind: 'repeated_ask',
        capability: c.key,
        why: `${unmetClients.length} clients ask for more than ${c.key} does: ${unmet.join(', ')}`,
        tickets: unmet,
        clients: unmetClients,
        scenarios: c.scenarios,
        endpoints: [],
      });
    if (c.requesters.length === 1) {
      const also = c.clients.filter((x) => x !== c.requesters[0]);
      signals.push({
        id: `single_client:${c.key}`,
        kind: 'single_client',
        capability: c.key,
        why:
          `Only ${c.requesters[0]} asked for ${c.key} (${asked.join(', ')})` +
          (also.length
            ? `; tickets from ${also.join(', ')} also land on it`
            : '; no other client has a ticket on it'),
        tickets: here,
        clients: c.clients,
        scenarios: c.scenarios,
        endpoints: c.endpoints,
        also_reported_by: also,
      });
    }
  }

  for (const [key, t] of Object.entries(tickets).sort(([a], [b]) =>
    byKey(a, b),
  )) {
    if (!t.ask || t.ask === 'done' || t.capabilities.length) continue;
    const kind = t.ask === 'parked' ? 'parked' : 'declined';
    const near = nearestOf.get(key) ?? [];
    signals.push({
      id: `${kind}:${key}`,
      kind,
      capability: null,
      why:
        `${key} (${t.type}, ${t.resolution ?? t.status ?? 'open'}) asks for something no scenario matches` +
        (near[0]
          ? `; the closest is ${near[0].scenario} at ${near[0].score}`
          : ''),
      tickets: [key],
      clients: t.client ? [t.client] : [],
      scenarios: [],
      endpoints: [],
      nearest: near,
    });
  }

  // Asymmetry: per resource, the operations its endpoints offer.
  const resources = new Map<
    string,
    { ops: Set<string>; endpoints: string[]; capability: string | null }
  >();
  for (const [id, { node, at: e }] of endpointsAt) {
    if (PLUMBING.includes(String(e.entry_class))) continue;
    const op = operationOf(String(e.verb), String(e.route), !!e.request_type);
    if (!op) continue;
    const key = `${node.props.repo}:${op.resource}`;
    const r = resources.get(key) ?? {
      ops: new Set(),
      endpoints: [],
      capability: null,
    };
    r.ops.add(op.op);
    r.endpoints.push(id);
    if (op.op === 'create') r.capability = str(e.capability);
    resources.set(key, r);
  }
  for (const [key, r] of [...resources].sort(([a], [b]) => byKey(a, b))) {
    if (!r.ops.has('create')) continue;
    const missing = ['list', 'read', 'update'].filter((x) => !r.ops.has(x));
    const unread = !r.ops.has('list') && !r.ops.has('read');
    if (!unread && r.ops.has('update')) continue;
    const eps = r.endpoints.sort(byKey);
    signals.push({
      id: `asymmetry:${key}`,
      kind: 'asymmetry',
      capability: r.capability,
      why: `${key} can be created, but has no ${missing.join(', ')}${unread ? ': nothing reads it back' : ''}`,
      tickets: [],
      clients: [],
      scenarios: eps.flatMap((e) => scenariosOfEndpoint.get(e) ?? []).sort(),
      endpoints: eps,
      resource: key,
      ops_present: sorted(r.ops),
      ops_missing: missing,
    });
  }

  // Orphans: UI endpoints no screen calls and no traffic reaches.
  const traffic = loadTraffic(paths);
  const requestsOf = (id: string): number | null => {
    if (!traffic) return null;
    const e = endpointsAt.get(id)!.at;
    const route = normaliseRoute(String(e.route)).join('/');
    return traffic.endpoints
      .filter((t) =>
        t.endpoint_id
          ? t.endpoint_id === id
          : t.verb!.toUpperCase() === String(e.verb).toUpperCase() &&
            normaliseRoute(t.route!).join('/') === route,
      )
      .reduce((n, t) => n + t.requests, 0);
  };
  const kept: GapSignals['kept'] = [];
  for (const id of [...endpointsAt.keys()].sort(byKey)) {
    const ep = endpoints[id];
    ep.requests = requestsOf(id);
    if (ep.entry_class === 'unknown') {
      kept.push({
        endpoint_id: id,
        reason:
          'entry class unknown: classify it in the extractor before it can be a retire candidate',
      });
      continue;
    }
    if (ep.entry_class !== 'ui') {
      kept.push({
        endpoint_id: id,
        reason: `entry class ${ep.entry_class}: has no screen by design`,
      });
      continue;
    }
    if (ep.frontend === 'component' || ep.screens.length) continue;
    if (ep.requests) {
      kept.push({
        endpoint_id: id,
        reason: `no screen calls it, but ${ep.requests} requests reached it from ${traffic!.from} to ${traffic!.to} (${traffic!.source})`,
      });
      continue;
    }
    const scens = (scenariosOfEndpoint.get(id) ?? []).sort();
    const linked = Object.entries(tickets)
      .filter(
        ([, t]) =>
          t.via === 'code' &&
          ep.capability &&
          t.capabilities.includes(ep.capability),
      )
      .map(([k]) => k)
      .sort(byKey);
    signals.push({
      id: `orphan:${id}`,
      kind: 'orphan',
      capability: ep.capability,
      why:
        `${id} (${ep.call}) is a UI endpoint that no screen calls` +
        (ep.frontend === 'service'
          ? ' (a frontend service wraps it, but no component uses that)'
          : '') +
        (traffic
          ? `, and no requests reached it from ${traffic.from} to ${traffic.to}`
          : '; traffic was not checked (no inputs/traffic.json)'),
      tickets: linked,
      clients: clientsOf(linked),
      scenarios: scens,
      endpoints: [id],
    });
  }

  // Duplicates: near-identical scenarios in different capabilities.
  const pairs = new Map<string, number>();
  for (const [id, v] of versionOf) {
    const vector = await store.embedding('ScenarioVersion', v.key);
    if (!vector) continue;
    for (const h of await store.vectorSearch('ScenarioVersion', vector, 10)) {
      const other = String(h.node.props.scenario_id);
      if (!h.node.units.includes(s) || other === id) continue;
      if (
        !versionOf.has(other) ||
        capOfScenario.get(other) === capOfScenario.get(id)
      )
        continue;
      if (h.score < duplicateScore) continue;
      const key = [id, other].sort().join('+');
      pairs.set(key, Math.max(pairs.get(key) ?? 0, round(h.score)));
    }
  }
  for (const [key, score] of [...pairs].sort(([a], [b]) => byKey(a, b))) {
    const [a, b] = key.split('+');
    signals.push({
      id: `duplicate:${key}`,
      kind: 'duplicate',
      capability: null,
      why: `"${scenarios[a].title}" (${scenarios[a].capability}) and "${scenarios[b].title}" (${scenarios[b].capability}) score ${score}`,
      tickets: [],
      clients: [],
      scenarios: [a, b],
      endpoints: sorted(
        [scenarios[a].endpoint_id, scenarios[b].endpoint_id].filter(
          (e): e is string => !!e,
        ),
      ),
      similarity: score,
    });
  }

  signals.sort(
    (a, b) =>
      SIGNAL_KINDS.indexOf(a.kind) - SIGNAL_KINDS.indexOf(b.kind) ||
      byKey(a.id, b.id),
  );
  const result: GapSignals = {
    snapshot: s,
    graph: loaded.units,
    settings: {
      match_score: matchScore,
      duplicate_score: duplicateScore,
      traffic: traffic
        ? { source: traffic.source, from: traffic.from, to: traffic.to }
        : null,
    },
    capabilities,
    tickets: Object.fromEntries(
      Object.entries(tickets).sort(([a], [b]) => byKey(a, b)),
    ),
    scenarios: Object.fromEntries(
      Object.entries(scenarios).sort(([a], [b]) => byKey(a, b)),
    ),
    endpoints: Object.fromEntries(
      Object.entries(endpoints).sort(([a], [b]) => byKey(a, b)),
    ),
    signals,
    kept,
  };
  const problems = validate('gap-signals', result);
  if (problems.length)
    throw new Error(
      `signals would not match their schema: ${problems.join('; ')}`,
    );
  return result;
}

/** kit-graph gaps: compute the signals and write roadmap/signals.json. */
export async function writeGaps(
  store: GraphStore,
  paths: Paths,
  o: GapOptions = {},
): Promise<GapSignals> {
  const signals = await computeGaps(store, paths, o);
  writeJson(paths.gapSignals, signals);
  return signals;
}
