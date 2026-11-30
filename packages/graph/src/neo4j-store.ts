// The Neo4j adapter: the only file with Cypher in it (D25). Labels and edge
// types cannot be query parameters, so every one is checked against the
// model's fixed lists before it is written into a query.

import neo4j, { type Driver, type Node as NeoNode } from 'neo4j-driver';
import { UserError } from '@graph-rag-kit/tools/lib';
import {
  EDGE_TYPES,
  EMBEDDED,
  type EdgeRec,
  type EdgeType,
  type EmbeddedLabel,
  type GraphBatch,
  type GraphNode,
  type Hit,
  isEdgeType,
  isLabel,
  type Label,
  LABELS,
  type Neighbour,
  type NodeRef,
  type Props,
  type Scalar,
} from './model.js';
import { type GraphStore, queryWords, type UnitStats } from './store.js';

const UNIT = '_KitUnit';
const CHUNK = 1000;
/** Properties the adapter keeps on nodes and edges for itself. */
const INTERNAL = new Set([
  'key',
  'units',
  'unit',
  'embedding',
  'embedding_model',
  'embedding_hash',
]);

function label(l: string): Label {
  if (!isLabel(l)) throw new Error(`not a graph label: ${l}`);
  return l;
}
function edgeType(t: string): EdgeType {
  if (!isEdgeType(t)) throw new Error(`not a graph edge type: ${t}`);
  return t;
}
const vectorIndex = (l: EmbeddedLabel) => `${label(l)}_embedding`;
const textIndex = (l: EmbeddedLabel) => `${label(l)}_text`;

function chunks<T>(rows: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += CHUNK)
    out.push(rows.slice(i, i + CHUNK));
  return out;
}

function clean(props: Record<string, unknown>): Props {
  const out: Props = {};
  for (const [k, v] of Object.entries(props))
    if (!INTERNAL.has(k)) out[k] = v as Props[string];
  return out;
}

function view(n: NeoNode): GraphNode {
  const props = n.properties as Record<string, unknown>;
  return {
    label: label(n.labels[0]),
    key: String(props.key),
    props: clean(props),
    units: [...((props.units as string[]) ?? [])].sort(),
  };
}

export interface Neo4jSettings {
  uri: string;
  user: string;
  password: string;
  database?: string;
}

export function neo4jSettingsFromEnv(env: NodeJS.ProcessEnv): Neo4jSettings {
  const missing = ['NEO4J_URI', 'NEO4J_USER', 'NEO4J_PASSWORD'].filter(
    (k) => !env[k],
  );
  if (missing.length)
    throw new UserError(
      `${missing.join(', ')} not set; the graph store needs them (see .env.example)`,
    );
  return {
    uri: env.NEO4J_URI!,
    user: env.NEO4J_USER!,
    password: env.NEO4J_PASSWORD!,
    database: env.NEO4J_DATABASE || undefined,
  };
}

export class Neo4jStore implements GraphStore {
  readonly name = 'neo4j';
  private readonly driver: Driver;
  private readonly database: string | undefined;

  constructor(settings: Neo4jSettings) {
    this.driver = neo4j.driver(
      settings.uri,
      neo4j.auth.basic(settings.user, settings.password),
      { disableLosslessIntegers: true },
    );
    this.database = settings.database;
  }

  private async run(cypher: string, params: Record<string, unknown> = {}) {
    const result = await this.driver.executeQuery(cypher, params, {
      database: this.database,
    });
    return result.records;
  }

  /** Fails with the server's own message when Neo4j cannot be reached. */
  async ping(): Promise<string> {
    const info = await this.driver.getServerInfo({ database: this.database });
    return `${info.agent ?? 'neo4j'} at ${info.address}`;
  }

  async ensureSchema(spec: { dimensions: number }): Promise<void> {
    const dims = Math.trunc(spec.dimensions);
    if (!(dims > 0)) throw new Error('dimensions must be a positive integer');
    for (const l of LABELS)
      await this.run(
        `CREATE CONSTRAINT ${l}_key IF NOT EXISTS FOR (n:${l}) REQUIRE n.key IS UNIQUE`,
      );
    await this.run(
      `CREATE CONSTRAINT ${UNIT}_name IF NOT EXISTS FOR (n:${UNIT}) REQUIRE n.name IS UNIQUE`,
    );
    for (const t of EDGE_TYPES)
      await this.run(
        `CREATE INDEX ${t}_unit IF NOT EXISTS FOR ()-[r:${t}]-() ON (r.unit)`,
      );
    for (const l of EMBEDDED) {
      const text = await this.run(
        `SHOW FULLTEXT INDEXES YIELD name, properties WHERE name = $name RETURN properties`,
        { name: textIndex(l) },
      );
      const props = (text[0]?.get('properties') as string[] | undefined) ?? [];
      if (text.length && props.join(',') !== 'text,words')
        await this.run(`DROP INDEX ${textIndex(l)}`);
      await this.run(
        `CREATE FULLTEXT INDEX ${textIndex(l)} IF NOT EXISTS FOR (n:${l}) ON EACH [n.text, n.words]`,
      );
      const existing = await this.run(
        `SHOW VECTOR INDEXES YIELD name, options WHERE name = $name RETURN options`,
        { name: vectorIndex(l) },
      );
      const was = (
        existing[0]?.get('options') as
          { indexConfig?: Record<string, unknown> } | undefined
      )?.indexConfig?.['vector.dimensions'];
      if (existing.length && Number(was) !== dims)
        await this.run(`DROP INDEX ${vectorIndex(l)}`);
      await this.run(
        `CREATE VECTOR INDEX ${vectorIndex(l)} IF NOT EXISTS FOR (n:${l}) ON n.embedding ` +
          `OPTIONS { indexConfig: { \`vector.dimensions\`: ${dims}, \`vector.similarity_function\`: 'cosine' } }`,
      );
    }
    await this.run('CALL db.awaitIndexes(300)');
  }

  async unitHashes(): Promise<Record<string, string>> {
    const rows = await this.run(
      `MATCH (u:${UNIT}) RETURN u.name AS name, u.hash AS hash`,
    );
    return Object.fromEntries(
      rows.map((r) => [r.get('name') as string, r.get('hash') as string]),
    );
  }

  async replaceUnit(
    unit: string,
    batch: GraphBatch,
    hash: string,
  ): Promise<UnitStats> {
    const session = this.driver.session({ database: this.database });
    try {
      return await session.executeWrite(async (tx) => {
        for (const t of EDGE_TYPES)
          await tx.run(`MATCH ()-[r:${t} {unit: $unit}]->() DELETE r`, {
            unit,
          });
        const keys = new Map<Label, string[]>();
        for (const n of batch.nodes)
          keys.set(n.label, [...(keys.get(n.label) ?? []), n.key]);
        let deleted = 0;
        for (const l of LABELS) {
          const res = await tx.run(
            `MATCH (n:${l}) WHERE $unit IN n.units AND NOT n.key IN $keys
             SET n.units = [u IN n.units WHERE u <> $unit]
             WITH n WHERE size(n.units) = 0
             DETACH DELETE n
             RETURN count(*) AS deleted`,
            { unit, keys: keys.get(l) ?? [] },
          );
          deleted += Number(res.records[0]?.get('deleted') ?? 0);
        }
        for (const l of LABELS) {
          const rows = batch.nodes
            .filter((n) => n.label === l)
            .map((n) => ({ key: n.key, props: n.props }));
          for (const part of chunks(rows))
            await tx.run(
              `UNWIND $rows AS row
               MERGE (n:${label(l)} {key: row.key})
               ON CREATE SET n.units = []
               SET n += row.props
               SET n.units = CASE WHEN $unit IN n.units THEN n.units ELSE n.units + $unit END`,
              { rows: part, unit },
            );
        }
        const groups = new Map<string, EdgeRec[]>();
        for (const e of batch.edges) {
          const g = `${e.type}\0${e.from.label}\0${e.to.label}`;
          groups.set(g, [...(groups.get(g) ?? []), e]);
        }
        for (const [g, edges] of groups) {
          const [t, fromLabel, toLabel] = g.split('\0');
          const rows = edges.map((e) => ({
            from: e.from.key,
            to: e.to.key,
            props: e.props,
          }));
          for (const part of chunks(rows))
            await tx.run(
              `UNWIND $rows AS row
               MATCH (a:${label(fromLabel)} {key: row.from})
               MATCH (b:${label(toLabel)} {key: row.to})
               CREATE (a)-[r:${edgeType(t)}]->(b)
               SET r = row.props, r.unit = $unit`,
              { rows: part, unit },
            );
        }
        await tx.run(`MERGE (u:${UNIT} {name: $unit}) SET u.hash = $hash`, {
          unit,
          hash,
        });
        return {
          nodes: batch.nodes.length,
          edges: batch.edges.length,
          deleted,
        };
      });
    } finally {
      await session.close();
    }
  }

  async needsEmbedding(l: EmbeddedLabel, model: string) {
    const rows = await this.run(
      `MATCH (n:${label(l)})
       WHERE n.text IS NOT NULL AND n.text <> ''
         AND (n.embedding_model IS NULL OR n.embedding_model <> $model
              OR coalesce(n.embedding_hash, '') <> coalesce(n.text_hash, ''))
       RETURN n.key AS key, n.text AS text ORDER BY key`,
      { model },
    );
    return rows.map((r) => ({
      key: r.get('key') as string,
      text: r.get('text') as string,
    }));
  }

  async setEmbeddings(
    l: EmbeddedLabel,
    model: string,
    rows: { key: string; vector: number[] }[],
  ): Promise<void> {
    for (const part of chunks(rows))
      await this.run(
        `UNWIND $rows AS row
         MATCH (n:${label(l)} {key: row.key})
         SET n.embedding = row.vector, n.embedding_model = $model,
             n.embedding_hash = coalesce(n.text_hash, '')`,
        { rows: part, model },
      );
  }

  async embedding(l: EmbeddedLabel, key: string): Promise<number[] | null> {
    const rows = await this.run(
      `MATCH (n:${label(l)} {key: $key}) RETURN n.embedding AS v`,
      { key },
    );
    const v = rows[0]?.get('v') as number[] | null | undefined;
    return v ? v.map(Number) : null;
  }

  async node(l: Label, key: string): Promise<GraphNode | null> {
    const rows = await this.run(`MATCH (n:${label(l)} {key: $key}) RETURN n`, {
      key,
    });
    return rows.length ? view(rows[0].get('n')) : null;
  }

  async find(
    l: Label,
    where: Record<string, Scalar> = {},
  ): Promise<GraphNode[]> {
    const rows = await this.run(
      `MATCH (n:${label(l)})
       WHERE all(k IN keys($where) WHERE n[k] = $where[k])
       RETURN n ORDER BY n.key`,
      { where },
    );
    return rows.map((r) => view(r.get('n')));
  }

  async neighbours(
    from: NodeRef,
    type: EdgeType,
    direction: 'out' | 'in',
    where: Record<string, Scalar> = {},
  ): Promise<Neighbour[]> {
    const pattern =
      direction === 'out'
        ? `(a:${label(from.label)} {key: $key})-[r:${edgeType(type)}]->(b)`
        : `(a:${label(from.label)} {key: $key})<-[r:${edgeType(type)}]-(b)`;
    const rows = await this.run(
      `MATCH ${pattern}
       WHERE all(k IN keys($where) WHERE r[k] = $where[k])
       RETURN properties(r) AS edge, b`,
      { key: from.key, where },
    );
    return rows.map((r) => ({
      edge: clean(r.get('edge') as Record<string, unknown>),
      node: view(r.get('b')),
    }));
  }

  async vectorSearch(
    l: EmbeddedLabel,
    vector: number[],
    k: number,
  ): Promise<Hit[]> {
    const rows = await this.run(
      `CALL db.index.vector.queryNodes($index, $k, $vector) YIELD node, score
       RETURN node, score`,
      { index: vectorIndex(l), k: neo4j.int(k), vector },
    );
    return rows.map((r) => ({
      node: view(r.get('node')),
      score: Number(r.get('score')),
    }));
  }

  async fulltextSearch(
    l: EmbeddedLabel,
    text: string,
    k: number,
  ): Promise<Hit[]> {
    const words = queryWords(text);
    if (!words.length) return [];
    const rows = await this.run(
      `CALL db.index.fulltext.queryNodes($index, $q, {limit: $k}) YIELD node, score
       RETURN node, score`,
      { index: textIndex(l), q: words.join(' OR '), k: neo4j.int(k) },
    );
    return rows.map((r) => ({
      node: view(r.get('node')),
      score: Number(r.get('score')),
    }));
  }

  async counts(): Promise<Record<string, number>> {
    const rows = await this.run(
      `MATCH (n) WHERE NOT n:${UNIT} RETURN labels(n)[0] AS label, count(*) AS c`,
    );
    return Object.fromEntries(
      rows.map((r) => [r.get('label') as string, Number(r.get('c'))]),
    );
  }

  /** Remove everything the kit loaded. Tests use it; nothing else does. */
  async clear(): Promise<void> {
    await this.run('MATCH (n) DETACH DELETE n');
  }

  async close(): Promise<void> {
    await this.driver.close();
  }
}
