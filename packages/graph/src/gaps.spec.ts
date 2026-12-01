// Gap signals on a hand-built graph in the in-memory store: the cases the
// invented example does not reach (duplicates, every protected entry class, a
// resource that can be updated but not read). The journey over the example
// is in e2e.spec.ts.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Paths, writeJson } from '@graph-rag-kit/tools/lib';
import {
  askState,
  computeGaps,
  normaliseRoute,
  operationOf,
  pairPlurals,
} from './gaps.js';
import { MemoryStore } from './memory-store.js';
import { BatchBuilder, type NodeRef } from './model.js';

describe('gap helpers', () => {
  it('compares routes with anonymous parameters', () => {
    expect(normaliseRoute('/api/invoices/{invoiceId}/')).toEqual([
      'api',
      'invoices',
      '{}',
    ]);
    expect(normaliseRoute('api/invoices/:id')).toEqual([
      'api',
      'invoices',
      '{}',
    ]);
  });

  it('reads an operation from verb, route and body', () => {
    expect(operationOf('POST', 'api/receipts', true)).toEqual({
      resource: 'api/receipts',
      op: 'create',
    });
    expect(operationOf('POST', 'api/invoices/{id}/lock', false)).toBeNull();
    expect(operationOf('GET', 'api/receipts/{id}', false)).toEqual({
      resource: 'api/receipts',
      op: 'read',
    });
    expect(operationOf('GET', 'api/receipts', false)).toEqual({
      resource: 'api/receipts',
      op: 'list',
    });
    expect(operationOf('PATCH', 'api/receipts/{id}', true)).toEqual({
      resource: 'api/receipts',
      op: 'update',
    });
    expect(operationOf('DELETE', 'api/receipts/{id}', false)).toEqual({
      resource: 'api/receipts',
      op: 'delete',
    });
    expect(operationOf('JOB', 'nightly', false)).toBeNull();
  });

  it('tells asks from other tickets, and what became of them', () => {
    expect(askState({ type: 'Story', resolution: null })).toBe('parked');
    expect(askState({ type: 'Improvement', resolution: "Won't Do" })).toBe(
      'declined',
    );
    expect(askState({ type: 'Story', resolution: 'Done' })).toBe('done');
    expect(askState({ type: 'Bug', resolution: 'Works as Designed' })).toBe(
      'works_as_designed',
    );
    expect(askState({ type: 'Bug', resolution: 'Fixed' })).toBeNull();
    expect(
      askState({ type: 'Bug', resolution: 'Fixed' }, 'feature_request'),
    ).toBe('done');
    expect(
      askState({ type: 'Bug', resolution: null }, 'works_as_designed'),
    ).toBe('works_as_designed');
    // Shipped work is never an unmet ask, whatever a label says.
    expect(
      askState({ type: 'Story', resolution: 'Done' }, 'works_as_designed'),
    ).toBe('done');
    expect(askState({ type: 'Story', resolution: 'Released' })).toBe('done');
    expect(askState({ type: 'Story', resolution: 'Duplicate' })).toBeNull();
  });

  it('reads the operation of a gRPC standard method from its name', () => {
    const svc = 'invoicing.v1.InvoiceService';
    expect(operationOf('GRPC', `${svc}/GetInvoice`, true)).toEqual({
      resource: `${svc}/Invoice`,
      op: 'read',
    });
    expect(operationOf('GRPC', `${svc}/ListInvoices`, true)).toEqual({
      resource: `${svc}/Invoices`,
      op: 'list',
    });
    for (const [method, op] of [
      ['CreateInvoice', 'create'],
      ['UpdateInvoice', 'update'],
      ['DeleteInvoice', 'delete'],
    ])
      expect(operationOf('GRPC', `${svc}/${method}`, true)).toEqual({
        resource: `${svc}/Invoice`,
        op,
      });
    // Custom methods act on a resource; they create, read or change nothing by name.
    for (const method of ['IssueCreditNote', 'BatchGetInvoices', 'Listen'])
      expect(operationOf('GRPC', `${svc}/${method}`, true)).toBeNull();
    expect(operationOf('GRPC', 'not a method name', true)).toBeNull();
  });

  it('pairs a List method with the singular resource of the same service only', () => {
    const s = 'invoicing.v1.InvoiceService';
    expect(
      pairPlurals([
        { resource: `${s}/Invoice`, op: 'read' },
        { resource: `${s}/Invoices`, op: 'list' },
        { resource: `${s}/Address`, op: 'create' },
        { resource: `${s}/Addresses`, op: 'list' },
        { resource: `${s}/Category`, op: 'create' },
        { resource: `${s}/Categories`, op: 'list' },
        { resource: `${s}/Person`, op: 'create' },
        { resource: `${s}/People`, op: 'list' },
        { resource: `${s}/Shelf`, op: 'read' },
        { resource: `${s}/Shelves`, op: 'list' },
        { resource: `${s}/Quiz`, op: 'read' },
        { resource: `${s}/Quizzes`, op: 'list' },
        { resource: `${s}/Note`, op: 'read' },
        { resource: `${s}/Notebooks`, op: 'list' },
        { resource: 'invoicing.v1.Other/Invoices', op: 'list' },
      ]).map((o) => o.resource),
    ).toEqual([
      `${s}/Invoice`,
      `${s}/Invoice`,
      `${s}/Address`,
      `${s}/Address`,
      `${s}/Category`,
      `${s}/Category`,
      `${s}/Person`,
      `${s}/Person`,
      `${s}/Shelf`,
      `${s}/Shelf`,
      `${s}/Quiz`,
      `${s}/Quiz`,
      `${s}/Note`,
      `${s}/Notebooks`,
      'invoicing.v1.Other/Invoices',
    ]);
  });

  it('creates nothing with a POST to an action word', () => {
    expect(operationOf('POST', 'api/auth/login', true)).toBeNull();
    expect(operationOf('POST', 'api/invoices/search', true)).toBeNull();
  });
});

describe('computeGaps', () => {
  let root: string;
  let paths: Paths;
  const store = new MemoryStore();

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'kit-gaps-'));
    paths = new Paths(root);
    const units = {
      global: `sha256:${'a'.repeat(64)}`,
      '2.0': `sha256:${'b'.repeat(64)}`,
    };
    writeJson(join(root, 'graph', 'loaded.json'), {
      loader: '1',
      store: 'memory',
      projection: 'internal',
      embedding: { id: 'test', dimensions: 3, text: 'summary' },
      units,
      counts: {},
    });

    const g = new BatchBuilder();
    const ticket = (
      key: string,
      type: string,
      resolution: string | null,
      client: string,
    ) => {
      g.node('Ticket', key, {
        key,
        type,
        status: 'Open',
        resolution,
        summary: key,
        text: key,
        text_hash: key,
      });
      g.edge(
        'REQUESTED_BY',
        { label: 'Ticket', key },
        g.node('Client', client, { name: client }),
      );
    };
    ticket('T-1', 'Story', null, 'Client A'); // close to receipts: placed there
    ticket('T-2', 'Story', "Won't Do", 'Client B'); // far from everything: declined
    ticket('T-3', 'Story', null, 'Client C'); // close to receipts too: a repeated ask
    await store.ensureSchema({ dimensions: 3 });
    await store.replaceUnit('global', g.build(), units.global);

    const b = new BatchBuilder({ snapshot: '2.0' });
    const snap = b.node('Snapshot', '2.0', { label: '2.0', ord: 0 });
    const caps = Object.fromEntries(
      ['receipts', 'invoices', 'hooks'].map((c) => {
        const cap = b.node('Capability', `billing.${c}`, {
          key: `billing.${c}`,
          name: c,
          area: 'billing',
        });
        b.edge('IN', cap, snap);
        return [c, cap];
      }),
    );
    const endpoint = (
      id: string,
      verb: string,
      route: string,
      entry_class: string,
      cap: NodeRef,
      request_type: string | null = null,
    ) => {
      const ep = b.node('Endpoint', id, { id, repo: 'api', verb, route });
      b.edge('IN', ep, snap, {
        verb,
        route,
        entry_class,
        request_type,
        capability: cap.key,
        file: 'x.ts',
        auth: [],
      });
      b.edge('BELONGS_TO', ep, cap);
      return ep;
    };
    endpoint(
      'EP-0001',
      'POST',
      'api/receipts',
      'ui',
      caps.receipts,
      'ReceiptRequest',
    );
    endpoint(
      'EP-0002',
      'PUT',
      'api/receipts/{id}',
      'ui',
      caps.receipts,
      'ReceiptRequest',
    );
    endpoint('EP-0003', 'POST', 'hooks/paid', 'webhook', caps.hooks, 'Paid');
    endpoint('EP-0004', 'JOB', 'nightly-close', 'job', caps.hooks);
    endpoint(
      'EP-0005',
      'GET',
      'partner/receipts',
      'partner_api',
      caps.receipts,
    );
    endpoint('EP-0006', 'GET', 'legacy/report', 'unknown', caps.invoices);
    // A gRPC service partners use: credit notes are created and listed, never read one by one or updated.
    endpoint(
      'EP-0008',
      'GRPC',
      'invoicing.v1.CreditNoteService/CreateCreditNote',
      'partner_api',
      caps.invoices,
      'invoicing.v1.CreateCreditNoteRequest',
    );
    endpoint(
      'EP-0009',
      'GRPC',
      'invoicing.v1.CreditNoteService/ListCreditNotes',
      'partner_api',
      caps.invoices,
      'invoicing.v1.ListCreditNotesRequest',
    );
    // A Create no other method names is not taken for a resource.
    endpoint(
      'EP-0010',
      'GRPC',
      'invoicing.v1.CreditNoteService/CreateUploadUrl',
      'partner_api',
      caps.invoices,
      'invoicing.v1.CreateUploadUrlRequest',
    );
    const shown = endpoint(
      'EP-0007',
      'GET',
      'api/invoices/{id}',
      'ui',
      caps.invoices,
    );
    b.edge(
      'CALLS',
      b.node('Component', 'web:InvoicePage', { name: 'InvoicePage' }),
      shown,
    );
    const scenario = (
      id: string,
      cap: NodeRef,
      endpointId: string,
      title: string,
    ) => {
      const s = b.node('Scenario', id, { id, endpoint_id: endpointId, title });
      const v = b.node('ScenarioVersion', `${id}#1`, {
        scenario_id: id,
        endpoint_id: endpointId,
        capability: cap.key,
        title,
        status: 'observed',
        steps: ['Given a receipt', 'Then it is printed'],
        ui_routes: [],
        text: title,
        text_hash: title,
      });
      b.edge('HAS', s, v);
      b.edge('BELONGS_TO', s, cap);
    };
    scenario(
      'billing.receipts.aaaa',
      caps.receipts,
      'EP-0001',
      'Print a receipt',
    );
    scenario(
      'billing.invoices.bbbb',
      caps.invoices,
      'EP-0007',
      'Print a receipt for an invoice',
    );
    await store.replaceUnit('2.0', b.build(), units['2.0']);

    await store.setEmbeddings('ScenarioVersion', 'test', [
      { key: 'billing.receipts.aaaa#1', vector: [1, 0, 0] },
      { key: 'billing.invoices.bbbb#1', vector: [0.99, 0.08, 0] },
    ]);
    await store.setEmbeddings('Ticket', 'test', [
      { key: 'T-1', vector: [1, 0.02, 0] },
      { key: 'T-2', vector: [0, 0, 1] },
      { key: 'T-3', vector: [0.98, 0, 0.05] },
    ]);
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('finds duplicates, asymmetry, repeated and declined asks; keeps every live integration', async () => {
    const s = await computeGaps(store, paths, { matchScore: 0.9 });
    expect(s.signals.map((x) => x.id)).toEqual([
      'repeated_ask:billing.receipts',
      'declined:T-2',
      'asymmetry:api:api/receipts',
      'asymmetry:api:invoicing.v1.CreditNoteService/CreditNote',
      'orphan:EP-0001',
      'orphan:EP-0002',
      'duplicate:billing.invoices.bbbb+billing.receipts.aaaa',
    ]);
    const byId = Object.fromEntries(s.signals.map((x) => [x.id, x]));
    expect(byId['repeated_ask:billing.receipts']).toMatchObject({
      tickets: ['T-1', 'T-3'],
      clients: ['Client A', 'Client C'],
    });
    expect(byId['asymmetry:api:api/receipts']).toMatchObject({
      ops_present: ['create', 'update'],
      ops_missing: ['list', 'read'],
      endpoints: ['EP-0001', 'EP-0002'],
    });
    expect(
      byId['asymmetry:api:invoicing.v1.CreditNoteService/CreditNote'],
    ).toMatchObject({
      capability: 'billing.invoices',
      ops_present: ['create', 'list'],
      ops_missing: ['read', 'update'],
      endpoints: ['EP-0008', 'EP-0009'],
    });
    expect(
      byId['duplicate:billing.invoices.bbbb+billing.receipts.aaaa'].similarity,
    ).toBeGreaterThan(0.99);
    expect(s.kept).toEqual([
      {
        endpoint_id: 'EP-0003',
        reason: 'entry class webhook: has no screen by design',
      },
      {
        endpoint_id: 'EP-0004',
        reason: 'entry class job: has no screen by design',
      },
      {
        endpoint_id: 'EP-0005',
        reason: 'entry class partner_api: has no screen by design',
      },
      {
        endpoint_id: 'EP-0006',
        reason:
          'entry class unknown: classify it in the extractor before it can be a retire candidate',
      },
      {
        endpoint_id: 'EP-0008',
        reason: 'entry class partner_api: has no screen by design',
      },
      {
        endpoint_id: 'EP-0009',
        reason: 'entry class partner_api: has no screen by design',
      },
      {
        endpoint_id: 'EP-0010',
        reason: 'entry class partner_api: has no screen by design',
      },
    ]);
    expect(s.endpoints['EP-0007'].frontend).toBe('component');
    expect(s.tickets['T-1']).toMatchObject({
      ask: 'parked',
      capabilities: ['billing.receipts'],
      via: 'nearest',
    });
  });

  it('places nothing below the match score, and raises the duplicate bar on request', async () => {
    const s = await computeGaps(store, paths, {
      matchScore: 1,
      duplicateScore: 0.9999,
    });
    expect(s.signals.map((x) => x.id)).toEqual([
      'declined:T-2',
      'parked:T-1',
      'parked:T-3',
      'asymmetry:api:api/receipts',
      'asymmetry:api:invoicing.v1.CreditNoteService/CreditNote',
      'orphan:EP-0001',
      'orphan:EP-0002',
    ]);
  });

  it('refuses a snapshot the graph does not hold', async () => {
    await expect(
      computeGaps(store, paths, { snapshot: '9.9' }),
    ).rejects.toThrow('snapshot "9.9" is not loaded; loaded: 2.0');
  });
});

describe('computeGaps over several snapshots', () => {
  let root: string;
  let paths: Paths;
  let store: MemoryStore;
  const hash = (c: string) => `sha256:${c.repeat(64)}`;

  /** Two snapshots; scenario X has many near-identical older versions in 1.0. */
  async function build(o: { internalTicket: boolean; frontend: boolean }) {
    store = new MemoryStore();
    await store.ensureSchema({ dimensions: 3 });
    const units = { global: hash('a'), '1.0': hash('b'), '2.0': hash('c') };
    writeJson(join(root, 'graph', 'loaded.json'), {
      loader: '1',
      store: 'memory',
      projection: 'internal',
      embedding: { id: 'test', dimensions: 3, text: 'summary' },
      units,
      counts: {},
    });
    const g = new BatchBuilder();
    const ticket = (
      key: string,
      client: string | null,
      resolution: string | null,
    ) => {
      g.node('Ticket', key, {
        key,
        type: 'Story',
        status: 'Done',
        resolution,
        summary: key,
        text: key,
        text_hash: key,
      });
      if (client)
        g.edge(
          'REQUESTED_BY',
          { label: 'Ticket', key },
          g.node('Client', client, { name: client }),
        );
    };
    ticket('T-A', 'Client A', 'Done');
    if (o.internalTicket) ticket('T-I', null, 'Done');
    ticket('T-ASK', 'Client B', null);
    await store.replaceUnit('global', g.build(), units.global);

    const versions: { key: string; vector: number[] }[] = [];
    for (const [label, ord] of [
      ['1.0', 0],
      ['2.0', 1],
    ] as const) {
      const b = new BatchBuilder({ snapshot: label });
      const snap = b.node('Snapshot', label, { label, ord });
      const caps = ['one', 'two'].map((c) => {
        const cap = b.node('Capability', `area.${c}`, {
          key: `area.${c}`,
          name: c,
          area: 'area',
        });
        b.edge('IN', cap, snap);
        return cap;
      });
      const ep = (id: string, cap: NodeRef) => {
        const e = b.node('Endpoint', id, {
          id,
          repo: 'api',
          verb: 'GET',
          route: `api/${id}`,
        });
        b.edge('IN', e, snap, {
          verb: 'GET',
          route: `api/${id}`,
          entry_class: 'ui',
          capability: cap.key,
          file: 'a.ts',
          auth: [],
        });
        b.edge('BELONGS_TO', e, cap);
        return e;
      };
      const e1 = ep('EP-0001', caps[0]);
      ep('EP-0002', caps[1]);
      if (o.frontend)
        b.edge('CALLS', b.node('Component', 'web:Page', { name: 'Page' }), e1);
      const scenario = (
        id: string,
        cap: NodeRef,
        endpoint: string,
        version: string,
        vector: number[],
      ) => {
        const sc = b.node('Scenario', id, {
          id,
          endpoint_id: endpoint,
          title: id,
        });
        const v = b.node('ScenarioVersion', version, {
          scenario_id: id,
          endpoint_id: endpoint,
          capability: cap.key,
          title: id,
          status: 'observed',
          steps: [],
          ui_routes: [],
          text: version,
          text_hash: version,
        });
        b.edge('HAS', sc, v);
        b.edge('BELONGS_TO', sc, cap);
        versions.push({ key: version, vector });
      };
      if (label === '1.0')
        // Twenty-five earlier versions of X, all closer to X than Y is: more than
        // any fixed top k the search used to take.
        for (let i = 0; i < 25; i++)
          scenario(
            'area.one.aaaa',
            caps[0],
            'EP-0001',
            `area.one.aaaa#old${i}`,
            [1, 0.001 * i, 0],
          );
      else {
        scenario(
          'area.one.aaaa',
          caps[0],
          'EP-0001',
          'area.one.aaaa#now',
          [1, 0, 0],
        );
        scenario(
          'area.two.bbbb',
          caps[1],
          'EP-0002',
          'area.two.bbbb#now',
          [0.97, 0.24, 0],
        );
        // The changelog of 2.0: T-A added EP-0001, T-I changed it.
        b.edge('TOUCHED', { label: 'Ticket', key: 'T-A' }, e1, {
          change: 'added',
        });
        if (o.internalTicket)
          b.edge('TOUCHED', { label: 'Ticket', key: 'T-I' }, e1, {
            change: 'changed',
          });
      }
      await store.replaceUnit(label, b.build(), units[label]);
    }
    await store.setEmbeddings('ScenarioVersion', 'test', versions);
    await store.setEmbeddings('Ticket', 'test', [
      { key: 'T-ASK', vector: [1, 0.0005, 0] },
    ]);
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'kit-gaps-snap-'));
    paths = new Paths(root);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('finds matches and duplicates past older versions that crowd the index', async () => {
    await build({ internalTicket: false, frontend: true });
    const s = await computeGaps(store, paths, {
      matchScore: 0.99,
      duplicateScore: 0.98,
    });
    expect(s.tickets['T-ASK']).toMatchObject({
      capabilities: ['area.one'],
      via: 'nearest',
      score: 1,
    });
    expect(s.signals.map((x) => x.id)).toContain(
      'duplicate:area.one.aaaa+area.two.bbbb',
    );
  });

  it('calls a capability single-client only when its asks are attributed and brought it in', async () => {
    await build({ internalTicket: false, frontend: true });
    let s = await computeGaps(store, paths, { matchScore: 0.99 });
    expect(s.signals.map((x) => x.id)).toContain('single_client:area.one');
    // An internal ticket with no client also changed it: who asked is unknown.
    await build({ internalTicket: true, frontend: true });
    s = await computeGaps(store, paths, { matchScore: 0.99 });
    expect(s.signals.map((x) => x.id)).not.toContain('single_client:area.one');
  });

  it('reads an older snapshot without what came after it', async () => {
    await build({ internalTicket: false, frontend: true });
    const s = await computeGaps(store, paths, {
      snapshot: '1.0',
      matchScore: 0.99,
    });
    // T-A is listed as a done ask, but its 2.0 change places it nowhere in 1.0.
    expect(s.tickets['T-A']).toMatchObject({ capabilities: [], via: null });
    expect(s.signals.map((x) => x.id)).not.toContain('single_client:area.one');
  });

  it('keeps an endpoint with traffic even with a screen, and lists traffic that fits nothing', async () => {
    await build({ internalTicket: false, frontend: true });
    writeJson(paths.traffic, {
      source: 'gateway',
      from: '2026-01-01',
      to: '2026-01-31',
      endpoints: [
        { verb: 'GET', route: '/api/EP-0001', requests: 40 },
        { verb: 'GET', route: '/api/nothing/here', requests: 2 },
      ],
    });
    const s = await computeGaps(store, paths);
    expect(s.kept.map((k) => k.endpoint_id)).toEqual(['EP-0001']);
    expect(s.unmatched_traffic).toEqual([
      { verb: 'GET', route: '/api/nothing/here', requests: 2 },
    ]);
    expect(s.notes[0]).toContain(
      '1 entries in inputs/traffic.json fit no endpoint',
    );
    expect(s.inputs.traffic).toMatch(/^sha256:/);
  });

  it('reports no orphans when no frontend is joined', async () => {
    await build({ internalTicket: false, frontend: false });
    const s = await computeGaps(store, paths);
    expect(s.signals.filter((x) => x.kind === 'orphan')).toEqual([]);
    expect(s.notes).toContain(
      'no endpoint of 2.0 has a frontend caller or a screen, so no frontend is joined: orphans are not reported',
    );
  });
});
