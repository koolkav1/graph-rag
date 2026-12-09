import {
  Ajv2020,
  type ErrorObject,
  type ValidateFunction,
} from 'ajv/dist/2020.js';
import acceptanceVerify from '../schemas/acceptance-verify.schema.json' with { type: 'json' };
import changelog from '../schemas/changelog.schema.json' with { type: 'json' };
import changes from '../schemas/changes.schema.json' with { type: 'json' };
import chatPullRequest from '../schemas/chat-pull-request.schema.json' with { type: 'json' };
import clientProjection from '../schemas/client-projection.schema.json' with { type: 'json' };
import commits from '../schemas/commits.schema.json' with { type: 'json' };
import config from '../schemas/config.schema.json' with { type: 'json' };
import contractChanges from '../schemas/contract-changes.schema.json' with { type: 'json' };
import conventions from '../schemas/conventions.schema.json' with { type: 'json' };
import dataContract from '../schemas/data-contract.schema.json' with { type: 'json' };
import delta from '../schemas/delta.schema.json' with { type: 'json' };
import deltaVerify from '../schemas/delta-verify.schema.json' with { type: 'json' };
import designBrief from '../schemas/design-brief.schema.json' with { type: 'json' };
import designNormalize from '../schemas/design-normalize.schema.json' with { type: 'json' };
import evidence from '../schemas/evidence.schema.json' with { type: 'json' };
import gapSignals from '../schemas/gap-signals.schema.json' with { type: 'json' };
import graphLoaded from '../schemas/graph-loaded.schema.json' with { type: 'json' };
import idsEndpoints from '../schemas/ids-endpoints.schema.json' with { type: 'json' };
import idsScenarios from '../schemas/ids-scenarios.schema.json' with { type: 'json' };
import inventory from '../schemas/inventory.schema.json' with { type: 'json' };
import issues from '../schemas/issues.schema.json' with { type: 'json' };
import jobInputs from '../schemas/job-inputs.schema.json' with { type: 'json' };
import jobs from '../schemas/jobs.schema.json' with { type: 'json' };
import join from '../schemas/join.schema.json' with { type: 'json' };
import ledger from '../schemas/ledger.schema.json' with { type: 'json' };
import manifest from '../schemas/manifest.schema.json' with { type: 'json' };
import matches from '../schemas/matches.schema.json' with { type: 'json' };
import roadmap from '../schemas/roadmap.schema.json' with { type: 'json' };
import runtimeContract from '../schemas/runtime-contract.schema.json' with { type: 'json' };
import roadmapProposals from '../schemas/roadmap-proposals.schema.json' with { type: 'json' };
import protoIndex from '../schemas/proto-index.schema.json' with { type: 'json' };
import pullRequests from '../schemas/pull-requests.schema.json' with { type: 'json' };
import runConfig from '../schemas/run-config.schema.json' with { type: 'json' };
import scenarios from '../schemas/scenarios.schema.json' with { type: 'json' };
import screenDecision from '../schemas/screen-decision.schema.json' with { type: 'json' };
import screenInputs from '../schemas/screen-inputs.schema.json' with { type: 'json' };
import screenRanking from '../schemas/screen-ranking.schema.json' with { type: 'json' };
import screensBrief from '../schemas/screens-brief.schema.json' with { type: 'json' };
import stitchProject from '../schemas/stitch-project.schema.json' with { type: 'json' };
import taxonomy from '../schemas/taxonomy.schema.json' with { type: 'json' };
import ticketLinks from '../schemas/ticket-links.schema.json' with { type: 'json' };
import traffic from '../schemas/traffic.schema.json' with { type: 'json' };
import triageContext from '../schemas/triage-context.schema.json' with { type: 'json' };
import triageEvalPlan from '../schemas/triage-eval-plan.schema.json' with { type: 'json' };
import triageEvalReport from '../schemas/triage-eval-report.schema.json' with { type: 'json' };
import triageJudgement from '../schemas/triage-judgement.schema.json' with { type: 'json' };
import triageLabels from '../schemas/triage-labels.schema.json' with { type: 'json' };
import verify from '../schemas/verify.schema.json' with { type: 'json' };

export const SCHEMAS = {
  'acceptance-verify': acceptanceVerify,
  changelog,
  changes,
  'chat-pull-request': chatPullRequest,
  'client-projection': clientProjection,
  commits,
  config,
  'contract-changes': contractChanges,
  'data-contract': dataContract,
  conventions,
  delta,
  'delta-verify': deltaVerify,
  'design-brief': designBrief,
  'design-normalize': designNormalize,
  evidence,
  'gap-signals': gapSignals,
  'graph-loaded': graphLoaded,
  'ids-endpoints': idsEndpoints,
  'ids-scenarios': idsScenarios,
  inventory,
  issues,
  'job-inputs': jobInputs,
  jobs,
  join,
  ledger,
  manifest,
  matches,
  'proto-index': protoIndex,
  'pull-requests': pullRequests,
  roadmap,
  'roadmap-proposals': roadmapProposals,
  'runtime-contract': runtimeContract,
  'run-config': runConfig,
  scenarios,
  'screen-decision': screenDecision,
  'screen-inputs': screenInputs,
  'screen-ranking': screenRanking,
  'screens-brief': screensBrief,
  'stitch-project': stitchProject,
  taxonomy,
  'ticket-links': ticketLinks,
  traffic,
  'triage-context': triageContext,
  'triage-eval-plan': triageEvalPlan,
  'triage-eval-report': triageEvalReport,
  'triage-judgement': triageJudgement,
  'triage-labels': triageLabels,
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
