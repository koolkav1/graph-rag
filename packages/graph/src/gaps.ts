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
  attributeTraffic,
  type AskState,
  exists,
  type Footprint,
  gapInputs,
  type GapSignal,
  type GapSignals,
  graphLoadedPath,
  type GraphLoaded,
  grpcMethod,
  isGrpc,
  loadChecked,
  loadOptional,
  loadTraffic,
  normaliseRoute,
  type Paths,
  SIGNAL_KINDS,
  type TriageContext,
  type TriageEvalPlan,
  type TriageJudgement,
  type TriageLabels,
  UserError,
  validate,
  writeJson,
} from '@graph-rag-kit/tools/lib';
import { AS_DESIGNED, DONE, evalPaths, FEATURE } from './eval.js';
import type { EmbeddedLabel, GraphNode, Hit, NodeRef } from './model.js';
import type { GraphStore } from './store.js';
import { classify } from './triage.js';

export { normaliseRoute };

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
/** Route words that name an action, not a resource: a POST to them creates nothing. */
const ACTIONS = new Set(
  'login logout signin signout sign-in sign-out auth authenticate token refresh search query find filter validate verify check preview calculate export import upload download send notify reset approve reject cancel submit lock unlock close open archive restore'.split(
    ' ',
  ),
);
/** Resolutions that mean the work shipped, besides the ones triage evaluation knows. */
const SHIPPED = /^(released|delivered|shipped|deployed)$/i;
/** A ticket closed as a duplicate asks nothing of its own: the original carries the ask. */
const DUPLICATE = /^duplicate$/i;

const round = (n: number) => Math.round(n * 10_000) / 10_000;
const str = (v: unknown) => (v == null ? null : String(v));
const strs = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
const sorted = (xs: Iterable<string>) => [...new Set(xs)].sort();
const byKey = (a: string, b: string) =>
  a.localeCompare(b, 'en', { numeric: true });
/** Screen paths compare without leading or trailing slashes, as the loader joins them. */
const screen = (p: unknown) => String(p).replace(/^\/+|\/+$/g, '');

type Operation = {
  resource: string;
  op: 'list' | 'read' | 'create' | 'update' | 'delete';
};

/** gRPC standard methods (AIP-131 to AIP-135): the method name starts with the operation. */
const GRPC_OPS: [string, Operation['op']][] = [
  ['Get', 'read'],
  ['List', 'list'],
  ['Create', 'create'],
  ['Update', 'update'],
  ['Delete', 'delete'],
];

/** English plurals that are not the singular plus -s, -es or y to -ies. */
const IRREGULAR: Record<string, string> = {
  Person: 'People',
  Child: 'Children',
  Man: 'Men',
  Woman: 'Women',
};

/**
 * A List method names its resource in the plural (AIP-132): `ListInvoices`
 * lists what `GetInvoice` reads. Pair a plural with the one singular
 * resource of the same service it is the English plural of; a plural that
 * pairs with none stays as written.
 */
export function pairPlurals<T extends { resource: string; op: string }>(
  ops: T[],
): T[] {
  const singulars = new Set(
    ops.filter((o) => o.op !== 'list').map((o) => o.resource),
  );
  const pluralsOf = (r: string) => {
    const [, head, last] = /^(.*?)([A-Z][a-z0-9]*)?$/.exec(r)!;
    const word = last ?? '';
    return [
      `${r}s`,
      `${r}es`,
      `${r}zes`, // Quiz, Quizzes
      ...(/[^aeiou]y$/.test(r) ? [`${r.slice(0, -1)}ies`] : []),
      ...(/f$/.test(r) ? [`${r.slice(0, -1)}ves`] : []), // Shelf, Shelves
      ...(/fe$/.test(r) ? [`${r.slice(0, -2)}ves`] : []),
      ...(IRREGULAR[word] ? [`${head}${IRREGULAR[word]}`] : []),
    ];
  };
  const byPlural = new Map<string, string[]>();
  for (const r of singulars)
    for (const p of pluralsOf(r))
      byPlural.set(p, [...(byPlural.get(p) ?? []), r]);
  return ops.map((o) => {
    const to = o.op === 'list' ? byPlural.get(o.resource) : undefined;
    return to?.length === 1 ? { ...o, resource: to[0] } : o;
  });
}

/** What a gRPC standard method does to which resource of its service; null for any other method. */
function grpcOperationOf(route: string): Operation | null {
  const m = grpcMethod(route);
  if (!m) return null;
  for (const [prefix, op] of GRPC_OPS) {
    const rest = m.method.slice(prefix.length);
    if (!m.method.startsWith(prefix) || !/^[A-Z]/.test(rest)) continue;
    return { resource: `${m.service}/${rest}`, op };
  }
  return null;
}

/**
 * What an endpoint does to which resource; null for actions and other entry
 * points. HTTP endpoints by verb and route; gRPC methods by the standard
 * method names (GetInvoice, ListInvoices, CreateInvoice, UpdateInvoice,
 * DeleteInvoice), the resource being `<package.Service>/<Resource>` (a
 * List method's resource is its plural as written; see pairPlurals).
 */
export function operationOf(
  verb: string,
  route: string,
  hasBody: boolean,
): Operation | null {
  const v = verb.toUpperCase();
  if (isGrpc(v)) return grpcOperationOf(route);
  if (!HTTP.has(v)) return null;
  const segs = normaliseRoute(route);
  const item = segs.at(-1) === '{}';
  const resource = (item ? segs.slice(0, -1) : segs).join('/');
  if (!resource) return null;
  if (v === 'GET') return { resource, op: item ? 'read' : 'list' };
  // A POST without a body, or to an action word ("search", "login"), creates
  // nothing: it acts on its parent.
  if (v === 'POST')
    return !item && hasBody && !ACTIONS.has(segs.at(-1)!.toLowerCase())
      ? { resource, op: 'create' }
      : null;
  if (v === 'PUT' || v === 'PATCH') return { resource, op: 'update' };
  return item ? { resource, op: 'delete' } : null;
}

/**
 * Whether a ticket asks for something, and what became of it; null when it
 * does not ask. Jira's resolution and a person's hand label decide; a model's
 * triage outcome never does, and nothing overrides work that shipped.
 */
export function askState(
  t: { type: string | null; resolution: string | null },
  hand?: string,
): AskState | null {
  const resolution = t.resolution ?? '';
  if (DUPLICATE.test(resolution)) return null;
  const wad =
    (!!resolution && AS_DESIGNED.test(resolution)) ||
    hand === 'works_as_designed';
  const asks = FEATURE.test(t.type ?? '') || wad || hand === 'feature_request';
  if (!asks) return null;
  if (DONE.test(resolution) || SHIPPED.test(resolution)) return 'done';
  if (wad) return 'works_as_designed';
  if (!resolution) return 'parked';
  return 'declined';
}

/** A person's hand labels (triage/labels.json). */
function loadHandLabels(paths: Paths): Map<string, string> {
  return new Map(
    (
      loadOptional<TriageLabels>(evalPaths(paths).labels, 'triage-labels')
        ?.labels ?? []
    ).map((l) => [l.ticket, l.label as string]),
  );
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

/**
 * The k nearest nodes that pass `keep`. A vector index returns the global top
 * k, which older snapshots' versions and near-identical siblings can fill, so
 * this fetches more until k pass or the index has no more to give.
 */
export async function nearestKept(
  store: GraphStore,
  label: EmbeddedLabel,
  vector: number[],
  k: number,
  keep: (h: Hit) => boolean,
): Promise<Hit[]> {
  for (let fetch = k * 4; ; fetch *= 4) {
    const hits = await store.vectorSearch(label, vector, fetch);
    const kept = hits.filter(keep);
    if (kept.length >= k || hits.length < fetch) return kept.slice(0, k);
  }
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
  // Changelog edges are stamped with the snapshot that made them; a gap
  // analysis of an older snapshot ignores what came after it.
  const ord = new Map(snapshots.map((l, i) => [l, i]));
  const byThen = (edge: Record<string, unknown>) =>
    (ord.get(String(edge.snapshot)) ?? Infinity) <= ord.get(s)!;
  const notes: string[] = [];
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
  /** ticket|capability pairs where the ticket brought the code or scenario in. */
  const introduced = new Set<string>();
  const link = (
    ticket: string,
    cap: string | null | undefined,
    via: 'code' | 'triage' | 'nearest',
    added = false,
  ) => {
    if (!cap) return;
    if (added) introduced.add(`${ticket}|${cap}`);
    // Code links are made first, then triage, then nearest: the firmest wins.
    const cur = capsOfTicket.get(ticket);
    if (!cur) capsOfTicket.set(ticket, { caps: new Set([cap]), via });
    else if (cur.via === via) cur.caps.add(cap);
  };
  // Code: the changelog says which tickets touched an endpoint or added,
  // changed or stated a scenario.
  for (const id of endpointsAt.keys())
    for (const t of await nb({ label: 'Endpoint', key: id }, 'TOUCHED', 'in'))
      if (t.node.label === 'Ticket' && byThen(t.edge))
        link(
          t.node.key,
          endpoints[id].capability,
          'code',
          t.edge.change === 'added',
        );
  for (const [id, v] of versionOf) {
    for (const type of ['ADDS', 'CHANGES'] as const)
      for (const t of await nb({ label: 'Scenario', key: id }, type, 'in'))
        if (t.node.label === 'Ticket' && byThen(t.edge))
          link(t.node.key, capOfScenario.get(id), 'code', type === 'ADDS');
    for (const t of await nb(v, 'INTENDED_BY', 'out'))
      link(t.node.key, capOfScenario.get(id), 'code');
  }
  // Triage: the scenarios the Phase 4 evaluation of a ticket rests on.
  for (const [ticket, ids] of triageScenarios(paths))
    if (!capsOfTicket.has(ticket))
      for (const id of ids) link(ticket, capOfScenario.get(id), 'triage');

  const hand = loadHandLabels(paths);
  const ticketNodes = await store.find('Ticket');
  const tickets: GapSignals['tickets'] = {};
  const clientOf = new Map<string, string | null>();
  const nearestOf = new Map<string, NonNullable<GapSignal['nearest']>>();
  const placedScore = new Map<string, number>();
  for (const t of ticketNodes) {
    const client = (await nb(t, 'REQUESTED_BY', 'out'))[0]?.node.key ?? null;
    clientOf.set(t.key, client);
    const ask = askState(
      { type: str(t.props.type), resolution: str(t.props.resolution) },
      hand.get(t.key),
    );
    // Nearest: unmet asks with no firmer link, by the ticket's own vector.
    if (ask && ask !== 'done' && !capsOfTicket.has(t.key)) {
      const vector = await store.embedding('Ticket', t.key);
      if (vector) {
        // One version per scenario holds the snapshot, so these are distinct.
        const hits = (
          await nearestKept(store, 'ScenarioVersion', vector, 3, (h) =>
            h.node.units.includes(s),
          )
        ).map((h) => ({
          scenario: String(h.node.props.scenario_id),
          capability:
            capOfScenario.get(String(h.node.props.scenario_id)) ?? null,
          score: round(h.score),
        }));
        nearestOf.set(t.key, hits);
        if (hits[0] && hits[0].score >= matchScore) {
          link(t.key, hits[0].capability, 'nearest');
          placedScore.set(t.key, hits[0].score);
        }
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
      score: placed?.via === 'nearest' ? placedScore.get(t.key)! : null,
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
    // Single-client only when every one of those asks names its client, and
    // one of them brought the capability's code or scenarios in: an internal
    // ticket or a change to older code says nothing about who asked for it.
    const attributed =
      asked.length > 0 &&
      asked.every((k) => clientOf.get(k)) &&
      asked.some((k) => introduced.has(`${k}|${c.key}`));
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
    if (c.requesters.length === 1 && attributed) {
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
    {
      ops: Set<string>;
      endpoints: string[];
      capability: string | null;
      grpc: boolean;
    }
  >();
  const operations = [...endpointsAt].flatMap(([id, { node, at: e }]) => {
    if (PLUMBING.includes(String(e.entry_class))) return [];
    const op = operationOf(String(e.verb), String(e.route), !!e.request_type);
    if (!op) return [];
    const resource = `${node.props.repo}:${op.resource}`;
    return [{ id, e, op: op.op, resource, grpc: isGrpc(String(e.verb)) }];
  });
  for (const { id, e, op, resource: key, grpc } of [
    ...operations.filter((o) => !o.grpc),
    ...pairPlurals(operations.filter((o) => o.grpc)),
  ]) {
    const r = resources.get(key) ?? {
      ops: new Set(),
      endpoints: [],
      capability: null,
      grpc,
    };
    r.ops.add(op);
    r.endpoints.push(id);
    if (op === 'create') r.capability = str(e.capability);
    resources.set(key, r);
  }
  for (const [key, r] of [...resources].sort(([a], [b]) => byKey(a, b))) {
    if (!r.ops.has('create')) continue;
    // A gRPC name alone is weak evidence of a resource (CreateSession,
    // CreateUploadUrl): it counts once another standard method names it too.
    if (r.grpc && r.ops.size === 1) continue;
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
  const attributed = traffic
    ? attributeTraffic(
        traffic,
        [...endpointsAt].map(([id, { at: e }]) => ({
          id,
          verb: String(e.verb),
          route: String(e.route),
        })),
      )
    : null;
  if (attributed?.unmatched.length)
    notes.push(
      `${attributed.unmatched.length} entries in inputs/traffic.json fit no endpoint of ${s} (see unmatched_traffic); an endpoint they were meant for counts as having no traffic`,
    );
  // With no frontend joined to the backend, "no screen calls it" is unknown.
  const frontendJoined = Object.values(endpoints).some(
    (e) => e.frontend !== 'none' || e.screens.length,
  );
  if (!frontendJoined)
    notes.push(
      `no endpoint of ${s} has a frontend caller or a screen, so no frontend is joined: orphans are not reported`,
    );
  const kept: GapSignals['kept'] = [];
  for (const id of [...endpointsAt.keys()].sort(byKey)) {
    const ep = endpoints[id];
    ep.requests = attributed ? (attributed.requests.get(id) ?? 0) : null;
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
    if (ep.requests) {
      kept.push({
        endpoint_id: id,
        reason: `${ep.requests} requests reached it from ${traffic!.from} to ${traffic!.to} (${traffic!.source})`,
      });
      continue;
    }
    if (ep.frontend === 'component' || ep.screens.length || !frontendJoined)
      continue;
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
    // Only scenarios of this snapshot in another capability compete for the
    // places: older versions and same-capability siblings are skipped first.
    const others = await nearestKept(
      store,
      'ScenarioVersion',
      vector,
      5,
      (h) => {
        const other = String(h.node.props.scenario_id);
        return (
          h.node.units.includes(s) &&
          other !== id &&
          versionOf.has(other) &&
          capOfScenario.get(other) !== capOfScenario.get(id)
        );
      },
    );
    for (const h of others) {
      const other = String(h.node.props.scenario_id);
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
    inputs: gapInputs(paths),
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
    unmatched_traffic: attributed?.unmatched ?? [],
    notes,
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
