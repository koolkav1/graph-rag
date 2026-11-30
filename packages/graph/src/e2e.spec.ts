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
import {
  EXAMPLE,
  exampleGit,
  examplePipeline,
} from '@graph-rag-kit/tools/testing';
import { createVerifier } from './auth.js';
import { main as graph } from './cli.js';
import { HashingEmbedder } from './fakes.js';
import { createMcpServer, type ClientReport } from './mcp.js';
import { MemoryStore } from './memory-store.js';
import { Neo4jStore } from './neo4j-store.js';
import type { GraphStore } from './store.js';
import { loadProjection } from './projection.js';
import { approvedRoadmap, Paths } from '@graph-rag-kit/tools/lib';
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

describe('Phase 5: gap analysis and roadmap', () => {
  // The hashing stand-in embedder scores on a lower scale than real models.
  const MATCH = ['--match-score', '0.68'];
  const RECORDED5 = join(EXAMPLE, 'recorded', 'roadmap');
  const signalIds = () =>
    readJson('roadmap/signals.json').signals.map((s: { id: string }) => s.id);
  const writeCaps = (rel: string, data: unknown) =>
    writeFileSync(join(caps, rel), JSON.stringify(data, null, 2) + '\n');
  const proposals = () => readJson('roadmap/proposals.json');
  const roadmapFile = () => readJson('roadmap/roadmap.json');
  const git = (...args: string[]) => exampleGit(caps, args);
  const commit = (message: string) => {
    git('add', '-A');
    git('commit', '-q', '-m', message);
  };
  const approved = () => approvedRoadmap(new Paths(caps)).map((i) => i.id);

  it('is named by status once the triage evaluation exists', async () => {
    const out = await ok(runTools('status'));
    expect(out).toContain('Phase 4 complete: graph loaded, triage evaluated');
    expect(out).toContain('Phase 5: gap analysis');
    expect(out).toContain('next (agent): Follow prompts/phase5-roadmap.md');
  });

  it('works from a graph that holds the tickets filed since', async () => {
    cpSync(
      join(EXAMPLE, 'jira', 'later.csv'),
      join(caps, 'inputs', 'jira', 'later.csv'),
    );
    await ok(runTools('jira-import', '--input', 'inputs/jira'));
    expect(await ok(runTools('status'))).toContain(
      'Follow prompts/phase3-graph.md',
    );
    expect(await ok(runGraph(['load']))).toContain(
      '1 units loaded, 2 unchanged, 0 removed, 2 texts embedded',
    );
  });

  it('computes the signals from the graph; without traffic, orphans say it was not checked', async () => {
    const r = await runGraph(['gaps', ...MATCH]);
    expect(r.code).toBe(0);
    expect(r.err).toContain('no inputs/traffic.json');
    expect(signalIds()).toContain('orphan:EP-0001');
    const orphan = readJson('roadmap/signals.json').signals.find(
      (s: { id: string }) => s.id === 'orphan:EP-0004',
    );
    expect(orphan.why).toContain('traffic was not checked');
  });

  it('keeps endpoints with traffic, and live integrations, off the retire list', async () => {
    cpSync(join(EXAMPLE, 'traffic.json'), join(caps, 'inputs', 'traffic.json'));
    expect(await ok(runGraph(['gaps', ...MATCH]))).toContain(
      'gaps: 6 signals at 1.1 (1 repeated ask, 1 declined, 1 parked, 1 asymmetry, 1 single client, 1 orphan); 3 endpoints kept off the retire list',
    );
    expect(signalIds()).toEqual([
      'repeated_ask:invoicing.locking',
      'declined:INV-9',
      'parked:INV-15',
      'asymmetry:invoicing-backend:api/invoices/{}/credit-notes',
      'single_client:invoicing.locking',
      'orphan:EP-0004',
    ]);
    const signals = readJson('roadmap/signals.json');
    const byId = Object.fromEntries(
      signals.signals.map((s: { id: string }) => [s.id, s]),
    );
    expect(signals.kept).toEqual([
      {
        endpoint_id: 'EP-0001',
        reason: expect.stringContaining('412 requests reached it'),
      },
      {
        // It has a screen too; its traffic alone keeps it.
        endpoint_id: 'EP-0002',
        reason: expect.stringContaining('57 requests reached it'),
      },
      {
        endpoint_id: 'EP-0003',
        reason: 'entry class health: has no screen by design',
      },
    ]);
    // INV-12 is placed by its triage, INV-16 by its nearest scenario.
    expect(byId['repeated_ask:invoicing.locking']).toMatchObject({
      tickets: ['INV-12', 'INV-16'],
      clients: ['Client A', 'Client B'],
    });
    expect(signals.tickets['INV-12'].via).toBe('triage');
    expect(signals.tickets['INV-16'].via).toBe('nearest');
    expect(byId['declined:INV-9'].nearest[0].score).toBeLessThan(0.68);
    expect(byId['single_client:invoicing.locking']).toMatchObject({
      also_reported_by: ['Client B'],
    });
    expect(
      byId['asymmetry:invoicing-backend:api/invoices/{}/credit-notes'],
    ).toMatchObject({
      endpoints: ['EP-0002'],
      ops_present: ['create'],
      ops_missing: ['list', 'read', 'update'],
    });
    expect(
      signals.capabilities.find(
        (c: { key: string }) => c.key === 'invoicing.credit-notes',
      ).footprint,
    ).toEqual({
      endpoints: 1,
      symbols: 4,
      db_objects: 0,
      components: 1,
      screens: 1,
      files: 3,
      scenarios: 3,
    });
    expect(await ok(runTools('validate'))).toContain('validate: ok');
  });

  it('checks proposals: evidence from their signals, quotes in Jira and the scenarios, nothing in use retired', async () => {
    cpSync(
      join(RECORDED5, 'proposals.json'),
      join(caps, 'roadmap', 'proposals.json'),
    );
    expect(await ok(runTools('check-roadmap'))).toContain('check-roadmap: ok');
    const good = proposals();
    const failsWith = async (
      edit: (p: typeof good) => void,
      ...expected: string[]
    ) => {
      const p = structuredClone(good);
      edit(p);
      writeCaps('roadmap/proposals.json', p);
      const r = await runTools('check-roadmap');
      expect(r.code).toBe(1);
      for (const e of expected) expect(r.err).toContain(e);
    };
    await failsWith(
      (p) =>
        (p.items[0].evidence.quotes[1].quote =
          'lock an invoice whenever they like'),
      '"lock an invoice whenever they like" is not in INV-16',
    );
    await failsWith(
      (p) => p.items[1].evidence.tickets.push('INV-1'),
      'cites ticket INV-1, which none of its signals holds',
    );
    await failsWith(
      (p) => (p.items[4].type = 'retire'),
      'single_client:invoicing.locking cannot support retiring: tickets from Client B also land on it',
    );
    await failsWith(
      (p) => p.items.splice(2, 1),
      'asymmetry:invoicing-backend:api/invoices/{}/credit-notes is neither cited by an item nor listed in not_proposed',
    );
    writeCaps('roadmap/proposals.json', good);
  });

  it('writes the roadmap with permanent ids; the retire item waits for a person', async () => {
    expect(await ok(runTools('roadmap'))).toContain(
      'roadmap: 5 items (5 new: RM-0001, RM-0002, RM-0003, RM-0004, RM-0005), 0 decisions reset by changed evidence, 0 withdrawn',
    );
    const items = roadmapFile().items;
    expect(
      items.map(
        (i: { id: string; type: string; key: string }) =>
          `${i.id} ${i.type} ${i.key}`,
      ),
    ).toEqual([
      'RM-0001 build month-end-locking',
      'RM-0002 build invoice-export',
      'RM-0003 build credit-note-history',
      'RM-0004 retire lock-endpoint',
      'RM-0005 generalise locking-for-all-clients',
    ]);
    expect(items[0].footprint).toMatchObject({ endpoints: 1, symbols: 3 });
    expect(items[1].footprint).toBeNull();
    expect(
      items.every(
        (i: { decision: { verdict: string } }) =>
          i.decision.verdict === 'pending',
      ),
    ).toBe(true);
    expect(await ok(runTools('validate'))).toContain('validate: ok');

    const status = await ok(runTools('status'));
    expect(status).toContain(
      'stage: Phase 5: 1 retire or merge items wait for a person',
    );
    expect(status).toContain(
      'next (person): Decide RM-0004 in roadmap/roadmap.json',
    );
    expect(status).toContain(
      'Decide the build and generalise items RM-0001, RM-0002, RM-0003, RM-0005',
    );
    expect(approved()).toEqual([]);

    const report = await ok(runTools('roadmap-report'));
    expect(report).toContain(
      '| RM-0004 | retire | Retire the unused lock endpoint | invoicing.locking | - | S | pending |',
    );
    expect(report).toContain(
      '- INV-16: "only be able to lock an invoice after month end"',
    );
    expect(report).toContain(
      '- EP-0003: entry class health: has no screen by design',
    );
  });

  it('takes decisions only from a pull request that changes nothing else', async () => {
    commit('Phase 5: roadmap proposals');
    git('checkout', '-q', '-b', 'decide');
    // A person reads each item's evidence, then signs with their login and
    // copies the evidence_hash they read.
    const decide = (
      rm: { evidence_hash: string; decision: Record<string, unknown> },
      verdict: string,
      note: string | null = null,
    ) =>
      Object.assign(rm.decision, {
        verdict,
        by: 'pat-doe',
        date: '2026-04-02',
        note,
        evidence_hash: rm.evidence_hash,
      });
    const roadmap = roadmapFile();
    decide(roadmap.items[0], 'accept');
    decide(roadmap.items[1], 'accept');
    decide(roadmap.items[2], 'defer');
    decide(
      roadmap.items[3],
      'reject',
      'Clients want locking; build the screen (RM-0001)',
    );
    decide(roadmap.items[4], 'accept');
    writeCaps('roadmap/roadmap.json', roadmap);
    commit('Decide the roadmap');
    expect(
      await ok(runTools('check-pr', '--base', 'main', '--author', 'pat-doe')),
    ).toContain('check-pr: ok');
    // In CI the pull request's author must be the one who signed.
    const other = await runTools(
      'check-pr',
      '--base',
      'main',
      '--author',
      'agent-bot',
    );
    expect(other.code).toBe(1);
    expect(other.err).toContain(
      'the decision on RM-0001 is signed "pat-doe" but the pull request is by agent-bot',
    );

    // The same decisions alongside a changed proposal are refused.
    const p = proposals();
    p.items[0].rationale += ' Agreed.';
    writeCaps('roadmap/proposals.json', p);
    commit('Reword and decide');
    const mixed = await runTools('check-pr', '--base', 'main');
    expect(mixed.code).toBe(1);
    expect(mixed.err).toContain(
      'decisions on RM-0001, RM-0002, RM-0003, RM-0004, RM-0005 are set in a pull request that also changes the roadmap',
    );
    git('reset', '-q', '--hard', 'HEAD~1');

    // A decision names who made it.
    const unsigned = roadmapFile();
    unsigned.items[0].decision.by = null;
    writeCaps('roadmap/roadmap.json', unsigned);
    expect((await runTools('validate')).code).toBe(1);
    git('checkout', '-q', '--', '.');

    const status = await ok(runTools('status'));
    expect(status).toContain(
      'Phase 5 complete: roadmap proposed, every retire and merge item decided',
    );
    expect(approved()).toEqual(['RM-0001', 'RM-0002', 'RM-0005']);
  });

  it('sends a decision back to pending when its evidence changes, and never lets the agent decide', async () => {
    git('checkout', '-q', 'main');
    git('merge', '-q', '--ff-only', 'decide');
    git('checkout', '-q', '-b', 'rerun');
    const p = proposals();
    p.items[0].size = 'M';
    p.items[0].size_reason =
      'A date check, and a client setting for when the month ends.';
    writeCaps('roadmap/proposals.json', p);
    expect(await ok(runTools('roadmap'))).toContain(
      '1 decisions reset by changed evidence (RM-0001)',
    );
    const rm1 = roadmapFile().items[0];
    expect(rm1.decision).toMatchObject({
      verdict: 'pending',
      by: null,
      previous: { verdict: 'accept', by: 'pat-doe', date: '2026-04-02' },
    });
    expect(approved()).toEqual(['RM-0002', 'RM-0005']);
    commit('Rerun the roadmap');
    expect(await ok(runTools('check-pr', '--base', 'main'))).toContain(
      'check-pr: ok',
    );

    // The agent's pull request cannot decide what it proposed.
    const r = roadmapFile();
    Object.assign(r.items[0].decision, {
      verdict: 'accept',
      by: 'agent',
      date: '2026-04-03',
      evidence_hash: r.items[0].evidence_hash,
    });
    writeCaps('roadmap/roadmap.json', r);
    commit('Accept my own proposal');
    const own = await runTools('check-pr', '--base', 'main');
    expect(own.code).toBe(1);
    expect(own.err).toContain(
      'decisions on RM-0001 are set in a pull request that also changes the roadmap',
    );
    git('reset', '-q', '--hard', 'HEAD~1');
  });
});
