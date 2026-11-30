// The graph store interface (D25). The loader, the retriever and the MCP
// server use only this; all Cypher lives in the Neo4j adapter. Primitives are
// deliberately small, so a new adapter (Neptune, Cosmos DB, Spanner Graph) is a
// contained piece of work and retrieval logic is written once.

import type {
  EdgeType,
  EmbeddedLabel,
  GraphBatch,
  GraphNode,
  Hit,
  Label,
  Neighbour,
  NodeRef,
  Scalar,
} from './model.js';

export interface UnitStats {
  nodes: number;
  edges: number;
  /** Nodes no unit references any more, deleted by this load. */
  deleted: number;
}

export interface GraphStore {
  /** "neo4j", "memory", ... recorded in graph/loaded.json. */
  readonly name: string;

  /** Key constraints, and the vector and full-text indexes. A new dimension count rebuilds the vector indexes. */
  ensureSchema(spec: { dimensions: number }): Promise<void>;

  /** The input hash each unit was last loaded with. */
  unitHashes(): Promise<Record<string, string>>;

  /**
   * Make the graph hold exactly this batch for the unit, atomically: edges the
   * unit wrote before are replaced, nodes it no longer references lose the
   * unit, and nodes no unit references are deleted. Nodes it still references
   * keep their other properties, embeddings included.
   */
  replaceUnit(
    unit: string,
    batch: GraphBatch,
    hash: string,
  ): Promise<UnitStats>;

  /** Nodes with text whose embedding is missing, from another model, or from older text. */
  needsEmbedding(
    label: EmbeddedLabel,
    model: string,
  ): Promise<{ key: string; text: string }[]>;

  setEmbeddings(
    label: EmbeddedLabel,
    model: string,
    rows: { key: string; vector: number[] }[],
  ): Promise<void>;

  /** A node's stored vector, or null when it has none (from any model). */
  embedding(label: EmbeddedLabel, key: string): Promise<number[] | null>;

  node(label: Label, key: string): Promise<GraphNode | null>;

  /** Nodes of a label whose properties equal every value in `where`. */
  find(label: Label, where?: Record<string, Scalar>): Promise<GraphNode[]>;

  /** Nodes one edge away, with the edge's properties; `where` filters on edge properties. */
  neighbours(
    from: NodeRef,
    type: EdgeType,
    direction: 'out' | 'in',
    where?: Record<string, Scalar>,
  ): Promise<Neighbour[]>;

  vectorSearch(
    label: EmbeddedLabel,
    vector: number[],
    k: number,
  ): Promise<Hit[]>;

  fulltextSearch(label: EmbeddedLabel, text: string, k: number): Promise<Hit[]>;

  /** Nodes per label. */
  counts(): Promise<Record<string, number>>;

  close(): Promise<void>;
}

/** Words of a free-text query, for full-text search: letters and digits only, so no query syntax gets through. */
export function queryWords(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(
    (w) => w.length > 1,
  );
}

/** Cosine similarity mapped onto [0, 1], as Neo4j reports it. */
export function cosineScore(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (!na || !nb) return 0;
  return (1 + dot / Math.sqrt(na * nb)) / 2;
}
