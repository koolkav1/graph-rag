// Which files feed each graph load unit, and their hash. kit-graph load uses
// this to skip units whose inputs did not change; kit-tools status uses it to
// tell whether graph/loaded.json is current. The graph is loaded from these
// records only, never from prose (D25).

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { exists, listFiles, toJson } from './io.js';
import type { Paths } from './paths.js';
import { loadOptional } from './snapshot.js';
import type { Config, GraphLoaded, Inventory } from './types.js';

export const GLOBAL_UNIT = 'global';

export const graphLoadedPath = (p: Paths) =>
  join(p.root, 'graph', 'loaded.json');

/** Files under a directory of the repo, as repo-relative paths. */
function under(paths: Paths, dir: string, keep: (f: string) => boolean) {
  return listFiles(join(paths.root, dir))
    .filter(keep)
    .map((f) => `${dir}/${f}`);
}

/** A snapshot can be loaded once it has a manifest, a taxonomy and a ledger. */
export function loadableSnapshots(paths: Paths, config: Config): string[] {
  return config.snapshots
    .map((s) => s.label)
    .filter(
      (l) =>
        exists(paths.manifest(l)) &&
        exists(paths.taxonomy(l)) &&
        exists(paths.ledger(l)),
    );
}

/** Repo-relative input files of a unit ("global" or a snapshot label), sorted. */
export function unitInputs(paths: Paths, unit: string): string[] {
  const shared = [
    'capabilities.config.yaml',
    'ids/endpoints.json',
    'ids/scenarios.json',
  ];
  let files: string[];
  if (unit === GLOBAL_UNIT) {
    files = [
      ...shared,
      'jira/issues.json',
      ...under(paths, 'history', (f) => f.endsWith('.json')),
    ];
  } else {
    const dir = `snapshots/${unit}`;
    files = [
      ...shared,
      `${dir}/manifest.json`,
      `${dir}/capabilities.yaml`,
      `${dir}/ledger.json`,
      `${dir}/changelog.json`,
      ...under(paths, `${dir}/inventory`, (f) => f.endsWith('.json')),
      ...under(
        paths,
        `${dir}/data/scenarios`,
        (f) => f.endsWith('.json') && !f.endsWith('.second.json'),
      ),
      ...under(paths, `${dir}/data/evidence`, (f) => f.endsWith('.json')),
      // Phase 8: the contract the endpoints gain parameters and shapes from.
      `${dir}/contracts/openapi.yaml`,
      `${dir}/contracts/proto/index.json`,
      // ... and the database objects, from the data contract (D42).
      `${dir}/contracts/data.json`,
    ];
  }
  return [...new Set(files)].filter((f) => exists(join(paths.root, f))).sort();
}

const INVENTORY = /^snapshots\/[^/]+\/inventory\/(?!join\.json$)[^/]+\.json$/;

/**
 * A file's bytes as the graph sees them. The graph never loads an
 * inventory's type shapes or its database and runtime sections (it reads
 * the contracts instead), so an inventory is read without them: adding them
 * later (extract-types, extract-data) leaves the graph current. Without
 * them the file's own bytes are used, so hashes from before they existed
 * still hold.
 */
function graphBytes(root: string, f: string): Buffer | string {
  const bytes = readFileSync(join(root, f));
  if (!INVENTORY.test(f)) return bytes;
  // Anything that is not a well-formed inventory is hashed as it is: an
  // unreadable file must never stop status (validate reports it).
  try {
    const inv = JSON.parse(bytes.toString('utf8')) as Inventory;
    const endpoints = Array.isArray(inv?.endpoints) ? inv.endpoints : [];
    if (
      !inv ||
      typeof inv !== 'object' ||
      (!inv.types &&
        !inv.database &&
        !inv.runtime &&
        !endpoints.some((e) => e && e.params))
    )
      return bytes;
    delete inv.types;
    delete inv.database;
    delete inv.runtime;
    for (const e of endpoints) if (e) delete e.params;
    return toJson(inv);
  } catch {
    return bytes;
  }
}

/** sha256 over each file's path and bytes, in order (inventories without their type shapes, database and runtime). */
export function hashFiles(root: string, files: string[]): string {
  const hash = createHash('sha256');
  for (const f of files) {
    hash.update(f);
    hash.update('\0');
    hash.update(graphBytes(root, f));
    hash.update('\0');
  }
  return `sha256:${hash.digest('hex')}`;
}

export interface GraphUnit {
  unit: string;
  files: string[];
  hash: string;
}

/** The global unit, then every loadable snapshot in config order. */
export function graphUnits(paths: Paths, config: Config): GraphUnit[] {
  return [GLOBAL_UNIT, ...loadableSnapshots(paths, config)].map((unit) => {
    const files = unitInputs(paths, unit);
    return { unit, files, hash: hashFiles(paths.root, files) };
  });
}

/** What graph/loaded.json says against the files now: units never loaded, and units loaded from older files. */
export function graphState(
  paths: Paths,
  config: Config,
): { loaded: GraphLoaded | null; missing: string[]; stale: string[] } {
  const loaded = loadOptional<GraphLoaded>(
    graphLoadedPath(paths),
    'graph-loaded',
  );
  const missing: string[] = [];
  const stale: string[] = [];
  for (const u of graphUnits(paths, config)) {
    const was = loaded?.units[u.unit];
    if (!was) missing.push(u.unit);
    else if (was !== u.hash) stale.push(u.unit);
  }
  return { loaded, missing, stale };
}
