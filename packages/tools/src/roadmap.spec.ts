// Phase 5 roadmap rules on a hand-made capabilities repo: what proposals may
// cite, which types need which signals, that live integrations are never
// retired, and how records keep their ids and decisions. The journey over the
// invented example is in packages/graph/src/e2e.spec.ts.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readJson, writeJson } from './lib/io.js';
import { Paths } from './lib/paths.js';
import {
  applyRoadmap,
  approvedRoadmap,
  checkProposals,
  evidenceHash,
  roadmapDrift,
} from './lib/roadmap.js';
import type {
  GapSignal,
  GapSignals,
  Issue,
  RoadmapProposal,
  Roadmap,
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

function signals(extra: GapSignal[] = []): GapSignals {
  return {
    snapshot: '2.0',
    graph: { global: 'sha256:x', '2.0': 'sha256:y' },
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
      'EP-0010': {
        call: 'POST hooks/paid',
        entry_class: 'webhook',
        capability: 'billing.hooks',
        frontend: 'none',
        screens: [],
        requests: null,
      },
      'EP-0011': {
        call: 'GET receipts/{id}',
        entry_class: 'ui',
        capability: 'billing.receipts',
        frontend: 'none',
        screens: [],
        requests: 0,
      },
      'EP-0012': {
        call: 'GET export',
        entry_class: 'ui',
        capability: 'billing.export',
        frontend: 'none',
        screens: [],
        requests: 0,
      },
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
    kept: [
      {
        endpoint_id: 'EP-0012',
        reason: 'no screen calls it, but 9 requests reached it',
      },
    ],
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
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('check-roadmap', () => {
  it('passes items whose evidence and quotes come from their signals', () => {
    repo(signals(), [exportItem, retireReceipts]);
    expect(checkProposals(paths)).toEqual([]);
  });

  it('never retires a live integration or an endpoint with traffic', () => {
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
    ]);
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
    repo(s, [exportItem, retireReceipts, retire('EP-0010'), retire('EP-0012')]);
    expect(checkProposals(paths)).toEqual([
      'retire "r-ep-0010": EP-0010 is a webhook entry point; live integrations are never retire candidates',
      'retire "r-ep-0012": EP-0012 is never retired here: no screen calls it, but 9 requests reached it',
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

describe('roadmap records', () => {
  it('hashes what is decided, not its wording', () => {
    const reworded = {
      ...exportItem,
      title: 'Other words',
      rationale: 'Other reasons',
    };
    expect(evidenceHash(reworded)).toBe(evidenceHash(exportItem));
    expect(evidenceHash({ ...exportItem, size: 'L' })).not.toBe(
      evidenceHash(exportItem),
    );
  });

  it('keeps ids and decisions; a withdrawn item keeps its id, which is never reused', () => {
    repo(signals(), [exportItem, retireReceipts]);
    applyRoadmap(paths);
    const first = readJson<Roadmap>(paths.roadmap);
    expect(first.items.map((i) => i.id)).toEqual(['RM-0001', 'RM-0002']);
    // A person accepts the export.
    first.items[0].decision = {
      ...first.items[0].decision,
      verdict: 'accept',
      by: 'Pat',
      date: '2026-05-01',
    };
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
    // Hand edits to a record are drift.
    roadmap.items[0].title = 'Edited by hand';
    writeJson(paths.roadmap, roadmap);
    expect(roadmapDrift(paths)).toEqual([
      'RM-0001 differs from its proposal; never edit roadmap.json by hand, run kit-tools roadmap',
    ]);
  });
});
