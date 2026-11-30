// The client projection (D29): capabilities and approved scenarios only; no
// tickets, client names, pull requests, code or evidence. Default deny: what
// is not on the allowlists below, or not listed in client-projection.yaml for
// the caller's tenant, does not exist for a client.
//
// The same rules apply twice: at load time (kit-graph load --projection
// client writes only this into a database of its own) and at read time (the
// server wraps its store in ProjectedStore whenever the audience is client).

import { join } from 'node:path';
import {
  type ClientProjection,
  exists,
  loadChecked,
  Paths,
  UserError,
} from '@graph-rag-kit/tools/lib';
import type {
  EdgeType,
  EmbeddedLabel,
  GraphBatch,
  GraphNode,
  Hit,
  Label,
  Neighbour,
  NodeRef,
  Props,
  Scalar,
} from './model.js';
import type { GraphStore, UnitStats } from './store.js';

export const projectionPath = (p: Paths) =>
  join(p.root, 'client-projection.yaml');

export function loadProjection(
  paths: Paths,
  path = projectionPath(paths),
): ClientProjection {
  if (!exists(path))
    throw new UserError(
      'client-projection.yaml not found. Client mode is default-deny: run kit-graph propose-projection, have a person decide each capability, and merge it',
    );
  return loadChecked<ClientProjection>(path, 'client-projection', true);
}

/** Properties a client may read, per label. Labels not listed are invisible. */
const VISIBLE: Partial<Record<Label, string[]>> = {
  Snapshot: ['label', 'ord', 'baseline'],
  Area: ['slug', 'name'],
  Capability: ['key', 'slug', 'name', 'area'],
  Scenario: ['id', 'title', 'first_seen', 'aliases'],
  ScenarioVersion: [
    'scenario_id',
    'capability',
    'title',
    'kind',
    'status',
    'steps',
    'ui_routes',
  ],
  Route: ['path'],
};

/** Properties kept in a client database so search works; never returned. */
const SEARCH_ONLY: Partial<Record<Label, string[]>> = {
  ScenarioVersion: ['text', 'words', 'text_hash'],
};

/** Edges a client may follow, by type and the labels at each end. */
const EDGES: Partial<Record<EdgeType, [Label, Label][]>> = {
  FOLLOWS: [['Snapshot', 'Snapshot']],
  PART_OF: [['Capability', 'Area']],
  IN: [['Capability', 'Snapshot']],
  BELONGS_TO: [['Scenario', 'Capability']],
  HAS: [['Scenario', 'ScenarioVersion']],
  ON_SCREEN: [['ScenarioVersion', 'Route']],
  INTRODUCED_IN: [['Scenario', 'Snapshot']],
  CHANGED_IN: [['Scenario', 'Snapshot']],
  REMOVED_IN: [['Scenario', 'Snapshot']],
};
const EDGE_PROPS = ['snapshot'];

const pick = (props: Props, keys: string[]): Props =>
  Object.fromEntries(
    Object.entries(props).filter(([k]) => keys.includes(k)),
  ) as Props;

const edgeAllowed = (type: EdgeType, from: Label, to: Label) =>
  (EDGES[type] ?? []).some(([a, b]) => a === from && b === to);

/** Capability of a node, for the tenant check; null for nodes that have none. */
function capabilityOf(label: Label, key: string, props: Props): string | null {
  if (label === 'Capability') return key;
  if (label === 'ScenarioVersion') return String(props.capability ?? '');
  if (label === 'Scenario') return key.split('.').slice(0, 2).join('.');
  return null;
}

/** Which capabilities and statuses a tenant may see. A null tenant sees what is shown to all. */
export class Visibility {
  private readonly caps = new Map<string, 'all' | Set<string>>();
  constructor(
    private readonly projection: ClientProjection,
    private readonly tenant: string | null,
  ) {
    for (const c of projection.capabilities)
      this.caps.set(
        c.capability,
        c.tenants === 'all' ? 'all' : new Set(c.tenants),
      );
  }

  capability(key: string): boolean {
    const t = this.caps.get(key);
    if (!t) return false;
    if (t === 'all') return true;
    return this.tenant !== null && t.has(this.tenant);
  }

  area(slug: string): boolean {
    return [...this.caps.keys()].some(
      (k) => k.startsWith(`${slug}.`) && this.capability(k),
    );
  }

  /** Visible at all, before properties are trimmed. Routes are checked by the store, through their scenarios. */
  node(label: Label, key: string, props: Props): boolean {
    if (!VISIBLE[label]) return false;
    if (label === 'Area') return this.area(key);
    const cap = capabilityOf(label, key, props);
    if (cap !== null && !this.capability(cap)) return false;
    if (label === 'ScenarioVersion')
      return this.projection.statuses.includes(
        props.status as 'observed' | 'intended',
      );
    return true;
  }
}

/**
 * A unit's batch reduced to the client projection, for a client-only
 * database. Every capability listed for any tenant is kept; the server still
 * checks the caller's tenant on every read.
 */
export function projectBatch(
  batch: GraphBatch,
  projection: ClientProjection,
): GraphBatch {
  const anyTenant: ClientProjection = {
    ...projection,
    capabilities: projection.capabilities
      .filter((c) => c.tenants === 'all' || c.tenants.length)
      .map((c) => ({ ...c, tenants: 'all' as const })),
  };
  const vis = new Visibility(anyTenant, null);
  const props = new Map(
    batch.nodes.map((n) => [`${n.label}\0${n.key}`, n.props]),
  );
  const keep = new Set(
    batch.nodes
      .filter((n) => vis.node(n.label, n.key, n.props))
      .map((n) => `${n.label}\0${n.key}`),
  );
  const edges = batch.edges.filter(
    (e) =>
      edgeAllowed(e.type, e.from.label, e.to.label) &&
      keep.has(`${e.from.label}\0${e.from.key}`) &&
      keep.has(`${e.to.label}\0${e.to.key}`),
  );
  // A screen is kept only when a visible scenario shows on it.
  const screens = new Set(
    edges
      .filter((e) => e.type === 'ON_SCREEN')
      .map((e) => `${e.to.label}\0${e.to.key}`),
  );
  return {
    nodes: batch.nodes
      .filter(
        (n) =>
          keep.has(`${n.label}\0${n.key}`) &&
          (n.label !== 'Route' || screens.has(`${n.label}\0${n.key}`)),
      )
      .map((n) => ({
        ...n,
        props: pick(props.get(`${n.label}\0${n.key}`)!, [
          ...(VISIBLE[n.label] ?? []),
          ...(SEARCH_ONLY[n.label] ?? []),
        ]),
      })),
    edges: edges.map((e) => ({ ...e, props: pick(e.props, EDGE_PROPS) })),
  };
}

/**
 * A read-only view of a store as one tenant's client sees it. Writes throw:
 * client mode never writes to the graph.
 */
export class ProjectedStore implements GraphStore {
  readonly name: string;
  private readonly vis: Visibility;

  constructor(
    private readonly inner: GraphStore,
    projection: ClientProjection,
    tenant: string | null,
  ) {
    this.name = `${inner.name} (client projection)`;
    this.vis = new Visibility(projection, tenant);
  }

  private async visible(n: GraphNode | null): Promise<GraphNode | null> {
    if (!n || !this.vis.node(n.label, n.key, n.props)) return null;
    if (n.label === 'Route') {
      const on = await this.inner.neighbours(n, 'ON_SCREEN', 'in');
      if (
        !on.some((x) => this.vis.node(x.node.label, x.node.key, x.node.props))
      )
        return null;
    }
    return { ...n, props: pick(n.props, VISIBLE[n.label]!) };
  }

  private async all(nodes: GraphNode[]): Promise<GraphNode[]> {
    const out: GraphNode[] = [];
    for (const n of nodes) {
      const v = await this.visible(n);
      if (v) out.push(v);
    }
    return out;
  }

  private async hits(hits: Hit[]): Promise<Hit[]> {
    const out: Hit[] = [];
    for (const h of hits) {
      const v = await this.visible(h.node);
      if (v) out.push({ node: v, score: h.score });
    }
    return out;
  }

  ensureSchema(): Promise<void> {
    return Promise.reject(new Error('the client projection is read-only'));
  }
  async unitHashes(): Promise<Record<string, string>> {
    return this.inner.unitHashes();
  }
  replaceUnit(): Promise<UnitStats> {
    return Promise.reject(new Error('the client projection is read-only'));
  }
  needsEmbedding(): Promise<{ key: string; text: string }[]> {
    return Promise.reject(new Error('the client projection is read-only'));
  }
  setEmbeddings(): Promise<void> {
    return Promise.reject(new Error('the client projection is read-only'));
  }

  async embedding(label: EmbeddedLabel, key: string) {
    return (await this.node(label, key))
      ? this.inner.embedding(label, key)
      : null;
  }

  async node(label: Label, key: string): Promise<GraphNode | null> {
    return this.visible(await this.inner.node(label, key));
  }

  async find(label: Label, where?: Record<string, Scalar>) {
    if (!VISIBLE[label]) return [];
    return this.all(await this.inner.find(label, where));
  }

  async neighbours(
    from: NodeRef,
    type: EdgeType,
    direction: 'out' | 'in',
    where?: Record<string, Scalar>,
  ): Promise<Neighbour[]> {
    if (!(await this.node(from.label, from.key))) return [];
    const out: Neighbour[] = [];
    for (const n of await this.inner.neighbours(from, type, direction, where)) {
      const [a, b] =
        direction === 'out'
          ? [from.label, n.node.label]
          : [n.node.label, from.label];
      if (!edgeAllowed(type, a, b)) continue;
      const v = await this.visible(n.node);
      if (v) out.push({ edge: pick(n.edge, EDGE_PROPS), node: v });
    }
    return out;
  }

  async vectorSearch(label: EmbeddedLabel, vector: number[], k: number) {
    if (!VISIBLE[label]) return [];
    return this.hits(await this.inner.vectorSearch(label, vector, k));
  }

  async fulltextSearch(label: EmbeddedLabel, text: string, k: number) {
    if (!VISIBLE[label]) return [];
    return this.hits(await this.inner.fulltextSearch(label, text, k));
  }

  async counts(): Promise<Record<string, number>> {
    return {};
  }

  close(): Promise<void> {
    return this.inner.close();
  }
}
