// The behaviour every GraphStore adapter must have. memory-store.spec.ts runs
// it always; neo4j.spec.ts runs it against a real Neo4j when one is configured.

import { BatchBuilder, type GraphBatch } from './model.js';
import type { GraphStore } from './store.js';

function unitA(text = 'lock an invoice after month end'): GraphBatch {
  const b = new BatchBuilder({ snapshot: '1.0' });
  const snap = b.node('Snapshot', '1.0', { label: '1.0', ord: 0 });
  const cap = b.node('Capability', 'invoicing.locking', {
    name: 'Invoice locking',
  });
  const scen = b.node('Scenario', 'invoicing.locking.ab12', {
    title: 'Lock an invoice',
  });
  const v = b.node('ScenarioVersion', 'invoicing.locking.ab12#1', {
    title: 'Lock an invoice',
    status: 'intended',
    steps: ['Given an admin', 'Then it is locked'],
    text,
    text_hash: `h:${text}`,
  });
  b.edge('IN', cap, snap);
  b.edge('BELONGS_TO', scen, cap);
  b.edge('HAS', scen, v);
  return b.build();
}

function unitB(): GraphBatch {
  const b = new BatchBuilder({ snapshot: '1.1' });
  const snap = b.node('Snapshot', '1.1', { label: '1.1', ord: 1 });
  const cap = b.node('Capability', 'invoicing.locking');
  b.edge('IN', cap, snap);
  const t = b.node('Ticket', 'INV-7', {
    summary: 'Lock invoices',
    text: 'credit notes for paid invoices',
    text_hash: 'h:t7',
  });
  b.edge('ADDS', t, b.node('Scenario', 'invoicing.locking.ab12'));
  return b.build();
}

const vec = (...xs: number[]) => xs;

export function storeContract(
  name: string,
  make: () => Promise<GraphStore>,
  dispose: (s: GraphStore) => Promise<void> = (s) => s.close(),
) {
  describe(`GraphStore contract: ${name}`, () => {
    let store: GraphStore;
    beforeEach(async () => {
      store = await make();
      await store.ensureSchema({ dimensions: 3 });
    });
    afterEach(() => dispose(store));

    it('loads a unit and reads it back', async () => {
      const stats = await store.replaceUnit('1.0', unitA(), 'sha256:a');
      expect(stats).toMatchObject({ nodes: 4, edges: 3, deleted: 0 });
      expect(await store.unitHashes()).toEqual({ '1.0': 'sha256:a' });
      const cap = await store.node('Capability', 'invoicing.locking');
      expect(cap).toMatchObject({
        label: 'Capability',
        key: 'invoicing.locking',
        props: { name: 'Invoice locking' },
        units: ['1.0'],
      });
      const v = await store.node('ScenarioVersion', 'invoicing.locking.ab12#1');
      expect(v?.props.steps).toEqual(['Given an admin', 'Then it is locked']);
      expect(await store.node('Capability', 'nope')).toBeNull();
      expect(await store.counts()).toMatchObject({
        Capability: 1,
        Scenario: 1,
        ScenarioVersion: 1,
        Snapshot: 1,
      });
    });

    it('follows edges both ways and filters on edge properties', async () => {
      await store.replaceUnit('1.0', unitA(), 'sha256:a');
      await store.replaceUnit('1.1', unitB(), 'sha256:b');
      const snaps = await store.neighbours(
        { label: 'Capability', key: 'invoicing.locking' },
        'IN',
        'out',
      );
      expect(snaps.map((n) => n.node.key).sort()).toEqual(['1.0', '1.1']);
      const only11 = await store.neighbours(
        { label: 'Capability', key: 'invoicing.locking' },
        'IN',
        'out',
        { snapshot: '1.1' },
      );
      expect(only11.map((n) => n.node.key)).toEqual(['1.1']);
      const adders = await store.neighbours(
        { label: 'Scenario', key: 'invoicing.locking.ab12' },
        'ADDS',
        'in',
      );
      expect(adders).toHaveLength(1);
      expect(adders[0].node).toMatchObject({ label: 'Ticket', key: 'INV-7' });
      expect(adders[0].edge).toMatchObject({ snapshot: '1.1' });
      expect(
        (await store.find('Snapshot', { ord: 1 })).map((n) => n.key),
      ).toEqual(['1.1']);
    });

    it('shares nodes between units and deletes them only when no unit references them', async () => {
      await store.replaceUnit('1.0', unitA(), 'sha256:a');
      await store.replaceUnit('1.1', unitB(), 'sha256:b');
      expect(
        (await store.node('Capability', 'invoicing.locking'))?.units.sort(),
      ).toEqual(['1.0', '1.1']);
      const stats = await store.replaceUnit(
        '1.0',
        { nodes: [], edges: [] },
        'sha256:empty',
      );
      // Capability and Scenario stay (1.1 references them); the rest go.
      expect(stats.deleted).toBe(2);
      expect(
        (await store.node('Capability', 'invoicing.locking'))?.units,
      ).toEqual(['1.1']);
      expect(
        await store.node('ScenarioVersion', 'invoicing.locking.ab12#1'),
      ).toBeNull();
      expect(
        await store.neighbours(
          { label: 'Capability', key: 'invoicing.locking' },
          'IN',
          'out',
          { snapshot: '1.0' },
        ),
      ).toEqual([]);
      // Properties set by a unit survive another unit's bare reference.
      expect(
        (await store.node('Capability', 'invoicing.locking'))?.props.name,
      ).toBe('Invoice locking');
    });

    it('is idempotent: loading the same unit twice changes nothing', async () => {
      await store.replaceUnit('1.0', unitA(), 'sha256:a');
      const again = await store.replaceUnit('1.0', unitA(), 'sha256:a');
      expect(again.deleted).toBe(0);
      expect(
        await store.neighbours(
          { label: 'Scenario', key: 'invoicing.locking.ab12' },
          'HAS',
          'out',
        ),
      ).toHaveLength(1);
      expect((await store.counts()).ScenarioVersion).toBe(1);
    });

    it('keeps embeddings across reloads, and asks again when text or model change', async () => {
      await store.replaceUnit('1.0', unitA(), 'sha256:a');
      expect(await store.needsEmbedding('ScenarioVersion', 'm1')).toEqual([
        {
          key: 'invoicing.locking.ab12#1',
          text: 'lock an invoice after month end',
        },
      ]);
      await store.setEmbeddings('ScenarioVersion', 'm1', [
        { key: 'invoicing.locking.ab12#1', vector: vec(1, 0, 0) },
      ]);
      expect(await store.needsEmbedding('ScenarioVersion', 'm1')).toEqual([]);
      await store.replaceUnit('1.0', unitA(), 'sha256:a2');
      expect(await store.needsEmbedding('ScenarioVersion', 'm1')).toEqual([]);
      expect(await store.needsEmbedding('ScenarioVersion', 'm2')).toHaveLength(
        1,
      );
      await store.replaceUnit('1.0', unitA('new words'), 'sha256:a3');
      expect(await store.needsEmbedding('ScenarioVersion', 'm1')).toEqual([
        { key: 'invoicing.locking.ab12#1', text: 'new words' },
      ]);
      // Nodes without text are never embedded.
      await store.replaceUnit('1.1', unitB(), 'sha256:b');
      expect(
        (await store.needsEmbedding('Ticket', 'm1')).map((r) => r.key),
      ).toEqual(['INV-7']);
    });

    it('finds the nearest vectors and the matching words', async () => {
      await store.replaceUnit('1.0', unitA(), 'sha256:a');
      await store.replaceUnit('1.1', unitB(), 'sha256:b');
      await store.setEmbeddings('ScenarioVersion', 'm1', [
        { key: 'invoicing.locking.ab12#1', vector: vec(1, 0, 0) },
      ]);
      await store.setEmbeddings('Ticket', 'm1', [
        { key: 'INV-7', vector: vec(0, 1, 0) },
      ]);
      const near = await store.vectorSearch(
        'ScenarioVersion',
        vec(1, 0.1, 0),
        5,
      );
      expect(near).toHaveLength(1);
      expect(near[0].node.key).toBe('invoicing.locking.ab12#1');
      // A stored vector reads back, so one node can search for its neighbours.
      expect(await store.embedding('Ticket', 'INV-7')).toEqual(vec(0, 1, 0));
      expect(
        await store.embedding('ScenarioVersion', 'invoicing.locking.ab12#1'),
      ).toEqual(vec(1, 0, 0));
      expect(await store.embedding('Ticket', 'INV-404')).toBeNull();
      expect(near[0].score).toBeGreaterThan(0.9);
      expect(near[0].score).toBeLessThanOrEqual(1);
      const words = await store.fulltextSearch(
        'ScenarioVersion',
        'month end? AND (locking)',
        5,
      );
      expect(words.map((h) => h.node.key)).toEqual([
        'invoicing.locking.ab12#1',
      ]);
      expect(
        await store.fulltextSearch('ScenarioVersion', 'refund', 5),
      ).toEqual([]);
      expect(
        (await store.fulltextSearch('Ticket', 'paid invoices', 5)).map(
          (h) => h.node.key,
        ),
      ).toEqual(['INV-7']);
    });

    it('rebuilds the vector index for a new dimension count', async () => {
      await store.replaceUnit('1.0', unitA(), 'sha256:a');
      await store.ensureSchema({ dimensions: 4 });
      await store.setEmbeddings('ScenarioVersion', 'm4', [
        { key: 'invoicing.locking.ab12#1', vector: vec(0, 0, 0, 1) },
      ]);
      const near = await store.vectorSearch(
        'ScenarioVersion',
        vec(0, 0, 0, 1),
        3,
      );
      expect(near.map((h) => h.node.key)).toEqual(['invoicing.locking.ab12#1']);
    });
  });
}
