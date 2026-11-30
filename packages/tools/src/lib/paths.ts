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
}
