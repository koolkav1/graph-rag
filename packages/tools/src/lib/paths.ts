import { join } from 'node:path';

/** Every file location in a capabilities repo, in one place. */
export class Paths {
  constructor(readonly root: string) {}

  get config() {
    return join(this.root, 'capabilities.config.yaml');
  }
  get idsEndpoints() {
    return join(this.root, 'ids', 'endpoints.json');
  }
  get idsScenarios() {
    return join(this.root, 'ids', 'scenarios.json');
  }
  get historyDir() {
    return join(this.root, 'history');
  }
  commits(repo: string) {
    return join(this.historyDir, `${repo}.commits.json`);
  }
  pullRequests(repo: string) {
    return join(this.historyDir, `${repo}.pull-requests.json`);
  }
  get issues() {
    return join(this.root, 'jira', 'issues.json');
  }
  get ticketLinks() {
    return join(this.root, 'jira', 'links.json');
  }
  /** Every snapshot's changelog, newest first. Rendered. */
  get rootChangelog() {
    return join(this.root, 'CHANGELOG.md');
  }

  snapshotDir(label: string) {
    return join(this.root, 'snapshots', label);
  }
  manifest(label: string) {
    return join(this.snapshotDir(label), 'manifest.json');
  }
  runConfig(label: string) {
    return join(this.snapshotDir(label), 'run-config.json');
  }
  ledger(label: string) {
    return join(this.snapshotDir(label), 'ledger.json');
  }
  taxonomy(label: string) {
    return join(this.snapshotDir(label), 'capabilities.yaml');
  }
  inventoryDir(label: string) {
    return join(this.snapshotDir(label), 'inventory');
  }
  inventory(label: string, repo: string) {
    return join(this.inventoryDir(label), `${repo}.json`);
  }
  join(label: string) {
    return join(this.inventoryDir(label), 'join.json');
  }
  dataDir(label: string) {
    return join(this.snapshotDir(label), 'data');
  }
  evidence(label: string, endpointId: string, side: 'backend' | 'frontend') {
    return join(this.dataDir(label), 'evidence', `${endpointId}.${side}.json`);
  }
  scenarios(label: string, endpointId: string) {
    return join(this.dataDir(label), 'scenarios', `${endpointId}.json`);
  }
  secondOpinion(label: string, endpointId: string) {
    return join(this.dataDir(label), 'scenarios', `${endpointId}.second.json`);
  }
  verify(label: string, endpointId: string) {
    return join(this.dataDir(label), 'verify', `${endpointId}.json`);
  }
  capabilitiesDir(label: string) {
    return join(this.snapshotDir(label), 'capabilities');
  }
  index(label: string) {
    return join(this.snapshotDir(label), 'index.md');
  }

  // Phase 2
  changes(label: string) {
    return join(this.snapshotDir(label), 'diff', 'changes.json');
  }
  matches(label: string) {
    return join(this.snapshotDir(label), 'diff', 'matches.json');
  }
  delta(label: string, endpointId: string) {
    return join(this.dataDir(label), 'deltas', `${endpointId}.json`);
  }
  deltaVerify(label: string, endpointId: string) {
    return join(this.dataDir(label), 'delta-verify', `${endpointId}.json`);
  }
  changelog(label: string) {
    return join(this.snapshotDir(label), 'changelog.md');
  }
  changelogData(label: string) {
    return join(this.snapshotDir(label), 'changelog.json');
  }

  // Phase 8
  contractsDir(label: string) {
    return join(this.snapshotDir(label), 'contracts');
  }
  /** The HTTP endpoints' contract, OpenAPI 3.1 (written by contracts). */
  openapi(label: string) {
    return join(this.contractsDir(label), 'openapi.yaml');
  }
  /** Copies of the gRPC services' .proto files, by repo, and index.json. */
  protoDir(label: string) {
    return join(this.contractsDir(label), 'proto');
  }
  protoIndex(label: string) {
    return join(this.protoDir(label), 'index.json');
  }
  /** The data contract: the database objects the repos define, and what uses them (D42). */
  dataContract(label: string) {
    return join(this.contractsDir(label), 'data.json');
  }
  /** The runtime contract: how each backend connects, signs callers in and keeps tenants apart (D43). */
  runtimeContract(label: string) {
    return join(this.contractsDir(label), 'runtime.json');
  }
  /** What changed in the contracts since the previous snapshot (oasdiff, buf breaking). */
  contractChanges(label: string) {
    return join(this.contractsDir(label), 'changes.json');
  }

  // Phase 5
  get roadmapDir() {
    return join(this.root, 'roadmap');
  }
  get gapSignals() {
    return join(this.roadmapDir, 'signals.json');
  }
  get roadmapProposals() {
    return join(this.roadmapDir, 'proposals.json');
  }
  get roadmap() {
    return join(this.roadmapDir, 'roadmap.json');
  }
  /** Optional requests per endpoint, exported from logs by a person. */
  get traffic() {
    return join(this.root, 'inputs', 'traffic.json');
  }

  // Phases 5.5 and 6
  /** Optional company theme in DTCG JSON (D33). */
  get designTokens() {
    return join(this.root, 'inputs', 'design', 'tokens.json');
  }
  get redesignDir() {
    return join(this.root, 'redesign');
  }
  /** Tokens taken from the design tool's palette when there is no company theme. */
  get provisionalTokens() {
    return join(this.redesignDir, 'tokens.provisional.json');
  }
  get theme() {
    return join(this.redesignDir, 'theme.css');
  }
  get designMd() {
    return join(this.redesignDir, 'DESIGN.md');
  }
  /** A design subject: "chat" (Phase 5.5) or "screens" (Phase 7). */
  subjectDir(subject: string) {
    return join(this.redesignDir, subject);
  }
  brief(subject: string) {
    return join(this.subjectDir(subject), 'brief.json');
  }
  stitchProject(subject: string) {
    return join(this.subjectDir(subject), 'stitch.json');
  }
  designDir(subject: string, screen: string) {
    return join(this.subjectDir(subject), 'designs', screen);
  }
  /** A person's Claude Design export of one screen (D35). */
  claudeDesign(screen: string) {
    return join(this.redesignDir, 'inputs', 'claude-design', screen);
  }
  conventions(repo: string) {
    return join(this.redesignDir, 'conventions', `${repo}.json`);
  }
  get chatPullRequest() {
    return join(this.subjectDir('chat'), 'pull-request.json');
  }
  get jobInputs() {
    return join(this.redesignDir, 'jobs', 'inputs.json');
  }
  get jobs() {
    return join(this.redesignDir, 'jobs', 'jobs.json');
  }

  // Phase 7
  get screensDir() {
    return this.subjectDir('screens');
  }
  get screenInputs() {
    return join(this.screensDir, 'inputs.json');
  }
  get screenRanking() {
    return join(this.screensDir, 'ranking.json');
  }
  /** A person's approval of the screens (D36). */
  get screenDecision() {
    return join(this.screensDir, 'decision.json');
  }
}
