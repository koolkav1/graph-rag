// The graph's vocabulary: node labels, edge types and the shape of a load
// batch. Every node has a `key`; the store keeps `units`, the load units that
// reference it. Every edge belongs to the unit that wrote it.

export const LABELS = [
  'Snapshot',
  'Repo',
  'Endpoint',
  'Scenario',
  'ScenarioVersion',
  'Ticket',
  'Client',
  'Commit',
  'PullRequest',
  'Area',
  'Capability',
  'Symbol',
  'DbObject',
  'Route',
  'Component',
  'Evidence',
  'Change',
] as const;
export type Label = (typeof LABELS)[number];

export const EDGE_TYPES = [
  'FOLLOWS',
  'IN_REPO',
  'OF_ENDPOINT',
  'REQUESTED_BY',
  'FIXED_IN',
  'AFFECTS',
  'LINKS',
  'IN',
  'PART_OF',
  'REFERENCES',
  'IMPLEMENTS',
  'PINS',
  'BELONGS_TO',
  'IMPLEMENTED_BY',
  'CALLS',
  'USES',
  'READS',
  'WRITES',
  'EXECUTES',
  'RENDERS',
  'HAS',
  'ON_SCREEN',
  'INTENDED_BY',
  'CITES',
  'INTRODUCED_IN',
  'CHANGED_IN',
  'REMOVED_IN',
  'ADDS',
  'CHANGES',
  'REMOVES',
  'TOUCHED',
  'MISMATCH',
  'NO_CODE_IN',
  'MADE_OF',
  'FOR',
] as const;
export type EdgeType = (typeof EDGE_TYPES)[number];

/** Labels with a `text` property, a vector index and a full-text index. */
export const EMBEDDED = ['ScenarioVersion', 'Ticket'] as const;
export type EmbeddedLabel = (typeof EMBEDDED)[number];

export type Scalar = string | number | boolean | null;
/** Property values a graph store can hold: no nested objects. */
export type Value = Scalar | string[] | number[];
export type Props = Record<string, Value>;

export interface NodeRef {
  label: Label;
  key: string;
}

export interface NodeRec extends NodeRef {
  props: Props;
}

export interface EdgeRec {
  type: EdgeType;
  from: NodeRef;
  to: NodeRef;
  props: Props;
}

/** Everything one load unit puts in the graph. */
export interface GraphBatch {
  nodes: NodeRec[];
  edges: EdgeRec[];
}

/** A node as the store returns it. */
export interface GraphNode extends NodeRef {
  props: Props;
  /** Load units that reference the node: "global" and snapshot labels. */
  units: string[];
}

export interface Neighbour {
  edge: Props;
  node: GraphNode;
}

export interface Hit {
  node: GraphNode;
  /** Higher is closer. Vector scores are in [0, 1]. */
  score: number;
}

export const isLabel = (s: string): s is Label =>
  (LABELS as readonly string[]).includes(s);
export const isEdgeType = (s: string): s is EdgeType =>
  (EDGE_TYPES as readonly string[]).includes(s);

/** Collects a unit's nodes and edges; every edge's ends become nodes of the unit too. */
export class BatchBuilder {
  private readonly nodes = new Map<string, NodeRec>();
  private readonly edges: EdgeRec[] = [];
  private readonly edgeKeys = new Set<string>();

  constructor(private readonly edgeDefaults: Props = {}) {}

  node(label: Label, key: string, props: Props = {}): NodeRef {
    const id = `${label}\0${key}`;
    const existing = this.nodes.get(id);
    if (existing) Object.assign(existing.props, props);
    else this.nodes.set(id, { label, key, props: { ...props } });
    return { label, key };
  }

  edge(type: EdgeType, from: NodeRef, to: NodeRef, props: Props = {}): void {
    this.node(from.label, from.key);
    this.node(to.label, to.key);
    const all = { ...this.edgeDefaults, ...props };
    const id = JSON.stringify([type, from, to, all]);
    if (this.edgeKeys.has(id)) return;
    this.edgeKeys.add(id);
    this.edges.push({ type, from, to, props: all });
  }

  build(): GraphBatch {
    const byKey = (a: NodeRef, b: NodeRef) =>
      a.label === b.label
        ? a.key < b.key
          ? -1
          : a.key > b.key
            ? 1
            : 0
        : a.label < b.label
          ? -1
          : 1;
    return {
      nodes: [...this.nodes.values()].sort(byKey),
      edges: this.edges,
    };
  }
}
