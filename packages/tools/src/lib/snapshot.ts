// Loading the files of one snapshot, with schema validation, so every command
// works from checked data.

import { exists, listFiles, readJson, readYaml, UserError } from './io.js';
import type { Paths } from './paths.js';
import { type SchemaName, validate } from './schemas.js';
import type {
  Config,
  EndpointIdRow,
  Evidence,
  Inventory,
  Ledger,
  Manifest,
  RunConfig,
  ScenarioFile,
  ScenarioIdRow,
  Taxonomy,
  VerifyFile,
} from './types.js';

export function loadChecked<T>(
  path: string,
  schema: SchemaName,
  yaml = false,
): T {
  if (!exists(path)) throw new UserError(`${path} not found`);
  const data = yaml ? readYaml<T>(path) : readJson<T>(path);
  const problems = validate(schema, data);
  if (problems.length)
    throw new UserError(
      `${path} does not match its schema:\n  ${problems.join('\n  ')}`,
    );
  return data;
}

export function loadOptional<T>(
  path: string,
  schema: SchemaName,
  yaml = false,
): T | null {
  return exists(path) ? loadChecked<T>(path, schema, yaml) : null;
}

export const loadManifest = (p: Paths, s: string) =>
  loadChecked<Manifest>(p.manifest(s), 'manifest');
export const loadLedger = (p: Paths, s: string) =>
  loadChecked<Ledger>(p.ledger(s), 'ledger');
export const loadRunConfig = (p: Paths, s: string) =>
  loadChecked<RunConfig>(p.runConfig(s), 'run-config');
export const loadTaxonomy = (p: Paths, s: string) =>
  loadChecked<Taxonomy>(p.taxonomy(s), 'taxonomy', true);

export function loadEndpointIds(p: Paths): EndpointIdRow[] {
  return (
    loadOptional<{ endpoints: EndpointIdRow[] }>(
      p.idsEndpoints,
      'ids-endpoints',
    )?.endpoints ?? []
  );
}

export function loadScenarioIds(p: Paths): ScenarioIdRow[] {
  return (
    loadOptional<{ scenarios: ScenarioIdRow[] }>(
      p.idsScenarios,
      'ids-scenarios',
    )?.scenarios ?? []
  );
}

/** Inventories of every repo in the snapshot that has one. */
export function loadInventories(
  p: Paths,
  config: Config,
  snapshot: string,
): Inventory[] {
  const out: Inventory[] = [];
  for (const repo of config.repos) {
    const inv = loadOptional<Inventory>(
      p.inventory(snapshot, repo.id),
      'inventory',
    );
    if (inv) out.push(inv);
  }
  return out;
}

export interface EndpointRef {
  repo: string;
  endpoint: NonNullable<Inventory['endpoints']>[number] & { id: string };
}

/** All endpoints of a snapshot by id. Fails if any endpoint has no id yet. */
export function endpointsById(
  inventories: Inventory[],
): Map<string, EndpointRef> {
  const map = new Map<string, EndpointRef>();
  for (const inv of inventories) {
    for (const e of inv.endpoints ?? []) {
      if (!e.id)
        throw new UserError(
          `inventory ${inv.repo}: endpoints have no ids; run assign-endpoint-ids`,
        );
      map.set(e.id, { repo: inv.repo, endpoint: e as EndpointRef['endpoint'] });
    }
  }
  return map;
}

export function loadEvidence(
  p: Paths,
  snapshot: string,
  id: string,
): Evidence[] {
  const out: Evidence[] = [];
  for (const side of ['backend', 'frontend'] as const) {
    const ev = loadOptional<Evidence>(
      p.evidence(snapshot, id, side),
      'evidence',
    );
    if (ev) out.push(ev);
  }
  return out;
}

export const loadScenarios = (p: Paths, s: string, id: string) =>
  loadOptional<ScenarioFile>(p.scenarios(s, id), 'scenarios');
export const loadVerify = (p: Paths, s: string, id: string) =>
  loadOptional<VerifyFile>(p.verify(s, id), 'verify');

/** Endpoint ids that have any file under data/<kind>/ for a snapshot. */
export function dataIds(
  p: Paths,
  snapshot: string,
  kind: 'evidence' | 'scenarios' | 'verify',
): string[] {
  const ids = new Set<string>();
  for (const f of listFiles(`${p.dataDir(snapshot)}/${kind}`)) {
    const m = f.match(/^(EP-\d+)\./);
    if (m) ids.add(m[1]);
  }
  return [...ids].sort();
}

/** "area.capability" for every endpoint in the taxonomy. */
export function capabilityOf(taxonomy: Taxonomy): Map<string, string> {
  const map = new Map<string, string>();
  for (const area of taxonomy.areas) {
    for (const cap of area.capabilities) {
      for (const id of cap.endpoint_ids)
        map.set(id, `${area.slug}.${cap.slug}`);
    }
  }
  return map;
}
