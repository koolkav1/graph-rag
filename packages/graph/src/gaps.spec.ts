// Gap signals on a hand-built graph in the in-memory store: the cases the
// invented example does not reach (duplicates, every protected entry class, a
// resource that can be updated but not read). The journey over the example
// is in e2e.spec.ts.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Paths, writeJson } from '@graph-rag-kit/tools/lib';
import { askState, computeGaps, normaliseRoute, operationOf } from './gaps.js';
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
      askState(
        { type: 'Bug', resolution: null },
        undefined,
        'works_as_designed',
      ),
    ).toBe('works_as_designed');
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
