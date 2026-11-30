import {
  Ajv2020,
  type ErrorObject,
  type ValidateFunction,
} from 'ajv/dist/2020.js';
import changes from '../schemas/changes.schema.json' with { type: 'json' };
import commits from '../schemas/commits.schema.json' with { type: 'json' };
import config from '../schemas/config.schema.json' with { type: 'json' };
import delta from '../schemas/delta.schema.json' with { type: 'json' };
import deltaVerify from '../schemas/delta-verify.schema.json' with { type: 'json' };
import evidence from '../schemas/evidence.schema.json' with { type: 'json' };
import idsEndpoints from '../schemas/ids-endpoints.schema.json' with { type: 'json' };
import idsScenarios from '../schemas/ids-scenarios.schema.json' with { type: 'json' };
import inventory from '../schemas/inventory.schema.json' with { type: 'json' };
import issues from '../schemas/issues.schema.json' with { type: 'json' };
import join from '../schemas/join.schema.json' with { type: 'json' };
import ledger from '../schemas/ledger.schema.json' with { type: 'json' };
import manifest from '../schemas/manifest.schema.json' with { type: 'json' };
import matches from '../schemas/matches.schema.json' with { type: 'json' };
import pullRequests from '../schemas/pull-requests.schema.json' with { type: 'json' };
import runConfig from '../schemas/run-config.schema.json' with { type: 'json' };
import scenarios from '../schemas/scenarios.schema.json' with { type: 'json' };
import taxonomy from '../schemas/taxonomy.schema.json' with { type: 'json' };
import ticketLinks from '../schemas/ticket-links.schema.json' with { type: 'json' };
import verify from '../schemas/verify.schema.json' with { type: 'json' };

export const SCHEMAS = {
  changes,
  commits,
  config,
  delta,
  'delta-verify': deltaVerify,
  evidence,
  'ids-endpoints': idsEndpoints,
  'ids-scenarios': idsScenarios,
  inventory,
  issues,
  join,
  ledger,
  manifest,
  matches,
  'pull-requests': pullRequests,
  'run-config': runConfig,
  scenarios,
  taxonomy,
  'ticket-links': ticketLinks,
  verify,
} as const;

export type SchemaName = keyof typeof SCHEMAS;

const ajv = new Ajv2020({ allErrors: true, strict: true });
const compiled = new Map<SchemaName, ValidateFunction>();

function validator(name: SchemaName): ValidateFunction {
  let fn = compiled.get(name);
  if (!fn) {
    fn = ajv.compile(SCHEMAS[name]);
    compiled.set(name, fn);
  }
  return fn;
}

function describe(err: ErrorObject): string {
  const where = err.instancePath || '(root)';
  if (err.keyword === 'additionalProperties') {
    return `${where}: unexpected field "${(err.params as { additionalProperty: string }).additionalProperty}"`;
  }
  if (err.keyword === 'enum') {
    return `${where}: must be one of ${(err.params as { allowedValues: unknown[] }).allowedValues.join(', ')}`;
  }
  return `${where}: ${err.message}`;
}

/** Validate data against a named schema; returns human-readable problems, empty when valid. */
export function validate(name: SchemaName, data: unknown): string[] {
  const fn = validator(name);
  if (fn(data)) return [];
  return (fn.errors ?? []).map(describe);
}
