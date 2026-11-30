// An in-memory GraphStore: the reference the contract tests pin down, and the
// store the unit and end-to-end tests use. Not for production: nothing persists.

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
import {
  cosineScore,
  type GraphStore,
  queryWords,
  type UnitStats,
} from './store.js';

interface StoredNode {
  label: Label;
  key: string;
  props: Props;
  units: Set<string>;
  embedding?: { model: string; hash: string; vector: number[] };
}

interface StoredEdge {
  type: EdgeType;
  from: string;
  to: string;
  props: Props;
  unit: string;
}

const id = (r: NodeRef) => `${r.label}\0${r.key}`;

export class MemoryStore implements GraphStore {
  readonly name = 'memory';
  private nodes = new Map<string, StoredNode>();
  private edges: StoredEdge[] = [];
  private hashes: Record<string, string> = {};
  dimensions: number | null = null;

  async ensureSchema(spec: { dimensions: number }): Promise<void> {
    this.dimensions = spec.dimensions;
  }

  async unitHashes(): Promise<Record<string, string>> {
    return { ...this.hashes };
  }

  async replaceUnit(
    unit: string,
    batch: GraphBatch,
    hash: string,
  ): Promise<UnitStats> {
    const wanted = new Set(batch.nodes.map(id));
    this.edges = this.edges.filter((e) => e.unit !== unit);
    let deleted = 0;
    for (const [k, n] of this.nodes) {
      if (!n.units.has(unit) || wanted.has(k)) continue;
      n.units.delete(unit);
      if (!n.units.size) {
        this.nodes.delete(k);
        deleted++;
      }
    }
    for (const rec of batch.nodes) {
      const k = id(rec);
      const n = this.nodes.get(k);
      if (n) {
        n.units.add(unit);
        Object.assign(n.props, rec.props);
      } else
        this.nodes.set(k, {
          label: rec.label,
          key: rec.key,
          props: { ...rec.props },
          units: new Set([unit]),
        });
    }
    // Edges whose ends lost every unit cannot exist; drop any left over.
    this.edges = this.edges.filter(
      (e) => this.nodes.has(e.from) && this.nodes.has(e.to),
    );
    for (const e of batch.edges)
      this.edges.push({
        type: e.type,
        from: id(e.from),
        to: id(e.to),
        props: { ...e.props },
        unit,
      });
    this.hashes[unit] = hash;
    return { nodes: batch.nodes.length, edges: batch.edges.length, deleted };
  }

  async needsEmbedding(label: EmbeddedLabel, model: string) {
    const out: { key: string; text: string }[] = [];
    for (const n of this.nodes.values()) {
      const text = n.props.text;
      if (n.label !== label || typeof text !== 'string' || !text) continue;
      if (
        n.embedding?.model === model &&
        n.embedding.hash === String(n.props.text_hash)
      )
        continue;
      out.push({ key: n.key, text });
    }
    return out.sort((a, b) => (a.key < b.key ? -1 : 1));
  }

  async setEmbeddings(
    label: EmbeddedLabel,
    model: string,
    rows: { key: string; vector: number[] }[],
  ): Promise<void> {
    for (const r of rows) {
      const n = this.nodes.get(id({ label, key: r.key }));
      if (n)
        n.embedding = {
          model,
          hash: String(n.props.text_hash),
          vector: r.vector,
        };
    }
  }

  async embedding(label: EmbeddedLabel, key: string) {
    const v = this.nodes.get(id({ label, key }))?.embedding?.vector;
    return v ? [...v] : null;
  }

  private view(n: StoredNode): GraphNode {
    return {
      label: n.label,
      key: n.key,
      props: structuredClone(n.props),
      units: [...n.units].sort(),
    };
  }

  async node(label: Label, key: string): Promise<GraphNode | null> {
    const n = this.nodes.get(id({ label, key }));
    return n ? this.view(n) : null;
  }

  async find(
    label: Label,
    where: Record<string, Scalar> = {},
  ): Promise<GraphNode[]> {
    return [...this.nodes.values()]
      .filter(
        (n) =>
          n.label === label &&
          Object.entries(where).every(([k, v]) => n.props[k] === v),
      )
      .map((n) => this.view(n))
      .sort((a, b) => (a.key < b.key ? -1 : 1));
  }

  async neighbours(
    from: NodeRef,
    type: EdgeType,
    direction: 'out' | 'in',
    where: Record<string, Scalar> = {},
  ): Promise<Neighbour[]> {
    const me = id(from);
    const out: Neighbour[] = [];
    for (const e of this.edges) {
      if (e.type !== type) continue;
      if ((direction === 'out' ? e.from : e.to) !== me) continue;
      if (!Object.entries(where).every(([k, v]) => e.props[k] === v)) continue;
      const other = this.nodes.get(direction === 'out' ? e.to : e.from);
      if (other) out.push({ edge: { ...e.props }, node: this.view(other) });
    }
    return out;
  }

  async vectorSearch(
    label: EmbeddedLabel,
    vector: number[],
    k: number,
  ): Promise<Hit[]> {
    const hits: Hit[] = [];
    for (const n of this.nodes.values()) {
      if (n.label !== label || !n.embedding) continue;
      if (n.embedding.vector.length !== vector.length) continue;
      hits.push({
        node: this.view(n),
        score: cosineScore(n.embedding.vector, vector),
      });
    }
    return hits.sort((a, b) => b.score - a.score).slice(0, k);
  }

  async fulltextSearch(
    label: EmbeddedLabel,
    text: string,
    k: number,
  ): Promise<Hit[]> {
    const words = queryWords(text);
    if (!words.length) return [];
    const docs = [...this.nodes.values()].filter(
      (n) => n.label === label && typeof n.props.text === 'string',
    );
    const tokens = new Map(
      docs.map((d) => [
        d,
        new Set(queryWords(`${d.props.text} ${d.props.words ?? ''}`)),
      ]),
    );
    const idf = (w: string) =>
      Math.log(
        1 +
          docs.length / (1 + docs.filter((d) => tokens.get(d)!.has(w)).length),
      );
    const hits: Hit[] = [];
    for (const d of docs) {
      const score = words
        .filter((w) => tokens.get(d)!.has(w))
        .reduce((s, w) => s + idf(w), 0);
      if (score > 0) hits.push({ node: this.view(d), score });
    }
    return hits.sort((a, b) => b.score - a.score).slice(0, k);
  }

  async counts(): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const n of this.nodes.values()) out[n.label] = (out[n.label] ?? 0) + 1;
    return out;
  }

  async close(): Promise<void> {}
}
