// kit-graph load: put the capabilities repo's records into the graph store.
// Idempotent and incremental per unit: a unit whose input files, loader
// version, embedding text and projection are unchanged is skipped; a changed
// unit is replaced as a whole, and only new or changed text is embedded.

import { createHash } from 'node:crypto';
import {
  type ClientProjection,
  type Config,
  graphLoadedPath,
  type GraphLoaded,
  graphUnits,
  Paths,
  writeJson,
} from '@graph-rag-kit/tools/lib';
import { buildUnit, type EmbedText, LOADER_VERSION } from './build.js';
import { EMBEDDED } from './model.js';
import { projectBatch } from './projection.js';
import type { EmbeddingProvider } from './providers.js';
import type { GraphStore } from './store.js';

export interface LoadOptions {
  store: GraphStore;
  embedder: EmbeddingProvider;
  embedText: EmbedText;
  /** Set to load the client projection only, into a database of its own. */
  projection: ClientProjection | null;
  force?: boolean;
  log?: (line: string) => void;
}

export interface LoadResult {
  loaded: GraphLoaded;
  replaced: string[];
  skipped: string[];
  removed: string[];
  embedded: number;
  warnings: string[];
}

/** What a unit's stored hash covers besides its files. */
function salt(o: LoadOptions): string {
  return JSON.stringify([
    LOADER_VERSION,
    o.embedText,
    o.projection
      ? createHash('sha256').update(JSON.stringify(o.projection)).digest('hex')
      : null,
  ]);
}

const storedHash = (inputHash: string, s: string) =>
  `sha256:${createHash('sha256').update(`${inputHash}\0${s}`).digest('hex')}`;

const REMOVED = 'removed';

export async function loadGraph(
  paths: Paths,
  config: Config,
  o: LoadOptions,
): Promise<LoadResult> {
  const log = o.log ?? (() => undefined);
  const units = graphUnits(paths, config);
  const [probe] = await o.embedder.embed(['dimension probe']);
  if (!probe?.length)
    throw new Error(`${o.embedder.id} returned an empty embedding`);
  await o.store.ensureSchema({ dimensions: probe.length });

  const before = await o.store.unitHashes();
  const s = salt(o);
  const replaced: string[] = [];
  const skipped: string[] = [];
  const warnings: string[] = [];
  for (const u of units) {
    const hash = storedHash(u.hash, s);
    if (!o.force && before[u.unit] === hash) {
      skipped.push(u.unit);
      log(`${u.unit}: unchanged, skipped`);
      continue;
    }
    const built = buildUnit(paths, config, u.unit, o.embedText);
    warnings.push(...built.warnings.map((w) => `${u.unit}: ${w}`));
    const batch = o.projection
      ? projectBatch(built.batch, o.projection)
      : built.batch;
    const stats = await o.store.replaceUnit(u.unit, batch, hash);
    replaced.push(u.unit);
    log(
      `${u.unit}: ${stats.nodes} nodes, ${stats.edges} edges, ${stats.deleted} deleted`,
    );
  }
  // Units loaded before that the repo no longer has (a snapshot dropped from config).
  const removed: string[] = [];
  for (const [unit, hash] of Object.entries(before)) {
    if (hash === REMOVED || units.some((u) => u.unit === unit)) continue;
    await o.store.replaceUnit(unit, { nodes: [], edges: [] }, REMOVED);
    removed.push(unit);
    log(`${unit}: no longer in the repo, removed`);
  }

  let embedded = 0;
  for (const label of EMBEDDED) {
    const todo = await o.store.needsEmbedding(label, o.embedder.id);
    if (!todo.length) continue;
    const vectors = await o.embedder.embed(todo.map((t) => t.text));
    for (const v of vectors)
      if (v.length !== probe.length)
        throw new Error(
          `${o.embedder.id} returned ${v.length} dimensions, expected ${probe.length}`,
        );
    await o.store.setEmbeddings(
      label,
      o.embedder.id,
      todo.map((t, i) => ({ key: t.key, vector: vectors[i] })),
    );
    embedded += todo.length;
    log(`embedded ${todo.length} ${label} texts with ${o.embedder.id}`);
  }

  const counts = await o.store.counts();
  const loaded: GraphLoaded = {
    loader: LOADER_VERSION,
    store: o.store.name,
    projection: o.projection ? 'client' : 'internal',
    embedding: {
      id: o.embedder.id,
      dimensions: probe.length,
      text: o.embedText,
    },
    units: Object.fromEntries(units.map((u) => [u.unit, u.hash])),
    counts: Object.fromEntries(
      Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : 1)),
    ),
  };
  writeJson(
    o.projection
      ? graphLoadedPath(paths).replace(/\.json$/, '.client.json')
      : graphLoadedPath(paths),
    loaded,
  );
  return { loaded, replaced, skipped, removed, embedded, warnings };
}
