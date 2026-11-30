// End to end, Phases 3 and 4, over the invented invoicing example: the
// kit-tools pipeline up to the end of Phase 2, then the graph load, MCP tools
// (internal and client), triage, the HTTP server with OIDC, and the triage
// evaluation against Jira history. Recorded judgements stand in for the model
// and a hashing embedder for the embedding model (D38); the store is the
// in-memory one. neo4j.spec.ts runs the store contract against a real Neo4j.

import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  type JWK,
  SignJWT,
} from 'jose';
import { main as tools } from '@graph-rag-kit/tools';
import { EXAMPLE, examplePipeline } from '@graph-rag-kit/tools/testing';
import { createVerifier } from './auth.js';
import { main as graph } from './cli.js';
import { HashingEmbedder } from './fakes.js';
import { createMcpServer, type ClientReport } from './mcp.js';
import { MemoryStore } from './memory-store.js';
import { Neo4jStore } from './neo4j-store.js';
import type { GraphStore } from './store.js';
import { loadProjection } from './projection.js';
import { Paths } from '@graph-rag-kit/tools/lib';
import type { ChatModel } from './providers.js';
import { createHttpServer, retrieverFor, type ServeDeps } from './server.js';

const work = mkdtempSync(join(tmpdir(), 'kit-graph-e2e-'));
const caps = join(work, 'capabilities');
// NEO4J_TEST_URI runs the same journey on a real, throwaway Neo4j (it is cleared).
const neo4jUri = process.env.NEO4J_TEST_URI;
const store: GraphStore = neo4jUri
  ? new Neo4jStore({
      uri: neo4jUri,
      user: process.env.NEO4J_TEST_USER ?? 'neo4j',
      password: process.env.NEO4J_TEST_PASSWORD ?? '',
    })
  : new MemoryStore();
const embedder = new HashingEmbedder();
const RECORDED = join(EXAMPLE, 'recorded', 'triage');

const graphEnv = {
  ...process.env,
  GRAPH_STORE: 'neo4j',
  EMBEDDING_PROVIDER: 'local',
  EMBEDDING_MODEL: 'stand-in',
};

async function runTools(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await tools([...args, '--root', caps], graphEnv, {
    out: (l: string) => out.push(l),
    err: (l: string) => err.push(l),
  });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

async function runGraph(
  args: string[],
  o: { env?: NodeJS.ProcessEnv; chat?: ChatModel | null } = {},
) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await graph(
    [...args, '--root', caps],
    o.env ?? graphEnv,
    { out: (l: string) => out.push(l), err: (l: string) => err.push(l) },
    { store, embedder, chat: o.chat ?? null },
  );
  return { code, out: out.join('\n'), err: err.join('\n') };
}

async function ok(r: Promise<{ code: number; out: string; err: string }>) {
  const x = await r;
  if (x.code !== 0) throw new Error(`failed (${x.code}):\n${x.err}\n${x.out}`);
  return x.out;
}

const readJson = (rel: string) =>
  JSON.parse(readFileSync(join(caps, rel), 'utf8'));

/** A connected MCP client over an in-process server. */
async function mcpClient(deps: Parameters<typeof createMcpServer>[0]) {
  const server = createMcpServer(deps);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'e2e', version: '1' });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown>,
) {
  const res = (await client.callTool({ name, arguments: args })) as {
    content: { text: string }[];
    isError?: boolean;
  };
  if (res.isError) return { error: res.content[0].text };
  return JSON.parse(res.content[0].text);
}

const serveDeps = (o: Partial<ServeDeps> = {}): ServeDeps => ({
  audience: 'internal',
  store,
  embedder,
  projection: null,
  chat: null,
  skill: null,
  reportSink: async () => undefined,
  version: 'test',
  ...o,
});

beforeAll(async () => {
  if (store instanceof Neo4jStore) await store.clear();
  await examplePipeline(work, caps, async (...args) => ok(runTools(...args)));
}, 120_000);

afterAll(async () => {
  rmSync(work, { recursive: true, force: true });
  if (store instanceof Neo4jStore) {
    await store.clear();
    await store.close();
  }
});

describe('Phase 3: knowledge graph', () => {
  it('is named by status once the walk is complete', async () => {
    const out = await ok(runTools('status'));
    expect(out).toContain('Phase 2 complete: walked from 1.0 to 1.1');
    expect(out).toContain('next (agent): Follow prompts/phase3-graph.md');
  });

  it('fails until EMBEDDING_PROVIDER is set, in preflight and in the loader', async () => {
    const env = { ...graphEnv, EMBEDDING_PROVIDER: '' };
    const pre = await tools(
      ['preflight', '--phase', 'graph', '--root', caps],
      env,
      {
        out: () => undefined,
        err: () => undefined,
      },
    );
    expect(pre).toBe(1);
    const r = await graph(
      ['load', '--root', caps],
      env,
      {
        out: () => undefined,
        err: (l) => expect(l).toContain('EMBEDDING_PROVIDER is not set'),
      },
      { store },
    );
    expect(r).toBe(1);
  });

  it('loads every unit from the records and writes graph/loaded.json', async () => {
    const out = await ok(runGraph(['load']));
    expect(out).toContain('load: 3 units loaded, 0 unchanged');
    const loaded = readJson('graph/loaded.json');
    expect(Object.keys(loaded.units)).toEqual(['global', '1.0', '1.1']);
    expect(loaded.embedding).toEqual({
      id: 'fake:hashing-256',
      dimensions: 256,
      text: 'summary',
    });
    expect(loaded.counts).toMatchObject({
      Snapshot: 2,
      Capability: 3,
      Endpoint: 4,
      Ticket: 9,
    });
    expect(await ok(runTools('validate'))).toContain('validate: ok');
  });

  it('holds who changed what: tickets, untracked changes, versions', async () => {
    const lock = await store.find('Scenario', { endpoint_id: 'EP-0004' });
    expect(lock).toHaveLength(1);
    const adders = await store.neighbours(lock[0], 'ADDS', 'in');
    expect(
      adders.map((a) => `${a.node.label} ${a.node.key} ${a.edge.snapshot}`),
    ).toEqual(['Ticket INV-7 1.1']);
    const lookup = (
      await store.find('Scenario', { endpoint_id: 'EP-0001' })
    ).find((s) => s.props.title === 'Look up an invoice that does not exist')!;
    const versions = await store.neighbours(lookup, 'HAS', 'out');
    expect(new Set(versions.map((v) => v.node.key)).size).toBe(2);
    const change = await store.node('Change', '1.1:EP-0001');
    expect(change?.props).toMatchObject({
      change: 'changed',
      why_not: expect.any(String),
    });
    const ep4 = await store.neighbours(
      { label: 'Endpoint', key: 'EP-0004' },
      'IN',
      'out',
    );
    expect(ep4[0].edge).toMatchObject({
      snapshot: '1.1',
      verb: 'POST',
      auth: ['Finance.Admin'],
      status: 'verified',
      change: 'added',
    });
  });

  it('is incremental: unchanged units are skipped, and a forced reload embeds nothing new', async () => {
    const texts = embedder.texts;
    expect(await ok(runGraph(['load']))).toContain(
      '0 units loaded, 3 unchanged',
    );
    expect(await ok(runGraph(['load', '--force']))).toContain(
      '3 units loaded, 0 unchanged, 0 removed, 0 texts embedded',
    );
    // Two probes, nothing else.
    expect(embedder.texts - texts).toBe(2);
  });

  it('then names the triage evaluation', async () => {
    const out = await ok(runTools('status'));
    expect(out).toContain('next (agent): Follow prompts/phase4-triage-eval.md');
    expect(out).toContain('Hand-label tickets in triage/labels.json');
  });
});

describe('Phase 4: MCP server (internal)', () => {
  let client: Client;
  beforeAll(async () => {
    client = await mcpClient({
      retriever: retrieverFor(serveDeps(), null),
      principal: null,
      version: 'test',
    });
  });

  it('lists the internal tools', async () => {
    const { tools: list } = await client.listTools();
    expect(list.map((t) => t.name).sort()).toEqual([
      'find_similar_tickets',
      'get_capability',
      'list_capabilities',
      'scenario_history',
      'search_scenarios',
      'trace_ticket',
      'triage_classify',
      'triage_context',
      'untracked_changes',
    ]);
  });

  it('answers capability, search, history, ticket and change questions', async () => {
    const caps11 = await call(client, 'list_capabilities', {});
    expect(caps11.snapshot).toBe('1.1');
    expect(
      caps11.areas[0].capabilities.map((c: { key: string }) => c.key),
    ).toEqual([
      'invoicing.credit-notes',
      'invoicing.invoices',
      'invoicing.locking',
    ]);
    const lockCap = await call(client, 'get_capability', {
      capability: 'invoicing.locking',
    });
    expect(lockCap.endpoints[0]).toMatchObject({
      id: 'EP-0004',
      call: 'POST api/invoices/{id}/lock',
      auth: ['Finance.Admin'],
    });
    expect(lockCap.scenarios[0]).toMatchObject({
      title: 'Lock an invoice',
      status: 'intended',
    });

    const found = await call(client, 'search_scenarios', {
      query: 'lock an invoice',
    });
    expect(found.hits[0].title).toBe('Lock an invoice');

    const missing = (
      await call(client, 'search_scenarios', {
        query: 'No invoice with that id',
      })
    ).hits[0];
    const history = await call(client, 'scenario_history', {
      scenario_id: missing.scenario_id,
    });
    expect(
      history.versions.map((v: { snapshots: string[] }) => v.snapshots),
    ).toEqual([['1.0'], ['1.1']]);
    expect(history.events).toEqual([
      { snapshot: '1.0', change: 'introduced', tickets: [], untracked: [] },
      {
        snapshot: '1.1',
        change: 'changed',
        tickets: [],
        untracked: ['EP-0001'],
      },
    ]);

    const inv7 = await call(client, 'trace_ticket', { ticket: 'INV-7' });
    expect(inv7).toMatchObject({
      fixed_in: ['1.1'],
      requested_by: ['Client A'],
      pull_requests: ['invoicing-backend#9'],
    });
    expect(inv7.scenarios.added).toHaveLength(1);
    expect(inv7.mismatches[0].ticket_quote).toBe('after month end');

    const untracked = await call(client, 'untracked_changes', {
      snapshot: '1.1',
    });
    expect(untracked.changes.map((c: { ref: string }) => c.ref)).toEqual([
      'EP-0001',
      'U1',
      'U2',
    ]);

    const similar = await call(client, 'find_similar_tickets', {
      text: 'lock invoices',
    });
    expect(similar.slice(0, 3).map((t: { key: string }) => t.key)).toContain(
      'INV-7',
    );
    expect(
      await call(client, 'get_capability', { capability: 'nope.nope' }),
    ).toEqual({
      error: 'no capability "nope.nope"',
    });
  });

  it('triages a report: context, then a recorded judgement, then the rules', async () => {
    const report =
      'Locking an invoice leaves it open\n\nAs a finance admin I locked invoice 42. Its status stayed Open, but it should be Locked.';
    const context = await call(client, 'triage_context', {
      report,
      snapshot: '1.1',
    });
    const lock = context.candidates.find(
      (c: { title: string; current: boolean }) =>
        c.title === 'Lock an invoice' && c.current,
    );
    expect(lock).toMatchObject({ status: 'intended', intent_ticket: 'INV-7' });
    const result = await call(client, 'triage_classify', {
      report,
      snapshot: '1.1',
      judgement: {
        report_kind: 'problem',
        kind_quote: 'Its status stayed Open',
        relations: [
          {
            version: lock.version,
            observed: 'contradicts',
            expected: 'agrees',
            report_quote: 'Its status stayed Open',
            scenario_quote: 'the invoice status is set to "Locked"',
          },
        ],
        question: null,
        model: 'recorded-fixture',
      },
    });
    expect(result.outcome).toBe('bug');
    expect(result.dropped).toEqual([]);
    expect(result.evidence[0].code[0].permalink).toMatch(
      /^https:\/\/github\.com\/example-org\/invoicing-backend\/blob\/[0-9a-f]{40}\/src\/invoices\/invoices\.controller\.ts#L\d+-L\d+$/,
    );
  });
});

describe('Phase 4: client mode', () => {
  it('proposes a projection that hides what only one client asked for', async () => {
    await ok(runGraph(['propose-projection']));
    const projection = loadProjection(new Paths(caps));
    expect(projection.capabilities).toEqual([
      expect.objectContaining({
        capability: 'invoicing.invoices',
        tenants: 'all',
      }),
      expect.objectContaining({
        capability: 'invoicing.credit-notes',
        tenants: 'all',
      }),
      expect.objectContaining({ capability: 'invoicing.locking', tenants: [] }),
    ]);
    const again = await runGraph(['propose-projection']);
    expect(again.code).toBe(1);
  });

  it('shows a tenant only its capabilities, and no tickets, code or history sources', async () => {
    const path = join(caps, 'client-projection.yaml');
    writeFileSync(
      path,
      readFileSync(path, 'utf8').replace(
        'tenants: []',
        'tenants:\n      - tenant-a',
      ),
    );
    const projection = loadProjection(new Paths(caps));
    const reports: ClientReport[] = [];
    const as = async (tenant: string) =>
      mcpClient({
        retriever: retrieverFor(serveDeps({ audience: 'client', projection }), {
          subject: 'u',
          tenant,
          roles: [],
        }),
        principal: { subject: 'u', tenant, roles: ['customer'] },
        version: 'test',
        reportSink: async (r) => {
          reports.push(r);
        },
      });
    const a = await as('tenant-a');
    const b = await as('tenant-b');
    const { tools: list } = await a.listTools();
    expect(list.map((t) => t.name).sort()).toEqual([
      'get_capability',
      'list_capabilities',
      'search_scenarios',
      'submit_report',
      'triage_classify',
      'triage_context',
    ]);
    const seenB = await call(b, 'list_capabilities', {});
    expect(
      seenB.areas[0].capabilities.map((c: { key: string }) => c.key),
    ).toEqual(['invoicing.credit-notes', 'invoicing.invoices']);
    expect(seenB.areas[0].capabilities[0].endpoints).toBeUndefined();
    expect(
      await call(b, 'get_capability', { capability: 'invoicing.locking' }),
    ).toEqual({
      error: 'no capability "invoicing.locking"',
    });
    const lockA = await call(a, 'get_capability', {
      capability: 'invoicing.locking',
    });
    expect(lockA.endpoints).toBeUndefined();
    expect(lockA.scenarios[0].title).toBe('Lock an invoice');
    const ctx = await call(b, 'triage_context', {
      report: 'lock an invoice after month end',
    });
    expect(ctx.similar_tickets).toEqual([]);
    expect(JSON.stringify(ctx)).not.toMatch(
      /INV-|EP-0|Client [ABC]|controller/,
    );
    expect(
      ctx.candidates.every(
        (c: { capability: string }) => c.capability !== 'invoicing.locking',
      ),
    ).toBe(true);
    const sent = await call(a, 'submit_report', { report: 'Locking fails' });
    expect(sent.received).toBe(true);
    expect(reports[0]).toMatchObject({
      tenant: 'tenant-a',
      report: 'Locking fails',
    });
  });

  it('loads a client-only database that holds nothing internal', async () => {
    const clientStore = new MemoryStore();
    const out: string[] = [];
    expect(
      await graph(
        ['load', '--projection', 'client', '--root', caps],
        graphEnv,
        { out: (l) => out.push(l), err: () => undefined },
        { store: clientStore, embedder },
      ),
    ).toBe(0);
    const counts = await clientStore.counts();
    expect(Object.keys(counts).sort()).toEqual([
      'Area',
      'Capability',
      'Route',
      'Scenario',
      'ScenarioVersion',
      'Snapshot',
    ]);
    const versions = await clientStore.find('ScenarioVersion');
    expect(JSON.stringify(versions)).not.toMatch(
      /INV-|intent|endpoint_id|EP-0/,
    );
    expect(readJson('graph/loaded.client.json').projection).toBe('client');
  });
});

describe('Phase 4: hosted HTTP with OIDC', () => {
  const issuer = 'https://login.example.com/';
  let sign: (claims: Record<string, unknown>) => Promise<string>;
  let forge: (claims: Record<string, unknown>) => Promise<string>;
  let base: string;
  let close: () => void;
  const recordedChat = (judgement: unknown): ChatModel => ({
    id: 'recorded:judge',
    complete: async () => JSON.stringify(judgement),
  });

  beforeAll(async () => {
    const { publicKey, privateKey } = await generateKeyPair('ES256');
    const other = await generateKeyPair('ES256');
    const jwk = {
      ...(await exportJWK(publicKey)),
      kid: 'k1',
      alg: 'ES256',
    } as JWK;
    sign = (claims) =>
      new SignJWT(claims)
        .setProtectedHeader({ alg: 'ES256', kid: 'k1' })
        .setIssuer(issuer)
        .setAudience('api://graph')
        .setSubject('someone')
        .setExpirationTime('5m')
        .sign(privateKey);
    // Same header and claims, signed by a key the issuer never published.
    forge = (claims) =>
      new SignJWT(claims)
        .setProtectedHeader({ alg: 'ES256', kid: 'k1' })
        .setIssuer(issuer)
        .setAudience('api://graph')
        .setSubject('someone')
        .setExpirationTime('5m')
        .sign(other.privateKey);
    const verify = createVerifier(
      {
        issuer,
        audience: 'api://graph',
        tenantClaim: 'tid',
        roleClaim: 'roles',
        allowedRoles: ['staff'],
      },
      'internal',
      createLocalJWKSet({ keys: [jwk] }),
    );
    const server = createHttpServer(
      serveDeps({
        chat: recordedChat({
          report_kind: 'request',
          kind_quote: 'Please add',
          relations: [],
          question: null,
          model: 'ignored',
        }),
        skill: 'judge',
      }),
      verify,
      () => undefined,
    );
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => server.close();
  });
  afterAll(() => close());

  it('needs a valid token with a staff role; tenant and role come from it', async () => {
    expect((await fetch(`${base}/healthz`)).status).toBe(200);
    expect((await fetch(`${base}/triage`, { method: 'POST' })).status).toBe(
      401,
    );
    const customer = await sign({ roles: ['customer'], tid: 't1' });
    const denied = await fetch(`${base}/triage`, {
      method: 'POST',
      headers: { authorization: `Bearer ${customer}` },
      body: '{}',
    });
    expect(denied.status).toBe(403);
    const forged = await forge({ roles: ['staff'] });
    expect(
      (
        await fetch(`${base}/triage`, {
          method: 'POST',
          headers: { authorization: `Bearer ${forged}` },
        })
      ).status,
    ).toBe(401);
  });

  it('serves the MCP tools and the triage service', async () => {
    const token = await sign({ roles: ['staff'], tid: 't1' });
    const client = new Client({ name: 'e2e-http', version: '1' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
      }),
    );
    const caps11 = await call(client, 'list_capabilities', { snapshot: '1.0' });
    expect(caps11.snapshot).toBe('1.0');
    await client.close();

    const res = await fetch(`${base}/triage`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ report: 'Please add a CSV export of invoices' }),
    });
    expect(res.status).toBe(200);
    const result = await res.json();
    expect(result).toMatchObject({
      outcome: 'feature_request',
      model: 'recorded:judge',
    });
  });
});

describe('Phase 4: triage evaluation against Jira history', () => {
  it('plans, retrieves, scores recorded judgements and reports', async () => {
    cpSync(join(RECORDED, 'labels.json'), join(caps, 'triage', 'labels.json'));
    expect(await ok(runGraph(['eval-plan']))).toContain(
      'eval-plan: 6 cases (2 hand-labelled), 3 tickets skipped',
    );
    const plan = readJson('triage/eval/plan.json');
    expect(
      plan.cases.map(
        (c: { ticket: string; snapshot: string; label: string }) =>
          `${c.ticket} ${c.snapshot} ${c.label}`,
      ),
    ).toEqual([
      'INV-7 1.0 feature_request',
      'INV-10 1.0 feature_request',
      'INV-11 1.1 bug',
      'INV-12 1.1 works_as_designed',
      'INV-13 1.1 regression',
      'INV-14 1.0 unclear',
    ]);
    expect(await ok(runGraph(['eval-context']))).toContain(
      '6 contexts written',
    );
    const ctx7 = readJson('triage/eval/context/INV-7.json');
    expect(ctx7.snapshot).toBe('1.0');
    expect(
      ctx7.candidates.some(
        (c: { title: string }) => c.title === 'Lock an invoice',
      ),
    ).toBe(false);
    if (process.env.KIT_E2E_DUMP)
      cpSync(join(caps, 'triage'), process.env.KIT_E2E_DUMP, {
        recursive: true,
      });

    const noModel = await runGraph(['eval-judge']);
    expect(noModel.code).toBe(1);
    expect(noModel.err).toContain('LLM_PROVIDER is not set');
    cpSync(
      join(RECORDED, 'judgements'),
      join(caps, 'triage', 'eval', 'judgements'),
      {
        recursive: true,
      },
    );
    expect(await ok(runGraph(['eval-score']))).toContain(
      'eval-score: 6 of 6 scored, accuracy 100%, 0 disagreements, 0 missing',
    );
    const md = readFileSync(join(caps, 'triage/eval/report.md'), 'utf8');
    expect(md).toContain('| regression | 1 | 1 | 1 | 100% | 100% |');
    expect(md).toContain(
      '- INV-9: a Story resolved "Won\'t Do" names no outcome',
    );
    expect(await ok(runTools('validate'))).toContain('validate: ok');
    const status = await ok(runTools('status'));
    expect(status).toContain(
      'Phase 4 complete: graph loaded, triage evaluated',
    );
    expect(status).not.toContain('Hand-label');
  });
});
