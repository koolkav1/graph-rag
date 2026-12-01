// Phase 5 roadmap rules on a hand-made capabilities repo: what proposals may
// cite, which types need which signals, that nothing in use is retired
// (judged from the inventory and traffic, not from signals.json), how records
// keep their ids and decisions, and the pull request rule that keeps
// decisions a person's. The journey over the invented example is in
// packages/graph/src/e2e.spec.ts.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readJson, writeJson, writeText } from './lib/io.js';
import { Paths } from './lib/paths.js';
import {
  applyRoadmap,
  approvedRoadmap,
  checkProposals,
  checkRoadmapPr,
  evidenceHash,
  roadmapDrift,
} from './lib/roadmap.js';
import { attributeTraffic } from './lib/traffic.js';
import type {
  GapSignal,
  GapSignals,
  Issue,
  Roadmap,
  RoadmapProposal,
  RoadmapProposals,
} from './lib/types.js';

const issue = (key: string, summary: string, client: string): Issue => ({
  key,
  type: 'Story',
  status: 'Backlog',
  resolution: null,
  fix_versions: [],
  affects_versions: [],
  summary,
  description: '',
  acceptance_criteria: null,
  client,
  assignee: null,
  created: null,
  resolved: null,
  links: [],
  comments: [],
});

const signal = (
  s: Partial<GapSignal> & Pick<GapSignal, 'id' | 'kind'>,
): GapSignal => ({
  capability: null,
  why: 'test',
  tickets: [],
  clients: [],
  scenarios: [],
  endpoints: [],
  ...s,
});

const footprint = {
  endpoints: 1,
  symbols: 2,
  db_objects: 0,
  components: 0,
  screens: 0,
  files: 1,
  scenarios: 1,
};

const sig = (c: string, endpoint: string, entry_class: string) => ({
  call: `GET ${endpoint}`,
  entry_class,
  capability: c,
  frontend: 'none' as const,
  screens: [],
  requests: null,
});

function signals(extra: GapSignal[] = []): GapSignals {
  return {
    snapshot: '2.0',
    graph: { global: 'sha256:x', '2.0': 'sha256:y' },
    inputs: { traffic: null, triage: null },
    settings: { match_score: 0.75, duplicate_score: 0.92, traffic: null },
    capabilities: ['billing.export', 'billing.receipts', 'billing.hooks'].map(
      (key) => ({
        key,
        name: key,
        area: 'billing',
        endpoints: [],
        scenarios: [],
        roles: [],
        requesters: [],
        clients: [],
        footprint,
      }),
    ),
    tickets: {},
    scenarios: {},
    endpoints: {
      'EP-0010': sig('billing.hooks', 'hooks/paid', 'webhook'),
      'EP-0011': sig('billing.receipts', 'receipts/{id}', 'ui'),
      'EP-0012': sig('billing.export', 'export', 'ui'),
      'EP-0013': sig('billing.hooks', 'hooks/page', 'ui'),
    },
    signals: [
      signal({
        id: 'parked:INV-1',
        kind: 'parked',
        tickets: ['INV-1'],
        clients: ['Client A'],
      }),
      signal({
        id: 'orphan:EP-0011',
        kind: 'orphan',
        capability: 'billing.receipts',
        endpoints: ['EP-0011'],
        tickets: ['INV-2'],
      }),
      ...extra,
    ],
    kept: [],
    unmatched_traffic: [],
    notes: [],
  };
}

const proposal = (
  p: Partial<RoadmapProposal> & Pick<RoadmapProposal, 'key' | 'type'>,
): RoadmapProposal => ({
  title: p.key,
  capability: null,
  rationale: 'why',
  size: 'S',
  size_reason: 'small',
  ...p,
  evidence: {
    signals: [],
    tickets: [],
    clients: [],
    scenarios: [],
    endpoints: [],
    quotes: [],
    ...p.evidence,
  },
});

const exportItem = proposal({
  key: 'export',
  type: 'build',
  evidence: {
    signals: ['parked:INV-1'],
    tickets: ['INV-1'],
    clients: ['Client A'],
    scenarios: [],
    endpoints: [],
    quotes: [{ source: 'INV-1', quote: 'export receipts' }],
  },
});
const retireReceipts = proposal({
  key: 'receipts',
  type: 'retire',
  capability: 'billing.receipts',
  evidence: {
    signals: ['orphan:EP-0011'],
    tickets: ['INV-2'],
    clients: [],
    scenarios: [],
    endpoints: ['EP-0011'],
    quotes: [{ source: 'INV-2', quote: 'Receipt page' }],
  },
});

const endpoint = (
  id: string,
  verb: string,
  route: string,
  entry_class: string,
) => ({
  id,
  verb,
  route,
  entry_class,
  action_symbol: `Api.${id}`,
  file: 'api.ts',
  lines: [1, 2],
  auth: [],
  request_type: null,
  response_type: null,
  calls: [],
  db_objects: [],
  flags: [],
  unresolved_calls: [],
});

let root: string;
let paths: Paths;
function repo(
  s: GapSignals,
  items: RoadmapProposal[],
  notProposed: RoadmapProposals['not_proposed'] = [],
) {
  writeJson(paths.gapSignals, s);
  writeJson(paths.roadmapProposals, {
    snapshot: '2.0',
    items,
    not_proposed: notProposed,
    model: 'test',
  });
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'kit-roadmap-'));
  paths = new Paths(root);
  writeJson(paths.issues, {
    source: 'export',
    issues: [
      issue('INV-1', 'Please export receipts', 'Client A'),
      issue('INV-2', 'Receipt page', 'Client B'),
    ],
  });
  // The repo's own facts, which retire checks read instead of signals.json.
  writeJson(paths.inventory('2.0', 'api'), {
    repo: 'api',
    snapshot: '2.0',
    commit: 'a'.repeat(40),
    extractor: { name: 'test', version: '1' },
    endpoints: [
      endpoint('EP-0010', 'POST', 'hooks/paid', 'webhook'),
      endpoint('EP-0011', 'GET', 'receipts/{id}', 'ui'),
      endpoint('EP-0012', 'GET', 'export', 'ui'),
      endpoint('EP-0013', 'GET', 'hooks/page', 'ui'),
    ],
  });
  writeText(
    paths.taxonomy('2.0'),
    `areas:
  - slug: billing
    name: Billing
    capabilities:
      - { slug: receipts, name: Receipts, endpoint_ids: [EP-0011], named_from: [route] }
      - { slug: export, name: Export, endpoint_ids: [EP-0012], named_from: [route] }
      - { slug: hooks, name: Hooks, endpoint_ids: [EP-0010, EP-0013], named_from: [route] }
unassigned: []
disagreements: []
`,
  );
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('traffic', () => {
  it('fits concrete log routes to parameters, prefers literals, and reports what fits nothing', () => {
    const { requests, unmatched } = attributeTraffic(
      {
        source: 'logs',
        from: '2026-01-01',
        to: '2026-01-31',
        endpoints: [
          { verb: 'GET', route: '/api/receipts/42', requests: 900 },
          { verb: 'get', route: '/api/receipts/export', requests: 5 },
          { verb: 'GET', route: '/v2/api/receipts/{id}/pdf', requests: 500 },
          { endpoint_id: 'EP-0999', requests: 7 },
        ],
      },
      [
        { id: 'EP-1', verb: 'GET', route: 'api/receipts/{id}' },
        { id: 'EP-2', verb: 'GET', route: 'api/receipts/export' },
      ],
    );
    expect(Object.fromEntries(requests)).toEqual({ 'EP-1': 900, 'EP-2': 5 });
    expect(unmatched.map((u) => u.requests)).toEqual([500, 7]);
  });

  it('fits the HTTP request a gRPC method arrives as to its GRPC endpoint, by exact name', () => {
    const { requests, unmatched } = attributeTraffic(
      {
        source: 'logs',
        from: '2026-01-01',
        to: '2026-01-31',
        endpoints: [
          // gRPC, gRPC-Web and Connect all POST to /<package.Service>/<Method>.
          {
            verb: 'POST',
            route: '/invoicing.v1.InvoiceService/GetInvoice',
            requests: 800,
          },
          // Connect sends side-effect-free methods as GET, message in the query.
          {
            verb: 'GET',
            route:
              '/invoicing.v1.InvoiceService/GetInvoice?connect=v1&encoding=json&message=e30',
            requests: 40,
          },
          {
            verb: 'GRPC',
            route: 'invoicing.v1.InvoiceService/ListInvoices',
            requests: 30,
          },
          // Names are case-sensitive; other verbs are not gRPC.
          {
            verb: 'POST',
            route: '/invoicing.v1.invoiceservice/getinvoice',
            requests: 3,
          },
          {
            verb: 'PUT',
            route: '/invoicing.v1.InvoiceService/GetInvoice',
            requests: 2,
          },
          { verb: 'POST', route: '/api/auth/login', requests: 60 },
        ],
      },
      [
        {
          id: 'EP-1',
          verb: 'GRPC',
          route: 'invoicing.v1.InvoiceService/GetInvoice',
        },
        {
          id: 'EP-2',
          verb: 'GRPC',
          route: 'invoicing.v1.InvoiceService/ListInvoices',
        },
        { id: 'EP-3', verb: 'POST', route: 'api/auth/login' },
      ],
    );
    expect(Object.fromEntries(requests)).toEqual({
      'EP-1': 840,
      'EP-2': 30,
      'EP-3': 60,
    });
    expect(unmatched.map((u) => u.requests)).toEqual([3, 2]);
  });
});

describe('check-roadmap', () => {
  it('passes items whose evidence and quotes come from their signals', () => {
    repo(signals(), [exportItem, retireReceipts]);
    expect(checkProposals(paths)).toEqual([]);
  });

  it('never retires a live integration, an endpoint with traffic, or a capability holding either', () => {
    // signals.json is doctored: it calls the webhook a UI orphan. The
    // inventory says otherwise, and the inventory decides.
    const s = signals([
      signal({
        id: 'orphan:EP-0010',
        kind: 'orphan',
        endpoints: ['EP-0010'],
        tickets: ['INV-2'],
      }),
      signal({
        id: 'orphan:EP-0012',
        kind: 'orphan',
        endpoints: ['EP-0012'],
        tickets: ['INV-2'],
      }),
      signal({
        id: 'single_client:billing.hooks',
        kind: 'single_client',
        capability: 'billing.hooks',
        tickets: ['INV-2'],
        also_reported_by: [],
      }),
    ]);
    s.endpoints['EP-0010'].entry_class = 'ui';
    writeJson(paths.traffic, {
      source: 'gateway',
      from: '2026-01-01',
      to: '2026-01-31',
      endpoints: [{ verb: 'GET', route: '/export', requests: 9 }],
    });
    const retire = (e: string) =>
      proposal({
        key: `r-${e.toLowerCase()}`,
        type: 'retire',
        evidence: {
          ...retireReceipts.evidence,
          signals: [`orphan:${e}`],
          endpoints: [e],
        },
      });
    repo(s, [
      exportItem,
      retireReceipts,
      retire('EP-0010'),
      retire('EP-0012'),
      proposal({
        key: 'hooks',
        type: 'retire',
        capability: 'billing.hooks',
        evidence: {
          ...retireReceipts.evidence,
          signals: ['single_client:billing.hooks'],
          endpoints: [],
        },
      }),
    ]);
    expect(checkProposals(paths)).toEqual([
      'retire "r-ep-0010": EP-0010 is a webhook entry point; live integrations are never retire candidates',
      'retire "r-ep-0012": EP-0012 had 9 requests in inputs/traffic.json',
      'retire "hooks": EP-0010 is a webhook entry point; live integrations are never retire candidates',
    ]);
  });

  it('needs the right signal for each type', () => {
    const s = signals([
      signal({
        id: 'duplicate:a+b',
        kind: 'duplicate',
        scenarios: ['billing.export.aaaa', 'billing.receipts.bbbb'],
        tickets: ['INV-1'],
      }),
    ]);
    repo(s, [
      exportItem,
      retireReceipts,
      proposal({
        key: 'g',
        type: 'generalise',
        evidence: { ...exportItem.evidence },
      }),
      proposal({
        key: 'm',
        type: 'merge',
        evidence: {
          ...exportItem.evidence,
          signals: ['duplicate:a+b'],
          tickets: ['INV-1'],
          clients: [],
          scenarios: ['billing.export.aaaa'],
        },
      }),
      proposal({
        key: 'r',
        type: 'retire',
        evidence: { ...exportItem.evidence },
      }),
    ]);
    expect(checkProposals(paths)).toEqual([
      'generalise "g": a generalise item needs a signal of kind single_client',
      'merge "m": a merge item names at least two scenarios',
      'retire "r": a retire item needs a signal of kind orphan or single_client',
      'retire "r": a retire item rests only on orphan or single-client signals, not parked:INV-1',
      'retire "r": a retire item names the endpoints or the capability it retires',
    ]);
  });

  it('rejects invented evidence, a stray capability, and signals left unaccounted for', () => {
    repo(
      signals([signal({ id: 'parked:INV-9', kind: 'parked' })]),
      [
        {
          ...exportItem,
          capability: 'billing.hooks',
          evidence: {
            ...exportItem.evidence,
            clients: ['Client A', 'Client Z'],
            quotes: [
              { source: 'INV-1', quote: 'export invoices' },
              { source: 'INV-7', quote: 'anything' },
            ],
          },
        },
      ],
      [
        { signal: 'parked:INV-1', why: 'also cited' },
        { signal: 'nope:1', why: 'unknown' },
      ],
    );
    expect(checkProposals(paths)).toEqual([
      'build "export": cites client Client Z, which none of its signals holds',
      'build "export": capability billing.hooks is not the capability of any signal, scenario or endpoint it cites',
      'build "export": "export invoices" is not in INV-1',
      'build "export": a quote\'s source INV-7 is not a ticket or scenario the item cites',
      'parked:INV-1 is cited by an item and also listed as not proposed',
      'not_proposed names unknown signal "nope:1"',
      'orphan:EP-0011 is neither cited by an item nor listed in not_proposed with a reason',
      'parked:INV-9 is neither cited by an item nor listed in not_proposed with a reason',
    ]);
  });
});

/** Accept an item the way a person does: verdict, login, date, and the hash they read. */
function accept(roadmap: Roadmap, index: number, by = 'pat') {
  const i = roadmap.items[index];
  i.decision = {
    ...i.decision,
    verdict: 'accept',
    by,
    date: '2026-05-01',
    evidence_hash: i.evidence_hash,
  };
}

describe('roadmap records', () => {
  it('hashes what is decided, including what its signals say, not its wording', () => {
    const s = signals();
    const reworded = {
      ...exportItem,
      title: 'Other words',
      rationale: 'Other reasons',
    };
    expect(evidenceHash(reworded, s)).toBe(evidenceHash(exportItem, s));
    expect(evidenceHash({ ...exportItem, size: 'L' }, s)).not.toBe(
      evidenceHash(exportItem, s),
    );
    const moved = signals();
    moved.signals[0].why = 'a different fact';
    expect(evidenceHash(exportItem, moved)).not.toBe(
      evidenceHash(exportItem, s),
    );
  });

  it('keeps ids and decisions; a withdrawn item keeps its id, which is never reused', () => {
    repo(signals(), [exportItem, retireReceipts]);
    applyRoadmap(paths);
    const first = readJson<Roadmap>(paths.roadmap);
    expect(first.items.map((i) => i.id)).toEqual(['RM-0001', 'RM-0002']);
    expect(first.items[0].decision.evidence_hash).toBeNull();
    // A person accepts the export, naming the evidence they read.
    accept(first, 0);
    writeJson(paths.roadmap, first);
    expect(approvedRoadmap(paths).map((i) => i.id)).toEqual(['RM-0001']);
    // The next run drops the retire item and proposes another one.
    repo(signals(), [
      exportItem,
      { ...retireReceipts, key: 'receipts-page', type: 'build' },
    ]);
    const { roadmap, added, withdrawn } = applyRoadmap(paths);
    expect(added).toEqual(['RM-0003']);
    expect(withdrawn).toEqual(['RM-0002']);
    expect(
      roadmap.items.map((i) => `${i.id} ${i.status} ${i.decision.verdict}`),
    ).toEqual([
      'RM-0001 proposed accept',
      'RM-0002 withdrawn pending',
      'RM-0003 proposed pending',
    ]);
    expect(roadmapDrift(paths)).toEqual([]);
  });

  it('counts a decision only on the evidence it names, recomputed every time', () => {
    repo(signals(), [exportItem, retireReceipts]);
    applyRoadmap(paths);
    const r = readJson<Roadmap>(paths.roadmap);
    // Decided without naming the evidence read: does not count.
    accept(r, 0);
    r.items[0].decision.evidence_hash = `sha256:${'0'.repeat(64)}`;
    writeJson(paths.roadmap, r);
    expect(approvedRoadmap(paths)).toEqual([]);
    // Edited by hand after the decision, stored hashes left alone: does not count.
    accept(r, 0);
    r.items[0].size = 'XL';
    writeJson(paths.roadmap, r);
    expect(approvedRoadmap(paths)).toEqual([]);
    expect(roadmapDrift(paths)).toEqual([
      'RM-0001 differs from its proposal; never edit roadmap.json by hand, run kit-tools roadmap',
      'RM-0001: evidence_hash does not match its evidence; run kit-tools roadmap',
    ]);
    // An id used twice is refused, and nothing is approved from such a file.
    r.items[0].size = 'S';
    r.items.push({ ...r.items[1], id: 'RM-0001' });
    writeJson(paths.roadmap, r);
    expect(roadmapDrift(paths)).toContain('RM-0001 appears twice');
    expect(approvedRoadmap(paths)).toEqual([]);
  });

  it('drops an accepted retire item once the repo shows it is in use', () => {
    repo(signals(), [exportItem, retireReceipts]);
    applyRoadmap(paths);
    const r = readJson<Roadmap>(paths.roadmap);
    accept(r, 1);
    writeJson(paths.roadmap, r);
    expect(approvedRoadmap(paths).map((i) => i.id)).toEqual(['RM-0002']);
    writeJson(paths.traffic, {
      source: 'gateway',
      from: '2026-02-01',
      to: '2026-02-28',
      endpoints: [{ endpoint_id: 'EP-0011', requests: 3 }],
    });
    expect(approvedRoadmap(paths)).toEqual([]);
  });

  it('flags proposed items whose proposals or signals are gone', () => {
    repo(signals(), [exportItem, retireReceipts]);
    applyRoadmap(paths);
    rmSync(paths.roadmapProposals);
    rmSync(paths.gapSignals);
    expect(roadmapDrift(paths)).toEqual([
      'roadmap/roadmap.json has proposed items but roadmap/proposals.json is missing',
      'roadmap/roadmap.json has proposed items but roadmap/signals.json is missing',
    ]);
  });
});

describe("check-pr: decisions are a person's", () => {
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: root,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 't',
        GIT_AUTHOR_EMAIL: 't@example.com',
        GIT_COMMITTER_NAME: 't',
        GIT_COMMITTER_EMAIL: 't@example.com',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    }).toString();
  const commit = () => {
    git('add', '-A');
    git('commit', '-q', '-m', 'x');
  };
  const changed = () =>
    git('diff', '--name-only', 'main...HEAD').split('\n').filter(Boolean);
  const check = (rules = {}) => checkRoadmapPr(root, 'main', changed(), rules);
  /** Accept RM-0001 on main, then branch for the pull request. */
  const decidedOnMain = () => {
    git('checkout', '-q', 'main');
    const r = readJson<Roadmap>(paths.roadmap);
    accept(r, 0);
    writeJson(paths.roadmap, r);
    commit();
    git('checkout', '-q', '-B', 'pr');
  };

  beforeEach(() => {
    git('init', '-q', '-b', 'main');
    repo(signals(), [exportItem, retireReceipts]);
    applyRoadmap(paths);
    commit();
    git('checkout', '-q', '-b', 'pr');
  });

  it('takes a decision that names its evidence, signed by the pull request author', () => {
    const r = readJson<Roadmap>(paths.roadmap);
    accept(r, 1, 'pat');
    writeJson(paths.roadmap, r);
    commit();
    expect(check({ author: 'pat', deciders: ['pat', 'sam'] })).toEqual([]);
    expect(check({ author: 'bot' })).toEqual([
      'roadmap/roadmap.json: the decision on RM-0002 is signed "pat" but the pull request is by bot; decide in your own pull request, signed with your login',
    ]);
    expect(check({ author: 'pat', deciders: ['sam'] })).toEqual([
      'roadmap/roadmap.json: pat is not one of the roadmap deciders (ROADMAP_DECIDERS); only they set decisions',
    ]);
  });

  it('refuses a decision that does not name the evidence it was made on', () => {
    const r = readJson<Roadmap>(paths.roadmap);
    accept(r, 0);
    r.items[0].decision.evidence_hash = `sha256:${'1'.repeat(64)}`;
    writeJson(paths.roadmap, r);
    commit();
    expect(check()).toEqual([
      expect.stringContaining(
        'the decision on RM-0001 names evidence sha256:1111',
      ),
    ]);
  });

  it('refuses a decision carried onto changed evidence, and a decision slipped in under a copied id', () => {
    decidedOnMain();
    // An agent changes the evidence and rewrites every hash to match,
    // keeping the verdict, and slips an accepted copy of RM-0002 in front
    // of the real one.
    const p = readJson<RoadmapProposals>(paths.roadmapProposals);
    p.items[0].size = 'XL';
    writeJson(paths.roadmapProposals, p);
    const edited = readJson<Roadmap>(paths.roadmap);
    edited.items[0].size = 'XL';
    edited.items[0].evidence_hash = evidenceHash(edited.items[0], signals());
    edited.items[0].decision.evidence_hash = edited.items[0].evidence_hash;
    edited.items.splice(1, 0, structuredClone(edited.items[1]));
    accept(edited, 1, 'agent');
    writeJson(paths.roadmap, edited);
    commit();
    expect(check()).toEqual([
      'roadmap/roadmap.json: RM-0002 appears twice',
      'roadmap/roadmap.json: retire "receipts" is proposed twice',
      'roadmap/roadmap.json: RM-0002 was removed, renumbered, retyped or copied; items are permanent',
      'roadmap/roadmap.json: decisions on RM-0001 are set in a pull request that also changes the roadmap; a person sets decisions in a pull request that changes nothing else under roadmap/',
    ]);
  });

  it('lets the tool reset a decision when the evidence changes, and nothing else withdraw one', () => {
    decidedOnMain();
    const p = readJson<RoadmapProposals>(paths.roadmapProposals);
    p.items[0].size = 'M';
    writeJson(paths.roadmapProposals, p);
    expect(applyRoadmap(paths).reset).toEqual(['RM-0001']);
    commit();
    expect(check()).toEqual([]);
    // Withdrawing a decision by hand is refused.
    git('reset', '-q', '--hard', 'main');
    const w = readJson<Roadmap>(paths.roadmap);
    w.items[0].decision = {
      ...w.items[0].decision,
      verdict: 'pending',
      by: null,
      date: null,
      evidence_hash: null,
    };
    writeJson(paths.roadmap, w);
    commit();
    expect(check()).toEqual([
      'roadmap/roadmap.json: the decision on RM-0001 was withdrawn; only kit-tools roadmap resets a decision, when the evidence changes',
    ]);
  });

  it('reports a broken file instead of crashing', () => {
    writeFileSync(paths.roadmap, '{ "snapshot": "2.0", "items": [ ] ,}');
    commit();
    expect(check()).toEqual([
      expect.stringMatching(
        /^roadmap\/roadmap\.json \(this pull request\) is not valid JSON/,
      ),
    ]);
  });
});
