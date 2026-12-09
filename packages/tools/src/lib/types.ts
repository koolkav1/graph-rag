// Types mirroring the JSON schemas in ../schemas. The schemas are the source of
// truth; keep these in step with them.

export type Role = 'backend' | 'frontend' | 'database' | 'shared';

export interface RepoConfig {
  id: string;
  url: string;
  role: Role;
  languages: string[];
  frameworks: string[];
  permalink: string;
  checkout?: string;
  extractor?: string | null;
}

export interface SnapshotConfig {
  label: string;
  refs: Record<string, string>;
  /** Jira fix versions that mean this snapshot; the label when absent. */
  fixVersions?: string[];
}

export interface Config {
  version: 1;
  repos: RepoConfig[];
  snapshots: SnapshotConfig[];
  baseline: string;
  ticketKeyPattern: string;
  jira: {
    access: 'auto' | 'mcp' | 'rest' | 'export';
    deployment: 'cloud' | 'datacenter';
    baseUrl: string;
    jql: string;
    exportPath: string;
    fields: { acceptanceCriteria: string | null; client: string | null };
  };
  batchSize: number;
  /** Phase 6: where the chat panel's draft pull request goes. */
  chat?: ChatConfig;
}

export interface Manifest {
  snapshot: string;
  repos: Record<
    string,
    {
      url: string;
      role: Role;
      ref: string;
      commit: string;
      detected?: Record<string, unknown>;
    }
  >;
  kit: { commit: string | null; tag: string | null };
}

export type EntryClass =
  | 'ui'
  | 'public_api'
  | 'partner_api'
  | 'webhook'
  | 'job'
  | 'message'
  | 'health'
  | 'unknown';

export interface Endpoint {
  id?: string;
  verb: string;
  route: string;
  entry_class: EntryClass;
  action_symbol: string;
  file: string;
  lines: [number, number];
  auth: string[];
  request_type: string | null;
  response_type: string | null;
  calls: string[];
  db_objects: string[];
  flags: string[];
  unresolved_calls: { call: string; file: string; line: number }[];
  params?: EndpointParam[];
}

/** A type's shape: the JSON Schema 2020-12 subset OpenAPI 3.1 uses (inventory `$defs.shape`). */
export interface Shape {
  type?: ShapePrimitive | ShapePrimitive[];
  properties?: Record<string, Shape>;
  required?: string[];
  additionalProperties?: boolean | Shape;
  items?: Shape;
  enum?: (string | number | boolean | null)[];
  const?: string | number | boolean | null;
  format?: string;
  oneOf?: Shape[];
  $ref?: string;
  description?: string;
  unresolved?: string;
}

export type ShapePrimitive =
  'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null';

export interface EndpointParam {
  name: string;
  in: 'path' | 'query' | 'header';
  required: boolean;
  schema: Shape;
}

export interface TypeShape {
  name: string;
  file: string | null;
  lines: [number, number] | null;
  hash: string | null;
  schema: Shape;
}

/** Lines of a file of the inventory's repo at its commit, and their hash. */
export interface SourceLines {
  file: string;
  lines: [number, number];
  hash: string;
}

/** A column or constraint cites its own lines when they are outside its table's. */
type MaybeCited = Partial<SourceLines>;

/** A fact read from the source with the lines it came from, or why the source does not say (D43). */
export type Fact<T> =
  { value: T; evidence: SourceLines[] } | { unresolved: string };

export interface DbColumn extends MaybeCited {
  name: string;
  type: string | { unresolved: string };
  nullable: boolean;
  default: string | null;
  identity: boolean;
  computed: string | null;
}

export interface DbTable extends SourceLines {
  name: string;
  columns: DbColumn[];
  primary_key: ({ name: string | null; columns: string[] } & MaybeCited) | null;
  foreign_keys: ({
    name: string | null;
    columns: string[];
    references: { table: string; columns: string[] };
    on_delete: string | null;
    on_update: string | null;
  } & MaybeCited)[];
  unique: ({ name: string | null; columns: string[] } & MaybeCited)[];
  checks: ({ name: string | null; expression: string } & MaybeCited)[];
}

export interface DbIndex extends SourceLines {
  name: string;
  table: string;
  columns: string[];
  include: string[];
  unique: boolean;
  where: string | null;
}

export interface DbView extends SourceLines {
  name: string;
  columns: string[] | { unresolved: string };
}

export interface DbRoutine extends SourceLines {
  name: string;
  kind: 'procedure' | 'function';
  parameters: {
    name: string;
    type: string;
    mode: 'in' | 'out' | 'inout';
    default: string | null;
  }[];
  returns: string | null;
}

export interface DbTrigger extends SourceLines {
  name: string;
  table: string;
  timing: 'after' | 'before' | 'instead_of';
  events: ('insert' | 'update' | 'delete')[];
}

/** The database objects a repo defines, as its parser reads them (D42). */
export interface DatabaseFacts {
  engine: string | null;
  version: string | null;
  evidence: SourceLines[];
  tables: DbTable[];
  indexes: DbIndex[];
  views: DbView[];
  routines: DbRoutine[];
  triggers: DbTrigger[];
}

/** A setting the backend reads, by name; never its value. */
export interface RuntimeSetting extends SourceLines {
  name: string;
  purpose: string;
}

/** How a backend runs, without secrets (D43). */
export interface RuntimeFacts {
  database: {
    engine: Fact<string>;
    driver: Fact<{ name: string; version: string | null }>;
    sign_in: Fact<string>;
    settings: RuntimeSetting[];
    pooling: Fact<Record<string, string | number | boolean>>;
  } | null;
  auth: {
    scheme: Fact<string>;
    settings: RuntimeSetting[];
    roles_claim: Fact<string>;
  };
  tenancy: Fact<{ model: string; columns: string[] }>;
}

export interface HttpCall {
  id: string;
  verb: string;
  url_pattern: string;
  resolved: boolean;
  service_symbol: string | null;
  file: string;
  lines: [number, number];
  callers: string[];
}

export interface Inventory {
  repo: string;
  snapshot: string;
  commit: string;
  extractor: { name: string; version: string };
  detected?: Record<string, unknown>;
  endpoints?: Endpoint[];
  symbols?: {
    symbol: string;
    file: string;
    lines: [number, number];
    hash: string;
  }[];
  types?: TypeShape[];
  routes?: {
    path: string;
    component: string | null;
    module?: string | null;
    guards: string[];
    file: string;
  }[];
  http_calls?: HttpCall[];
  db_objects?: {
    name: string;
    type: string;
    file: string;
    reads: string[];
    writes: string[];
    executes: string[];
    called_by: string[];
    dynamic_sql?: boolean;
  }[];
  database?: DatabaseFacts;
  runtime?: RuntimeFacts;
  reason_if_empty?: string | null;
}

export interface Join {
  snapshot: string;
  links: {
    endpoint_id: string;
    repo: string;
    http_call_id: string;
    match: 'exact' | 'pattern';
  }[];
  ambiguous: { repo: string; http_call_id: string; candidates: string[] }[];
  frontend_unmatched: {
    repo: string;
    http_call_id: string;
    reason: 'unresolved_url' | 'no_endpoint' | 'grpc_name_case';
  }[];
  backend_unmatched: string[];
  join_rate: number;
}

export interface EndpointIdRow {
  id: string;
  repo: string;
  action_symbol: string;
  verb: string;
  route: string;
  first_seen: string;
  aliases: {
    action_symbol: string;
    verb: string;
    route: string;
    snapshot: string;
  }[];
}

export interface ScenarioIdRow {
  id: string;
  endpoint_id: string;
  title: string;
  first_seen: string;
  /** Later titles of the same scenario, added when a Phase 2 delta retitles it. */
  aliases?: { title: string; snapshot: string }[];
}

export type LedgerStatus = 'queued' | 'verified' | 'needs_human';

/** How a Phase 2 snapshot got an endpoint's scenarios. */
export type LedgerChange = 'added' | 'changed' | 'carried';

export interface LedgerRow {
  endpoint_id: string;
  /** Phase 2 ledgers only. */
  change?: LedgerChange;
  capability: string | null;
  status: LedgerStatus;
  attempts: number;
  pull_request: string | null;
  last_error: string | null;
}

export interface Ledger {
  snapshot: string;
  /** The snapshot this one was walked from; absent for the baseline. */
  from?: string;
  rows: LedgerRow[];
}

export interface RunConfig {
  paused: boolean;
  batch_size: number;
  pilot_capability: string | null;
}

export interface Taxonomy {
  areas: {
    slug: string;
    name: string;
    capabilities: {
      slug: string;
      name: string;
      endpoint_ids: string[];
      named_from: string[];
    }[];
  }[];
  unassigned: { endpoint_id: string; why: string }[];
  disagreements: { endpoint_id: string; controller: string; module: string }[];
}

export interface EvidenceItem {
  ev: string;
  kind: string;
  repo: string;
  file: string;
  lines: [number, number];
  symbol: string;
  snippet: string;
  note: string;
}

export interface Evidence {
  endpoint_id: string;
  snapshot: string;
  side: 'backend' | 'frontend';
  ui: 'found' | 'none' | 'not_applicable';
  call_chain?: string[];
  callers?: {
    repo: string;
    service_symbol: string | null;
    components: string[];
    ui_routes: string[];
  }[];
  evidence: EvidenceItem[];
  unresolved: {
    call: string;
    repo: string;
    file: string;
    line: number;
    searched: string;
  }[];
  searches?: string[];
  flags?: string[];
  /** Phase 2: evidence items whose lines changed since the previous snapshot. Written by mark-changes. */
  changed_items?: { ev: string; commits: string[] }[];
  truncated: boolean;
  model: string;
}

export interface Step {
  kw: 'Given' | 'And' | 'When' | 'Then' | 'But';
  text: string;
  ev: string[];
}

export interface Scenario {
  local_key: string;
  title: string;
  kind: 'success' | 'validation' | 'permission' | 'error' | 'branch';
  steps: Step[];
  ui_routes: string[];
  source: 'code' | 'jira';
  status: 'observed' | 'intended';
  confidence: 'high' | 'medium' | 'low';
  confidence_reason: string;
  /** Phase 2: the ticket sentence that states this behaviour. Required when status is intended. */
  intent?: { ticket: string; quote: string };
}

export interface ScenarioFile {
  endpoint_id: string;
  snapshot: string;
  capability: string;
  scenarios: Scenario[];
  uncovered: { ev: string; why: string }[];
  unknowns: { question: string; blocking_ev: string[] }[];
  model: string;
}

export interface VerifyFile {
  endpoint_id: string;
  snapshot: string;
  scenario_verdicts: {
    local_key: string;
    verdict: 'pass' | 'fail';
    steps: {
      index: number;
      result: 'supported' | 'overreach' | 'contradicted' | 'uncited';
      quote: string;
      extra_claim: string;
    }[];
  }[];
  coverage_gaps: { ev: string; kind: string }[];
  evidence_requests: { question: string; where_to_look: string }[];
  summary: { pass: number; fail: number };
  model: string;
}

export interface Commit {
  sha: string;
  date: string;
  author: string;
  subject: string;
  body: string;
  files: string[];
  snapshot: string;
  parents: number;
  pr: number | null;
  branch: string | null;
  ticket_keys: string[];
}

export interface PullRequest {
  number: number;
  title: string;
  body: string;
  branch: string;
  base: string;
  merge_commit_sha: string | null;
  merged_at: string;
  author: string;
  ticket_keys: string[];
}

export interface Issue {
  key: string;
  type: string;
  status: string;
  resolution: string | null;
  fix_versions: string[];
  affects_versions: string[];
  summary: string;
  description: string;
  acceptance_criteria: string | null;
  client: string | null;
  assignee: string | null;
  created: string | null;
  resolved: string | null;
  links: { type: string; key: string }[];
  comments: { author: string; created: string; body: string }[];
}

// ---------------------------------------------------------------------------
// Phase 2
// ---------------------------------------------------------------------------

export type ChangeKind = 'added' | 'changed' | 'removed' | 'carried';

export interface ChangeCommit {
  sha: string;
  repo: string;
  date: string;
  author: string;
  subject: string;
  /** The pull request that brought the commit in, own or inherited from its merge. */
  pr: number | null;
  branch: string | null;
  /** Literal keys on the commit, its merge, or its pull request. */
  ticket_keys: string[];
}

export interface Changes {
  from: string;
  to: string;
  repos: Record<string, { from_commit: string; to_commit: string }>;
  endpoints: {
    endpoint_id: string;
    repo: string;
    change: ChangeKind;
    reasons: string[];
    commits: string[];
    ticket_keys: string[];
    rename_candidate: { endpoint_id: string; reason: string } | null;
  }[];
  unattached: {
    id: string;
    repo: string;
    commits: string[];
    files: string[];
    ticket_keys: string[];
  }[];
  commits: ChangeCommit[];
  tickets: { key: string; why: string[] }[];
}

export interface MatchSignal {
  type: 'a' | 'b' | 'c' | 'd';
  commit: string;
  ticket_quote: string;
  code_or_commit_quote: string;
}

export interface Matches {
  matches: {
    change_ref: string;
    ticket_key: string;
    confidence: 'high' | 'medium';
    signals: MatchSignal[];
    decision: 'accepted' | 'pending' | 'rejected';
  }[];
  untracked: {
    change_ref: string;
    nearest_ticket: string | null;
    why_not: string;
  }[];
  model: string;
}

export interface Delta {
  endpoint_id: string;
  from: string;
  to: string;
  change: 'added' | 'changed' | 'removed';
  scenarios: {
    local_key: string;
    relation: 'unchanged' | 'changed' | 'added';
    /** Permanent id of the scenario at `from` that this one continues. */
    was: string | null;
  }[];
  removed: { id: string; reason: string; ev: string[] }[];
  neutral: { ev: string; why: string }[];
  mismatches: {
    ticket: string;
    ticket_quote: string;
    code_ev: string[];
    difference: string;
  }[];
  model: string;
}

export interface DeltaVerify {
  endpoint_id: string;
  snapshot: string;
  uncovered_changes: { ev: string }[];
  rejected_neutral: { ev: string; why: string }[];
  intent_failures: { local_key: string; why: string }[];
  bad_removals: { id: string; quote: string }[];
  missed_mismatches: {
    ticket: string;
    ticket_quote: string;
    code_quote: string;
  }[];
  verdict: 'pass' | 'fail';
  model: string;
}

// ---------------------------------------------------------------------------
// Phases 3 and 4
// ---------------------------------------------------------------------------

export interface GraphLoaded {
  loader: string;
  store: string;
  projection: 'internal' | 'client';
  embedding: { id: string; dimensions: number; text: 'summary' | 'gherkin' };
  /** Load unit ("global" or a snapshot label) to the hash of its input files. */
  units: Record<string, string>;
  counts: Record<string, number>;
}

export interface ClientProjection {
  statuses: ('observed' | 'intended')[];
  capabilities: {
    capability: string;
    tenants: 'all' | string[];
    note?: string;
  }[];
}

export type TriageOutcome =
  'bug' | 'regression' | 'feature_request' | 'works_as_designed' | 'unclear';

export const TRIAGE_OUTCOMES: TriageOutcome[] = [
  'bug',
  'regression',
  'feature_request',
  'works_as_designed',
  'unclear',
];

export interface TriageLabels {
  labels: {
    ticket: string;
    label: TriageOutcome;
    snapshot?: string;
    note?: string;
  }[];
}

export interface TriageCandidate {
  version: string;
  scenario_id: string;
  capability: string | null;
  status: 'observed' | 'intended';
  title: string;
  steps: string[];
  snapshots: string[];
  current: boolean;
  score: number | null;
  endpoint: string | null;
  intent_ticket: string | null;
  history: {
    snapshot: string;
    change: 'introduced' | 'changed' | 'removed';
    tickets: string[];
    untracked: string[];
  }[];
}

export interface TriageContext {
  report: string;
  snapshot: string;
  audience: 'internal' | 'client';
  exclude_ticket: string | null;
  candidates: TriageCandidate[];
  similar_tickets: {
    key: string;
    type: string | null;
    resolution: string | null;
    summary: string | null;
    score: number;
  }[];
  weak: boolean;
}

export type Relation = 'agrees' | 'contradicts' | 'none';

export interface TriageJudgement {
  report_kind: 'problem' | 'request' | 'question';
  kind_quote: string;
  relations: {
    version: string;
    observed: Relation;
    expected: Relation;
    report_quote: string;
    scenario_quote: string;
  }[];
  question: string | null;
  model: string;
}

export interface TriageEvalPlan {
  cases: {
    ticket: string;
    snapshot: string;
    label: TriageOutcome;
    label_source: 'jira' | 'hand';
    why: string;
    report: string;
    created: string | null;
  }[];
  skipped: { ticket: string; reason: string }[];
}

export interface TriageEvalReport {
  cases: number;
  scored: number;
  accuracy: number | null;
  labels: Record<
    string,
    {
      expected: number;
      predicted: number;
      correct: number;
      precision: number | null;
      recall: number | null;
    }
  >;
  confusion: Record<string, Record<string, number>>;
  results: {
    ticket: string;
    snapshot: string;
    label: TriageOutcome;
    label_source: 'jira' | 'hand';
    outcome: TriageOutcome;
    agree: boolean;
    reason: string;
    dropped: string[];
    model: string;
  }[];
  missing: { ticket: string; reason: string }[];
  unmeasured: TriageOutcome[];
}

// ---------------------------------------------------------------------------
// Phase 5
// ---------------------------------------------------------------------------

/** Requests per endpoint over a window, from access logs a person exports. Optional. */
export interface Traffic {
  source: string;
  from: string;
  to: string;
  endpoints: {
    endpoint_id?: string;
    verb?: string;
    route?: string;
    requests: number;
  }[];
}

export type SignalKind =
  | 'repeated_ask'
  | 'declined'
  | 'parked'
  | 'asymmetry'
  | 'single_client'
  | 'orphan'
  | 'duplicate';

export const SIGNAL_KINDS: SignalKind[] = [
  'repeated_ask',
  'declined',
  'parked',
  'asymmetry',
  'single_client',
  'orphan',
  'duplicate',
];

export interface Footprint {
  endpoints: number;
  symbols: number;
  db_objects: number;
  components: number;
  screens: number;
  files: number;
  scenarios: number;
}

/** What became of a ticket that asks for something. */
export type AskState = 'done' | 'declined' | 'parked' | 'works_as_designed';

export interface GapSignal {
  id: string;
  kind: SignalKind;
  capability: string | null;
  why: string;
  tickets: string[];
  clients: string[];
  scenarios: string[];
  endpoints: string[];
  /** asymmetry: the resource and its operations. */
  resource?: string;
  ops_present?: string[];
  ops_missing?: string[];
  /** single_client: clients whose other tickets land on the capability. */
  also_reported_by?: string[];
  /** duplicate: the vector score of the pair. */
  similarity?: number;
  /** declined, parked: the closest scenarios, none close enough to match. */
  nearest?: { scenario: string; capability: string | null; score: number }[];
}

export interface GapSignals {
  snapshot: string;
  /** graph/loaded.json units when the signals were computed. */
  graph: Record<string, string>;
  /** Hashes of the other inputs: inputs/traffic.json and triage/. */
  inputs: { traffic: string | null; triage: string | null };
  settings: {
    match_score: number;
    duplicate_score: number;
    traffic: { source: string; from: string; to: string } | null;
  };
  capabilities: {
    key: string;
    name: string | null;
    area: string | null;
    endpoints: string[];
    scenarios: string[];
    roles: string[];
    requesters: string[];
    clients: string[];
    footprint: Footprint;
  }[];
  tickets: Record<
    string,
    {
      type: string | null;
      status: string | null;
      resolution: string | null;
      client: string | null;
      summary: string | null;
      ask: AskState | null;
      capabilities: string[];
      via: 'code' | 'triage' | 'nearest' | null;
      /** via nearest: the vector score of the scenario it was placed by. */
      score: number | null;
    }
  >;
  scenarios: Record<
    string,
    {
      title: string;
      capability: string | null;
      endpoint_id: string | null;
      status: string | null;
      steps: string[];
    }
  >;
  endpoints: Record<
    string,
    {
      call: string;
      entry_class: string;
      capability: string | null;
      frontend: 'component' | 'service' | 'none';
      screens: string[];
      requests: number | null;
    }
  >;
  signals: GapSignal[];
  /** Endpoints never offered for retirement, and why. */
  kept: { endpoint_id: string; reason: string }[];
  /** Traffic entries that fit no endpoint of the snapshot. */
  unmatched_traffic: Traffic['endpoints'];
  /** What the signals could not judge, for the person reading them. */
  notes: string[];
}

export type RoadmapType = 'build' | 'generalise' | 'merge' | 'retire';
export type RoadmapSize = 'S' | 'M' | 'L' | 'XL';
export type Verdict = 'pending' | 'accept' | 'reject' | 'defer';

export interface RoadmapEvidence {
  signals: string[];
  tickets: string[];
  clients: string[];
  scenarios: string[];
  endpoints: string[];
  /** source: a ticket key or a scenario id cited above. */
  quotes: { source: string; quote: string }[];
}

export interface RoadmapProposal {
  key: string;
  type: RoadmapType;
  title: string;
  capability: string | null;
  evidence: RoadmapEvidence;
  rationale: string;
  size: RoadmapSize;
  size_reason: string;
}

export interface RoadmapProposals {
  snapshot: string;
  items: RoadmapProposal[];
  not_proposed: { signal: string; why: string }[];
  model: string;
}

export interface RoadmapDecision {
  verdict: Verdict;
  by: string | null;
  date: string | null;
  note: string | null;
  /**
   * The item's evidence_hash, copied by the person who decides: what they
   * decided on. Null while pending. A decision on other evidence does not count.
   */
  evidence_hash: string | null;
  /** A decision reset because the evidence changed after it was made. */
  previous: {
    verdict: Verdict;
    by: string | null;
    date: string | null;
    note: string | null;
  } | null;
}

export interface RoadmapItem extends RoadmapProposal {
  id: string;
  status: 'proposed' | 'withdrawn';
  first_seen: string;
  footprint: Footprint | null;
  evidence_hash: string;
  model: string;
  decision: RoadmapDecision;
}

export interface Roadmap {
  snapshot: string;
  items: RoadmapItem[];
}

// ---------------------------------------------------------------------------
// Phases 5.5 and 6
// ---------------------------------------------------------------------------

/** Where the Phase 6 chat panel goes (D28): one draft pull request against this branch. */
export interface ChatConfig {
  /** The frontend repo id. */
  repo: string;
  targetBranch: string;
}

export type ChatState =
  'closed' | 'open' | 'loading' | 'answer' | 'result' | 'report-sent' | 'error';

export type DesignDevice = 'DESKTOP' | 'MOBILE' | 'TABLET' | 'AGNOSTIC';

/** One quote a brief or a job cites: source is a scenario id, a ticket key or a screen route. */
export interface Quote {
  source: string;
  quote: string;
}

export interface DesignBriefScreen {
  key: string;
  title: string;
  state: ChatState;
  audience: 'internal' | 'client' | 'both';
  /** For a result state: the triage outcome it shows. */
  outcome: TriageOutcome | null;
  device: DesignDevice;
  /** The words sent to the design tool. */
  prompt: string;
  /** Fields of the triage or screen answer the state shows. */
  shows: string[];
  examples: Quote[];
}

/** The design brief for the chat panel (Phase 5.5), written by the design-brief role. */
export interface DesignBrief {
  subject: 'chat';
  snapshot: string;
  repo: string;
  audiences: ('internal' | 'client')[];
  screens: DesignBriefScreen[];
  model: string;
}

/** What the kit's Stitch runner did, so a rerun resumes instead of starting over (D35). */
export interface StitchProject {
  project_id: string;
  title: string;
  design_system: { id: string; design_md_hash: string } | null;
  screens: Record<
    string,
    {
      screen_id: string | null;
      prompt_hash: string;
      status: 'pending' | 'done' | 'failed';
      attempts: number;
      started: string | null;
      finished: string | null;
      error: string | null;
    }
  >;
}

/** normalize-design's record of one screen (D34). */
export interface DesignNormalize {
  screen: string;
  source: 'stitch' | 'claude-design';
  /** Repo-relative path of the HTML that was normalized. */
  source_path: string;
  source_hash: string;
  tokens: { path: string; hash: string; provisional: boolean };
  classes: { from: string; to: string; count: number }[];
  dropped: string[];
  removed: string[];
  unmapped: { what: string; value: string }[];
  arbitrary: string[];
  scripts_kept: number;
}

export type ConventionValue = 'yes' | 'no' | 'mixed' | 'unknown';

export interface ConventionEvidence {
  file: string;
  line: number;
  snippet: string;
}

export interface ConventionRule {
  rule: string;
  value: ConventionValue;
  yes: number;
  no: number;
  evidence: ConventionEvidence[];
}

/** The existing frontend's own conventions, detected from its source (D28). */
export interface Conventions {
  repo: string;
  snapshot: string;
  commit: string;
  framework: {
    name: 'angular' | 'react' | 'next' | 'vue' | 'svelte' | 'astro' | 'unknown';
    version: string | null;
    evidence: ConventionEvidence[];
  };
  language: 'typescript' | 'javascript';
  packages: Record<
    'state' | 'styling' | 'ui' | 'tests' | 'lint' | 'http',
    string[]
  >;
  dependencies: string[];
  styling: {
    language: 'css' | 'scss' | 'sass' | 'less' | null;
    tailwind: string | null;
  };
  rules: ConventionRule[];
  layout: {
    app_dir: string | null;
    chat_dir: string;
    mount: string | null;
    config: string | null;
    environments: string[];
  };
  notes: string[];
}

/** The Phase 6 draft pull request in the frontend repo. */
export interface ChatPullRequest {
  repo: string;
  base: string;
  base_commit: string;
  branch: string;
  commit: string;
  url: string | null;
  draft: true;
  conventions_hash: string;
  files: string[];
  model: string;
  created: string;
}

export interface JobInputs {
  snapshot: string;
  /** Accepted roadmap items that shape the jobs; nothing else from the roadmap counts. */
  roadmap: {
    retired_capabilities: string[];
    retired_endpoints: string[];
    merges: { item: string; capabilities: string[]; scenarios: string[] }[];
  };
  capabilities: {
    key: string;
    name: string | null;
    area: string | null;
    roles: string[];
    /** True when an endpoint of the capability needs no role. */
    open: boolean;
    endpoints: {
      id: string;
      call: string;
      entry_class: string;
      screens: string[];
    }[];
    screens: string[];
    scenarios: { id: string; title: string; status: string | null }[];
    tickets: string[];
    clients: string[];
  }[];
  excluded: { capability: string; why: string }[];
}

/** Use cases and user jobs (Phase 6), written by the job-analyst role. */
export interface Jobs {
  snapshot: string;
  jobs: {
    key: string;
    title: string;
    role: string;
    goal: string;
    capabilities: string[];
    use_cases: {
      key: string;
      title: string;
      scenarios: string[];
      quotes: Quote[];
    }[];
    quotes: Quote[];
  }[];
  set_aside: { capability: string; why: string }[];
  model: string;
}

// ---------------------------------------------------------------------------
// Phase 7
// ---------------------------------------------------------------------------

/** What the screen-ranker reads (D36): every user job with its ranking facts. */
export interface ScreenInputs {
  snapshot: string;
  /** How many screens Phase 7 designs: 5, or every job when there are fewer. */
  count: number;
  jobs: {
    key: string;
    title: string;
    role: string;
    goal: string;
    capabilities: string[];
    use_cases: { key: string; title: string }[];
    /** Jira tickets on the job's capabilities. */
    tickets: string[];
    /** Clients who asked for or reported on the job's capabilities. */
    clients: string[];
    /** The endpoints the job's capabilities cover, with the screens that call them. */
    entry_points: {
      id: string;
      call: string;
      entry_class: string;
      screens: string[];
    }[];
    measures: { tickets: number; clients: number; entry_points: number };
  }[];
  /** What a person's decision is bound to: the hash of everything above. */
  evidence_hash: string;
}

/** The screen-ranker's ranking of every job, best first; the first `count` are proposed. */
export interface ScreenRanking {
  snapshot: string;
  ranking: { job: string; reason: string }[];
  model: string;
}

/** A person's choice of the first screens (one per job), in navigation order. */
export interface ScreenDecision {
  screens: string[];
  by: string;
  date: string;
  note: string | null;
  evidence_hash: string;
}

export interface ScreensBriefScreen {
  /** The job's key: one screen per approved job. */
  key: string;
  title: string;
  device: DesignDevice;
  prompt: string;
  /** Endpoints of the job's capabilities the screen calls. */
  endpoints: string[];
  examples: Quote[];
}

/** The design brief for the first screens of the redesign (Phase 7). */
export interface ScreensBrief {
  subject: 'screens';
  snapshot: string;
  screens: ScreensBriefScreen[];
  model: string;
}

/** The acceptance-verifier role's reading of one screen's tests (D36). */
export interface AcceptanceVerify {
  screen: string;
  spec_hash: string;
  scenarios: {
    id: string;
    steps: { step: string; quotes: string[] }[];
    verdict: 'covers' | 'partial' | 'fails';
    note: string | null;
  }[];
  model: string;
}
