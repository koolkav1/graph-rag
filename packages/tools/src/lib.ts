// The library half of kit-tools, without the CLI (importing the CLI would
// run it). Shared with the graph package (kit-graph): the data contract, the paths of a
// capabilities repo and the loaders that validate every file they read.
export * from './lib/types.js';
export { Paths } from './lib/paths.js';
export {
  exists,
  listFiles,
  readJson,
  readYaml,
  toJson,
  toYaml,
  writeJson,
  writeText,
  UserError,
} from './lib/io.js';
export { validate, type SchemaName } from './lib/schemas.js';
export {
  loadConfig,
  permalink,
  previousSnapshot,
  repoById,
} from './lib/config.js';
export {
  capabilityOf,
  endpointsById,
  loadChecked,
  loadEndpointIds,
  loadEvidence,
  loadInventories,
  loadOptional,
  loadScenarioIds,
  loadScenarios,
  loadTaxonomy,
} from './lib/snapshot.js';
export { fixVersionsOf, loadIssues } from './lib/phase2.js';
export { columnText } from './lib/data-changes.js';
export {
  GLOBAL_UNIT,
  graphLoadedPath,
  graphState,
  graphUnits,
  hashFiles,
  loadableSnapshots,
  unitInputs,
  type GraphUnit,
} from './lib/graph-inputs.js';
export { scenarioIdOf } from './commands/ledger.js';
export type { Changelog } from './commands/changelog.js';
export { contractsStatus } from './commands/flow.js';
export { type ProtoIndex } from './lib/contracts.js';
export { GRPC_ROUTE, grpcMethod, isGrpc } from './lib/grpc.js';
export {
  attributeTraffic,
  loadTraffic,
  normaliseRoute,
  snapshotEndpoints,
  type TrafficEndpoint,
} from './lib/traffic.js';
export {
  applyRoadmap,
  approvedRoadmap,
  checkProposals,
  decided,
  evidenceHash,
  gapInputs,
  GATED_TYPES,
  loadProposals,
  loadRoadmap,
  loadSignals,
  PROTECTED_ENTRY_CLASSES,
  quoteIn,
  retireBlockers,
  roadmapDrift,
  roadmapMarkdown,
  roadmapState,
  signalsBehind,
} from './lib/roadmap.js';
export {
  ANSWER_FIELDS,
  DESIGN_SUBJECTS,
  designSubject,
  INTERNAL_FIELDS,
  latestSnapshot,
  loadBrief,
  companyTokensPath,
  loadTokens,
  scenarioIndex,
} from './lib/design.js';
export { sha256 } from './lib/tokens.js';
export {
  checkScreens,
  checkScreensBrief,
  requireApprovedScreens,
  SCREEN_COUNT,
  screenInputs,
  screensState,
} from './lib/screens.js';
