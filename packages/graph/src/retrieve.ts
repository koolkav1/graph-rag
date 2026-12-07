// Retrieval over a GraphStore, written once for every adapter: hybrid search
// (vector plus full text, fused by rank), then traversal from the hits to the
// capability, endpoints, screens, tickets, snapshots and changes. Everything
// the MCP tools and the triage service return comes from here.

import {
  type TriageCandidate,
  type TriageContext,
  UserError,
} from '@graph-rag-kit/tools/lib';
import type { EdgeType, GraphNode, Hit, Label, Props } from './model.js';
import type { EmbeddingProvider } from './providers.js';
import type { GraphStore } from './store.js';

export type Audience = 'internal' | 'client';

export interface RetrieverOptions {
  store: GraphStore;
  embedder: EmbeddingProvider;
  audience: Audience;
  /** Below this vector score the best match is too far to rely on; triage says so. */
  minScore?: number;
}

const str = (v: unknown) => (v == null ? null : String(v));
const strs = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
/** A schema the graph holds as JSON text, as an object again; null when there is none. */
const parsed = (v: unknown): unknown => {
  if (typeof v !== 'string') return null;
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
};
const round = (n: number) => Math.round(n * 10_000) / 10_000;
const RRF = 60;

interface Fused {
  node: GraphNode;
  rank: number;
  similarity: number | null;
}

/** Reciprocal rank fusion of vector and full-text hits. */
function fuse(vector: Hit[], text: Hit[]): Fused[] {
  const by = new Map<string, Fused>();
  const add = (hits: Hit[], isVector: boolean) =>
    hits.forEach((h, i) => {
      const f = by.get(h.node.key) ?? {
        node: h.node,
        rank: 0,
        similarity: null,
      };
      f.rank += 1 / (RRF + i + 1);
      if (isVector) f.similarity = h.score;
      by.set(h.node.key, f);
    });
  add(vector, true);
  add(text, false);
  return [...by.values()].sort(
    (a, b) =>
      b.rank - a.rank ||
      (b.similarity ?? 0) - (a.similarity ?? 0) ||
      (a.node.key < b.node.key ? -1 : 1),
  );
}

const routeSegments = (p: string) =>
  p
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter(Boolean);

/** A concrete path fits a route when every literal segment agrees; ":x" takes any one segment, "**" the rest. */
export function routeFits(route: string[], path: string[]): boolean {
  for (let i = 0; i < route.length; i++) {
    if (route[i] === '**') return true;
    if (i >= path.length) return false;
    if (route[i].startsWith(':') || route[i] === path[i]) continue;
    return false;
  }
  return route.length === path.length;
}

export class Retriever {
  readonly audience: Audience;
  private readonly store: GraphStore;
  private readonly embedder: EmbeddingProvider;
  private readonly minScore: number;
  private snapshotCache: { label: string; ord: number }[] | null = null;

  constructor(o: RetrieverOptions) {
    this.store = o.store;
    this.embedder = o.embedder;
    this.audience = o.audience;
    this.minScore = o.minScore ?? 0.6;
  }

  private get internal() {
    return this.audience === 'internal';
  }

  // -------------------------------------------------------------------------
  // Snapshots
  // -------------------------------------------------------------------------

  /** Loaded snapshots, oldest first. */
  async snapshots(): Promise<{ label: string; ord: number }[]> {
    if (!this.snapshotCache) {
      const units = await this.store.unitHashes();
      const loaded = new Set(
        Object.entries(units)
          .filter(([u, h]) => u !== 'global' && h !== 'removed')
          .map(([u]) => u),
      );
      this.snapshotCache = (await this.store.find('Snapshot'))
        .filter((n) => loaded.has(n.key))
        .map((n) => ({ label: n.key, ord: Number(n.props.ord) }))
        .sort((a, b) => a.ord - b.ord);
    }
    return this.snapshotCache;
  }

  async snapshot(label?: string | null): Promise<string> {
    const all = await this.snapshots();
    if (!all.length)
      throw new UserError('the graph has no snapshots; run kit-graph load');
    if (!label) return all.at(-1)!.label;
    if (!all.some((s) => s.label === label))
      throw new UserError(
        `snapshot "${label}" is not loaded; loaded: ${all.map((s) => s.label).join(', ')}`,
      );
    return label;
  }

  private async ord(label: string): Promise<number> {
    return (await this.snapshots()).find((s) => s.label === label)?.ord ?? -1;
  }

  /** Snapshot labels in a node's units, up to and including `upTo`, oldest first. */
  private async held(units: string[], upTo: string): Promise<string[]> {
    const limit = await this.ord(upTo);
    const all = await this.snapshots();
    return all
      .filter((s) => s.ord <= limit && units.includes(s.label))
      .map((s) => s.label);
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private async out(
    label: Label,
    key: string,
    type: EdgeType,
    where?: Props,
    other?: Label,
  ) {
    const n = await this.store.neighbours(
      { label, key },
      type,
      'out',
      where as Record<string, string>,
    );
    return other ? n.filter((x) => x.node.label === other) : n;
  }

  private async in(
    label: Label,
    key: string,
    type: EdgeType,
    where?: Props,
    other?: Label,
  ) {
    const n = await this.store.neighbours(
      { label, key },
      type,
      'in',
      where as Record<string, string>,
    );
    return other ? n.filter((x) => x.node.label === other) : n;
  }

  private async versionAt(scenarioId: string, snapshot: string) {
    const v = await this.out('Scenario', scenarioId, 'HAS', { snapshot });
    return v[0]?.node ?? null;
  }

  // -------------------------------------------------------------------------
  // Capabilities
  // -------------------------------------------------------------------------

  async listCapabilities(snapshot?: string) {
    const s = await this.snapshot(snapshot);
    const caps = await this.in(
      'Snapshot',
      s,
      'IN',
      { snapshot: s },
      'Capability',
    );
    const areas = new Map<
      string,
      { slug: string; name: string | null; capabilities: unknown[] }
    >();
    for (const { node: c } of caps.sort((a, b) =>
      a.node.key < b.node.key ? -1 : 1,
    )) {
      const area = String(c.props.area);
      if (!areas.has(area)) {
        const a = await this.store.node('Area', area);
        areas.set(area, {
          slug: area,
          name: str(a?.props.name),
          capabilities: [],
        });
      }
      const members = await this.in('Capability', c.key, 'BELONGS_TO', {
        snapshot: s,
      });
      areas.get(area)!.capabilities.push({
        key: c.key,
        name: str(c.props.name),
        scenarios: members.filter((m) => m.node.label === 'Scenario').length,
        ...(this.internal && {
          endpoints: members.filter((m) => m.node.label === 'Endpoint').length,
        }),
      });
    }
    return { snapshot: s, areas: [...areas.values()] };
  }

  async getCapability(key: string, snapshot?: string) {
    const s = await this.snapshot(snapshot);
    const cap = await this.store.node('Capability', key);
    if (!cap) throw new UserError(`no capability "${key}"`);
    const members = await this.in('Capability', key, 'BELONGS_TO', {
      snapshot: s,
    });
    const scenarios = [];
    for (const m of members.filter((x) => x.node.label === 'Scenario')) {
      const v = await this.versionAt(m.node.key, s);
      if (!v) continue;
      scenarios.push({
        id: m.node.key,
        version: v.key,
        title: str(v.props.title),
        kind: str(v.props.kind),
        status: str(v.props.status),
        steps: strs(v.props.steps),
        screens: strs(v.props.ui_routes),
      });
    }
    scenarios.sort((a, b) => (a.id < b.id ? -1 : 1));
    const result: Record<string, unknown> = {
      snapshot: s,
      key,
      name: str(cap.props.name),
      area: str(cap.props.area),
      scenarios,
    };
    if (this.internal) {
      const endpoints = [];
      for (const m of members.filter((x) => x.node.label === 'Endpoint')) {
        const at = (
          await this.out('Endpoint', m.node.key, 'IN', { snapshot: s })
        )[0]?.edge;
        const callers = await this.in('Endpoint', m.node.key, 'CALLS', {
          snapshot: s,
        });
        const screens = new Set<string>();
        for (const c of callers.filter((x) => x.node.label === 'Component'))
          for (const r of await this.in('Component', c.node.key, 'RENDERS', {
            snapshot: s,
          }))
            screens.add(String(r.node.props.path));
        // Phase 8: the database objects it uses, from the data contract.
        const database = [];
        for (const u of await this.out('Endpoint', m.node.key, 'USES', {
          snapshot: s,
        })) {
          const facts = (
            await this.out('DbObject', u.node.key, 'IN', { snapshot: s })
          )[0]?.edge;
          database.push({
            name: str(u.node.props.name),
            repo: str(u.node.props.repo),
            ...(facts?.contract
              ? Object.fromEntries(
                  Object.entries(facts).filter(
                    ([k]) => !['snapshot', 'unit'].includes(k),
                  ),
                )
              : {}),
          });
        }
        database.sort((a, b) => (String(a.name) < String(b.name) ? -1 : 1));
        endpoints.push({
          id: m.node.key,
          call: at ? `${at.verb} ${at.route}` : null,
          entry_class: str(at?.entry_class),
          auth: strs(at?.auth),
          status: str(at?.status),
          handler: str(at?.action_symbol),
          file: at ? `${at.file}#L${at.start}-L${at.end}` : null,
          screens: [...screens].sort(),
          ...(database.length ? { database } : {}),
          // Phase 8: what it takes and returns, from the API contract.
          // A gRPC method's contract is its .proto file, named alone.
          ...(at?.contract ? { contract: str(at.contract) } : {}),
          ...(at?.params !== undefined
            ? {
                params: strs(at.params),
                request: parsed(at.request),
                response: parsed(at.response),
              }
            : {}),
        });
      }
      result.endpoints = endpoints.sort((a, b) => (a.id < b.id ? -1 : 1));
    }
    return result;
  }

  // -------------------------------------------------------------------------
  // Scenarios
  // -------------------------------------------------------------------------

  private async scenarioHistoryEvents(id: string, upTo?: string) {
    const events: TriageCandidate['history'] = [];
    const limit = upTo ? await this.ord(upTo) : Infinity;
    const kinds: [EdgeType, EdgeType, 'introduced' | 'changed' | 'removed'][] =
      [
        ['INTRODUCED_IN', 'ADDS', 'introduced'],
        ['CHANGED_IN', 'CHANGES', 'changed'],
        ['REMOVED_IN', 'REMOVES', 'removed'],
      ];
    for (const [type, by, change] of kinds) {
      for (const e of await this.out('Scenario', id, type)) {
        const snapshot = e.node.key;
        if ((await this.ord(snapshot)) > limit) continue;
        const sources = this.internal
          ? await this.in('Scenario', id, by, { snapshot })
          : [];
        events.push({
          snapshot,
          change,
          tickets: sources
            .filter((x) => x.node.label === 'Ticket')
            .map((x) => x.node.key)
            .sort(),
          untracked: sources
            .filter((x) => x.node.label === 'Change')
            .map((x) => String(x.node.props.ref))
            .sort(),
        });
      }
    }
    const ords = new Map((await this.snapshots()).map((s) => [s.label, s.ord]));
    return events.sort(
      (a, b) => (ords.get(a.snapshot) ?? 0) - (ords.get(b.snapshot) ?? 0),
    );
  }

  /** Hybrid search over scenario versions present in one snapshot. */
  async searchScenarios(
    query: string,
    o: {
      snapshot?: string;
      limit?: number;
      excludeTicket?: string | null;
    } = {},
  ) {
    const s = await this.snapshot(o.snapshot);
    const limit = Math.min(Math.max(o.limit ?? 8, 1), 50);
    const [vector] = await this.embedder.embed([query]);
    const wide = limit * 6;
    const fused = fuse(
      (await this.store.vectorSearch('ScenarioVersion', vector, wide)).filter(
        (h) => h.node.units.includes(s),
      ),
      (await this.store.fulltextSearch('ScenarioVersion', query, wide)).filter(
        (h) => h.node.units.includes(s),
      ),
    );
    const hits = [];
    for (const f of fused) {
      if (hits.length >= limit) break;
      const v = f.node;
      const id = String(v.props.scenario_id);
      if (o.excludeTicket && (await this.ownedBy(id, v, o.excludeTicket)))
        continue;
      hits.push({
        scenario_id: id,
        version: v.key,
        capability: str(v.props.capability),
        status: str(v.props.status) as 'observed' | 'intended',
        title: String(v.props.title),
        steps: strs(v.props.steps),
        score: round(f.rank),
        similarity: f.similarity == null ? null : round(f.similarity),
        node: v,
      });
    }
    return { snapshot: s, hits };
  }

  /** A ticket's own scenario: it states the scenario's intent, or added or changed it. */
  private async ownedBy(id: string, v: GraphNode, ticket: string) {
    if (v.props.intent_ticket === ticket) return true;
    for (const t of ['ADDS', 'CHANGES'] as const)
      if (
        (await this.in('Scenario', id, t, undefined, 'Ticket')).some(
          (x) => x.node.key === ticket,
        )
      )
        return true;
    return false;
  }

  async scenarioHistory(id: string) {
    const scenario = await this.store.node('Scenario', id);
    if (!scenario) throw new UserError(`no scenario "${id}"`);
    const ords = new Map((await this.snapshots()).map((s) => [s.label, s.ord]));
    const versions = new Map<
      string,
      { node: GraphNode; snapshots: string[] }
    >();
    for (const h of await this.out('Scenario', id, 'HAS')) {
      const entry = versions.get(h.node.key) ?? { node: h.node, snapshots: [] };
      entry.snapshots.push(String(h.edge.snapshot));
      versions.set(h.node.key, entry);
    }
    const first = (e: { snapshots: string[] }) =>
      Math.min(...e.snapshots.map((x) => ords.get(x) ?? 0));
    return {
      scenario_id: id,
      title: str(scenario.props.title),
      ...(this.internal && { endpoint_id: str(scenario.props.endpoint_id) }),
      versions: [...versions.values()]
        .sort((a, b) => first(a) - first(b))
        .map((e) => ({
          version: e.node.key,
          snapshots: e.snapshots.sort(
            (a, b) => (ords.get(a) ?? 0) - (ords.get(b) ?? 0),
          ),
          title: str(e.node.props.title),
          status: str(e.node.props.status),
          steps: strs(e.node.props.steps),
          ...(this.internal && {
            intent_ticket: str(e.node.props.intent_ticket),
          }),
        })),
      events: await this.scenarioHistoryEvents(id),
    };
  }

  // -------------------------------------------------------------------------
  // Tickets and changes (internal only)
  // -------------------------------------------------------------------------

  private requireInternal(what: string) {
    if (!this.internal)
      throw new UserError(`${what} is not available to clients`);
  }

  async findSimilarTickets(
    text: string,
    o: { limit?: number; exclude?: string | null; before?: string | null } = {},
  ) {
    this.requireInternal('find_similar_tickets');
    const limit = Math.min(Math.max(o.limit ?? 5, 1), 25);
    const [vector] = await this.embedder.embed([text]);
    const fused = fuse(
      await this.store.vectorSearch('Ticket', vector, limit * 6),
      await this.store.fulltextSearch('Ticket', text, limit * 6),
    );
    return fused
      .filter(
        (f) =>
          f.node.key !== o.exclude &&
          (!o.before ||
            (typeof f.node.props.created === 'string' &&
              f.node.props.created < o.before)),
      )
      .slice(0, limit)
      .map((f) => ({
        key: f.node.key,
        type: str(f.node.props.type),
        status: str(f.node.props.status),
        resolution: str(f.node.props.resolution),
        summary: str(f.node.props.summary),
        score: round(f.similarity ?? f.rank),
      }));
  }

  async traceTicket(key: string) {
    this.requireInternal('trace_ticket');
    const t = await this.store.node('Ticket', key);
    if (!t) throw new UserError(`no ticket "${key}"`);
    const keys = (xs: { node: GraphNode }[]) =>
      [...new Set(xs.map((x) => x.node.key))].sort();
    const scen = async (type: EdgeType) =>
      (await this.out('Ticket', key, type)).map((x) => ({
        scenario_id: x.node.key,
        snapshot: str(x.edge.snapshot),
        ...(x.edge.reason != null && { reason: str(x.edge.reason) }),
      }));
    const commits = [
      ...(await this.in('Ticket', key, 'REFERENCES')),
      ...(await this.in('Ticket', key, 'FOR')),
    ];
    return {
      key,
      type: str(t.props.type),
      status: str(t.props.status),
      resolution: str(t.props.resolution),
      summary: str(t.props.summary),
      created: str(t.props.created),
      resolved: str(t.props.resolved),
      requested_by: keys(await this.out('Ticket', key, 'REQUESTED_BY')),
      fixed_in: keys(await this.out('Ticket', key, 'FIXED_IN')),
      affects: keys(await this.out('Ticket', key, 'AFFECTS')),
      links: (await this.out('Ticket', key, 'LINKS')).map((x) => ({
        type: str(x.edge.type),
        key: x.node.key,
      })),
      pull_requests: keys(await this.in('Ticket', key, 'IMPLEMENTS')),
      commits: [...new Map(commits.map((c) => [c.node.key, c.node])).values()]
        .map((c) => ({
          sha: c.key,
          repo: str(c.props.repo),
          subject: str(c.props.subject),
        }))
        .sort((a, b) => (a.sha < b.sha ? -1 : 1)),
      scenarios: {
        added: await scen('ADDS'),
        changed: await scen('CHANGES'),
        removed: await scen('REMOVES'),
        intended: keys(await this.in('Ticket', key, 'INTENDED_BY')).map(
          (v) => v.split('#')[0],
        ),
      },
      endpoints: (await this.out('Ticket', key, 'TOUCHED')).map((x) => ({
        endpoint_id: x.node.key,
        snapshot: str(x.edge.snapshot),
        change: str(x.edge.change),
      })),
      mismatches: (await this.out('Ticket', key, 'MISMATCH')).map((x) => ({
        endpoint_id: x.node.key,
        snapshot: str(x.edge.snapshot),
        ticket_quote: str(x.edge.ticket_quote),
        difference: str(x.edge.difference),
      })),
      no_code_in: keys(await this.out('Ticket', key, 'NO_CODE_IN')),
    };
  }

  async untrackedChanges(snapshot?: string) {
    this.requireInternal('untracked_changes');
    const labels = snapshot
      ? [await this.snapshot(snapshot)]
      : (await this.snapshots()).map((s) => s.label);
    const out = [];
    for (const s of labels) {
      const changes = await this.in(
        'Snapshot',
        s,
        'IN',
        { snapshot: s },
        'Change',
      );
      for (const { node: c } of changes.sort((a, b) =>
        a.node.key < b.node.key ? -1 : 1,
      )) {
        const commits = await this.out('Change', c.key, 'MADE_OF');
        const scen = async (t: EdgeType) =>
          (await this.out('Change', c.key, t)).map((x) => x.node.key).sort();
        out.push({
          snapshot: s,
          ref: str(c.props.ref),
          change: str(c.props.change),
          nearest_ticket: str(c.props.nearest_ticket),
          why_not: str(c.props.why_not),
          files: strs(c.props.files),
          commits: commits.map((x) => ({
            sha: x.node.key,
            subject: str(x.node.props.subject),
          })),
          scenarios: {
            added: await scen('ADDS'),
            changed: await scen('CHANGES'),
            removed: await scen('REMOVES'),
          },
        });
      }
    }
    return { changes: out };
  }

  // -------------------------------------------------------------------------
  // Triage
  // -------------------------------------------------------------------------

  /**
   * What the triage judge reads: the closest scenario versions in the judged
   * snapshot, every earlier version of those scenarios, and (internal only)
   * the closest past tickets. For evaluation, `excludeTicket` leaves out the
   * ticket's own scenarios and `before` leaves out tickets created after it.
   */
  async triageContext(
    report: string,
    o: {
      snapshot?: string;
      excludeTicket?: string | null;
      before?: string | null;
      limit?: number;
    } = {},
  ): Promise<TriageContext> {
    if (!report.trim()) throw new UserError('the report is empty');
    const s = await this.snapshot(o.snapshot);
    const sOrd = await this.ord(s);
    const { hits } = await this.searchScenarios(report, {
      snapshot: s,
      limit: o.limit ?? 8,
      excludeTicket: o.excludeTicket,
    });
    const candidates: TriageCandidate[] = [];
    const endpointCall = async (v: GraphNode) => {
      if (!this.internal || !v.props.endpoint_id) return null;
      const e = await this.store.node('Endpoint', String(v.props.endpoint_id));
      const at = (
        await this.out('Endpoint', String(v.props.endpoint_id), 'IN', {
          snapshot: s,
        })
      )[0]?.edge;
      if (at) return `${at.verb} ${at.route}`;
      return e ? `${e.props.verb} ${e.props.route}` : null;
    };
    for (const h of hits) {
      const history = await this.scenarioHistoryEvents(h.scenario_id, s);
      candidates.push({
        version: h.version,
        scenario_id: h.scenario_id,
        capability: h.capability,
        status: h.status,
        title: h.title,
        steps: h.steps,
        snapshots: await this.held(h.node.units, s),
        current: true,
        score: h.score,
        endpoint: await endpointCall(h.node),
        intent_ticket: this.internal ? str(h.node.props.intent_ticket) : null,
        history,
      });
      // Earlier versions of the same scenario, for regressions.
      const versions = await this.out('Scenario', h.scenario_id, 'HAS');
      const earlier = new Map<string, GraphNode>();
      for (const v of versions) {
        if (v.node.key === h.version) continue;
        if ((await this.ord(String(v.edge.snapshot))) >= sOrd) continue;
        earlier.set(v.node.key, v.node);
      }
      for (const v of earlier.values())
        candidates.push({
          version: v.key,
          scenario_id: h.scenario_id,
          capability: str(v.props.capability),
          status: str(v.props.status) as 'observed' | 'intended',
          title: String(v.props.title),
          steps: strs(v.props.steps),
          snapshots: (await this.held(v.units, s)).filter((x) => x !== s),
          current: false,
          score: null,
          endpoint: await endpointCall(v),
          intent_ticket: this.internal ? str(v.props.intent_ticket) : null,
          history: [],
        });
    }
    const best = Math.max(0, ...hits.map((h) => h.similarity ?? 0));
    return {
      report,
      snapshot: s,
      audience: this.audience,
      exclude_ticket: o.excludeTicket ?? null,
      candidates,
      similar_tickets: this.internal
        ? (
            await this.findSimilarTickets(report, {
              limit: 5,
              exclude: o.excludeTicket,
              before: o.before,
            })
          ).map((t) => ({
            key: t.key,
            type: t.type,
            resolution: t.resolution,
            summary: t.summary,
            score: t.score,
          }))
        : [],
      weak: !hits.length || best < this.minScore,
    };
  }

  /**
   * What the product does on one screen: the scenarios shown on every route
   * the path fits. The path may be concrete ("/invoices/42/credit") or a
   * route pattern ("invoices/:id/credit"). The chat panel's "what does this
   * screen do?"; in client mode the projection decides what is visible.
   */
  async screen(path: string, snapshot?: string) {
    const s = await this.snapshot(snapshot);
    const want = routeSegments(path.split(/[?#]/)[0]);
    const routes = (await this.store.find('Route'))
      .filter((r) => routeFits(routeSegments(String(r.props.path)), want))
      .sort((a, b) => (a.key < b.key ? -1 : 1));
    const scenarios = new Map<
      string,
      {
        scenario_id: string;
        title: string;
        status: 'observed' | 'intended';
        capability: string | null;
        steps: string[];
      }
    >();
    for (const r of routes)
      for (const v of await this.in('Route', r.key, 'ON_SCREEN')) {
        if (!v.node.units.includes(s)) continue;
        const id = String(v.node.props.scenario_id);
        if (!scenarios.has(id))
          scenarios.set(id, {
            scenario_id: id,
            title: String(v.node.props.title),
            status: str(v.node.props.status) as 'observed' | 'intended',
            capability: str(v.node.props.capability),
            steps: strs(v.node.props.steps),
          });
      }
    return {
      snapshot: s,
      route: want.join('/'),
      routes: [...new Set(routes.map((r) => String(r.props.path)))],
      scenarios: [...scenarios.values()].sort((a, b) =>
        a.scenario_id < b.scenario_id ? -1 : 1,
      ),
    };
  }

  /** Code and screens behind the scenario versions a triage result names (internal only). */
  async evidenceFor(versions: string[]) {
    if (!this.internal) return [];
    const out = [];
    for (const key of versions) {
      const cites = await this.out('ScenarioVersion', key, 'CITES');
      const screens = await this.out('ScenarioVersion', key, 'ON_SCREEN');
      out.push({
        version: key,
        code: cites
          .map((c) => ({
            ev: str(c.node.props.ev),
            repo: str(c.node.props.repo),
            file: str(c.node.props.file),
            lines: [Number(c.node.props.start), Number(c.node.props.end)],
            symbol: str(c.node.props.symbol),
            permalink: str(c.node.props.permalink),
          }))
          .sort((a, b) =>
            String(a.ev).localeCompare(String(b.ev), 'en', { numeric: true }),
          ),
        screens: screens.map((x) => str(x.node.props.path)).sort(),
      });
    }
    return out;
  }
}
