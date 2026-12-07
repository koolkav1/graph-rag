// End to end, Phases 3 to 8, over the invented invoicing example: the
// kit-tools pipeline up to the end of Phase 2, then the graph load, MCP tools
// (internal and client), triage, the HTTP server with OIDC, the triage
// evaluation against Jira history, the gap analysis and roadmap, the chat
// design (Stitch stood in by recorded screens), the chat panel's draft pull
// request, the user jobs, and the first screens of the redesign (ranked,
// approved by a person, designed), and the API contract of each snapshot,
// loaded into the graph. Recorded judgements stand in for the model
// and a hashing embedder for the embedding model (D38); the store is the
// in-memory one. neo4j.spec.ts runs the store contract against a real Neo4j.

import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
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
  exampleAddRelease,
  exampleGit,
  examplePipeline,
  type ExamplePrs,
  exampleWalk12,
} from '@graph-rag-kit/tools/testing';
import { createVerifier } from './auth.js';
import { main as graph } from './cli.js';
import { HashingEmbedder } from './fakes.js';
import { createMcpServer, type ClientReport } from './mcp.js';
import { MemoryStore } from './memory-store.js';
import { Neo4jStore } from './neo4j-store.js';
import type { GraphStore } from './store.js';
import { loadProjection } from './projection.js';
import {
  approvedRoadmap,
  contractsStatus,
  Paths,
  readYaml,
  screensState,
  toYaml,
} from '@graph-rag-kit/tools/lib';
import type { ChatModel } from './providers.js';
import { createHttpServer, retrieverFor, type ServeDeps } from './server.js';
import type { StitchApi } from './stitch.js';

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
let prs: ExamplePrs;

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
  prs = await examplePipeline(work, caps, async (...args) =>
    ok(runTools(...args)),
  );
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

describe('Phase 5.5: the chat design', () => {
  const RECORDED55 = join(EXAMPLE, 'recorded', 'redesign', 'chat');
  const git = (...args: string[]) => exampleGit(caps, args);
  const brief = () => readJson('redesign/chat/brief.json');
  const writeCaps = (rel: string, data: unknown) =>
    writeFileSync(join(caps, rel), JSON.stringify(data, null, 2) + '\n');

  /** Stitch, stood in by the recorded screens; the first call drops and one is rate limited. */
  function fakeStitch() {
    const calls: { prompt: string; device: string }[] = [];
    const ids: string[] = [];
    const byId = new Map<string, string>();
    let dropped = false;
    let limited = false;
    const keyOf = (prompt: string) =>
      brief().screens.find((s: { prompt: string }) =>
        prompt.startsWith(s.prompt),
      ).key as string;
    const api: StitchApi & { calls: typeof calls; systems: string[] } = {
      calls,
      systems: [],
      createProject: async () => 'project-1',
      createDesignSystem: async (_p, input) => {
        api.systems.push(input.styleGuidelines);
        return 'ds-1';
      },
      async generate(_p, prompt, o) {
        calls.push({ prompt, device: o.device });
        const key = keyOf(prompt);
        const id = `screen-${key}`;
        if (!dropped) {
          // The connection drops, but Stitch finishes the screen anyway.
          dropped = true;
          ids.push(id);
          byId.set(id, key);
          throw Object.assign(new Error('Connection closed'), {
            code: 'NETWORK_ERROR',
          });
        }
        if (key === 'chat-error' && !limited) {
          limited = true;
          throw Object.assign(new Error('Quota'), { code: 'RATE_LIMITED' });
        }
        ids.push(id);
        byId.set(id, key);
        return { screenId: id, htmlUrl: `html:${key}`, imageUrl: `png:${key}` };
      },
      screenIds: async () => [...ids],
      screen: async (_p, id) => ({
        screenId: id,
        htmlUrl: `html:${byId.get(id)}`,
        imageUrl: `png:${byId.get(id)}`,
      }),
      download: async (url) => {
        const [kind, key] = url.split(':');
        return readFileSync(
          join(
            RECORDED55,
            'stitch',
            key,
            kind === 'html' ? 'source.html' : 'screenshot.png',
          ),
        );
      },
      close: async () => undefined,
    };
    return api;
  }
  const stitchDeps = (api: StitchApi) => ({
    store,
    embedder,
    chat: null,
    stitch: api,
    sleep: async () => undefined,
  });
  async function runStitch(api: StitchApi, ...args: string[]) {
    const out: string[] = [];
    const err: string[] = [];
    const code = await graph(
      ['stitch', ...args, '--root', caps],
      graphEnv,
      { out: (l: string) => out.push(l), err: (l: string) => err.push(l) },
      stitchDeps(api),
    );
    return { code, out: out.join('\n'), err: err.join('\n') };
  }

  it('is named by status once every retire and merge item is decided', async () => {
    const out = await ok(runTools('status'));
    expect(out).toContain('Phase 5 complete');
    expect(out).toContain('next (agent): Follow prompts/phase55-design.md');
  });

  it('starts without a design tool, but says one is needed once the brief exists', async () => {
    const r = await runTools('preflight', '--phase', 'design');
    expect(r.code).toBe(0);
    expect(r.out).toContain(
      'warn  stitch: not configured: once the brief is written, a person exports every screen from Claude Design',
    );
    expect(r.out).toContain(
      'ok    roadmap: every retire and merge item decided',
    );
    expect(r.out).toContain('warn  tokens: no inputs/design/tokens.json');
  });

  it('turns the company tokens into the theme and DESIGN.md', async () => {
    mkdirSync(join(caps, 'inputs', 'design'), { recursive: true });
    cpSync(
      join(EXAMPLE, 'design', 'tokens.json'),
      join(caps, 'inputs', 'design', 'tokens.json'),
    );
    expect(await ok(runTools('design-theme'))).toContain(
      'wrote redesign/theme.css and redesign/DESIGN.md from inputs/design/tokens.json: 15 tokens',
    );
    expect(readFileSync(join(caps, 'redesign', 'theme.css'), 'utf8')).toContain(
      '--color-status-bug: #b91c1c;',
    );
    expect(await ok(runTools('design-theme', '--check'))).toContain('ok');
    writeFileSync(join(caps, 'redesign', 'DESIGN.md'), 'edited\n');
    const r = await runTools('design-theme', '--check');
    expect(r.code).toBe(1);
    expect(r.err).toContain(
      'redesign/DESIGN.md differs from inputs/design/tokens.json',
    );
    await ok(runTools('design-theme'));
  });

  it('checks the brief: every state and outcome, real fields, quotes found, nothing internal for clients', async () => {
    mkdirSync(join(caps, 'redesign', 'chat'), { recursive: true });
    cpSync(
      join(RECORDED55, 'brief.json'),
      join(caps, 'redesign', 'chat', 'brief.json'),
    );
    expect(await ok(runTools('check-brief'))).toContain('check-brief: ok');

    const b = brief();
    const good = JSON.stringify(b);
    b.screens = b.screens.filter(
      (s: { key: string }) => s.key !== 'chat-result-regression',
    );
    const open = b.screens.find((s: { key: string }) => s.key === 'chat-open');
    open.examples[0].quote = 'Issue a refund against a paid invoice';
    const answer = b.screens.find(
      (s: { key: string }) => s.key === 'chat-screen-answer',
    );
    answer.shows.push('similar_tickets', 'price');
    answer.examples.push({
      source: 'INV-3',
      quote: 'Credit notes for paid invoices',
    });
    writeCaps('redesign/chat/brief.json', b);
    const r = await runTools('check-brief');
    expect(r.code).toBe(1);
    for (const p of [
      'screen "chat-open": "Issue a refund against a paid invoice" is not in scenario invoicing.credit-notes.b7cc',
      'screen "chat-screen-answer": a client sees this state, but "similar_tickets" is internal only',
      'screen "chat-screen-answer": shows "price", which no answer of the triage service has',
      'screen "chat-screen-answer": a client sees this state, so its examples quote scenarios, not ticket INV-3',
      'no result state for "regression" for the internal audience',
      'no result state for "regression" for the client audience',
    ])
      expect(r.err).toContain(p);
    writeFileSync(
      join(caps, 'redesign', 'chat', 'brief.json'),
      JSON.stringify(JSON.parse(good), null, 2) + '\n',
    );
  });

  it('runs Stitch with polling and retries, then resumes without generating anything twice', async () => {
    const api = fakeStitch();
    const r = await runStitch(api, '--max-wait', '60', '--poll', '1');
    expect(r.code).toBe(0);
    expect(r.out).toContain(
      'stitch: 12 generated, 0 already done or exported, 0 failed',
    );
    expect(r.err).toContain(
      'chat-closed: attempt 1: dropped: Connection closed',
    );
    expect(r.err).toContain('chat-error: attempt 1: rate: Quota');
    // The design system and every prompt carry DESIGN.md.
    expect(api.systems[0]).toContain('## 2. Color Palette & Roles');
    expect(api.calls[0].prompt).toContain('Follow this design system exactly');
    const record = readJson('redesign/chat/stitch.json');
    expect(record.project_id).toBe('project-1');
    expect(record.design_system.id).toBe('ds-1');
    expect(record.screens['chat-closed']).toMatchObject({
      status: 'done',
      screen_id: 'screen-chat-closed',
      attempts: 1,
    });
    expect(record.screens['chat-error'].attempts).toBe(2);
    expect(
      existsSync(
        join(
          caps,
          'redesign',
          'chat',
          'designs',
          'chat-open',
          'screenshot.png',
        ),
      ),
    ).toBe(true);

    const again = fakeStitch();
    const r2 = await runStitch(again);
    expect(r2.out).toContain(
      'stitch: 0 generated, 12 already done or exported, 0 failed',
    );
    expect(again.calls).toEqual([]);
  });

  it('stops at once on a sign-in error and records the failure', async () => {
    const api = fakeStitch();
    api.generate = async () => {
      throw Object.assign(new Error('bad key'), { code: 'AUTH_FAILED' });
    };
    const b = brief();
    b.screens[0].prompt += ' Slightly larger.';
    writeCaps('redesign/chat/brief.json', b);
    const kept = readFileSync(join(caps, 'redesign', 'chat', 'brief.json'));
    const r = await runStitch(api, '--screens', 'chat-closed');
    expect(r.code).toBe(1);
    expect(r.out).toContain('1 failed (chat-closed)');
    expect(
      readJson('redesign/chat/stitch.json').screens['chat-closed'],
    ).toMatchObject({
      status: 'failed',
      attempts: 1,
      error: 'bad key',
    });
    writeFileSync(join(caps, 'redesign', 'chat', 'brief.json'), kept);
    // A rerun with the brief as it was generates that one screen again.
    expect(
      (await runStitch(fakeStitch(), '--screens', 'chat-closed')).out,
    ).toContain('stitch: 1 generated, 0 already done or exported, 0 failed');
  });

  it('normalizes every design onto the tokens; a Claude Design export takes the place of Stitch', async () => {
    // A person exported one state from Claude Design by hand (D35).
    const exported = join(
      caps,
      'redesign',
      'inputs',
      'claude-design',
      'chat-error',
    );
    mkdirSync(exported, { recursive: true });
    writeFileSync(
      join(exported, 'index.html'),
      '<!doctype html><html><head><title>Error</title></head><body class="bg-surface-page font-body"><p class="text-status-bug" style="border-color: #e2e8f0">The assistant could not be reached right now.</p></body></html>\n',
    );
    const out = await ok(runTools('normalize-design'));
    expect(out).toContain('chat-error (claude-design): 0 classes renamed');
    expect(out).toContain('normalize-design: 12 screens normalized');
    const record = readJson(
      'redesign/chat/designs/chat-result-bug/normalize.json',
    );
    expect(record).toMatchObject({
      source: 'stitch',
      tokens: { path: 'inputs/design/tokens.json', provisional: false },
      unmapped: [],
      arbitrary: ['max-w-[420px]'],
    });
    const error = readFileSync(
      join(
        caps,
        'redesign',
        'chat',
        'designs',
        'chat-error',
        'normalized.html',
      ),
      'utf8',
    );
    expect(error).toContain('style="border-color: var(--color-border-subtle)"');
    expect(await ok(runTools('normalize-design', '--check'))).toContain('ok');

    const path = join(
      caps,
      'redesign',
      'chat',
      'designs',
      'chat-open',
      'normalized.html',
    );
    const kept = readFileSync(path, 'utf8');
    writeFileSync(path, kept.replace('bg-brand-primary', 'bg-[#1d4ed8]'));
    const r = await runTools('normalize-design', '--check');
    expect(r.code).toBe(1);
    expect(r.err).toContain(
      'redesign/chat/designs/chat-open/normalized.html differs',
    );
    writeFileSync(path, kept);
  });

  it('passes ci, and status moves on to the chat panel', async () => {
    expect(await ok(runTools('validate'))).toContain('ok');
    expect(await ok(runTools('ci'))).toContain('ci: all gates passed');
    const out = await ok(runTools('status'));
    expect(out).toContain(
      'Phase 5.5 complete: chat designs normalized; Phase 6: chat panel',
    );
    expect(out).toContain('next (agent): Follow prompts/phase6-chat.md');
    expect(out).toContain(
      'prompts/phase6-jobs.md (use cases and user jobs) can run alongside',
    );
    git('add', '-A');
    git('commit', '-q', '-m', 'Phase 5.5: chat designs');
  });
});

describe('Phase 6: the chat panel in the existing frontend', () => {
  const PANEL = join(EXAMPLE, 'recorded', 'redesign', 'chat', 'panel');
  const frontend = join(work, 'invoicing-frontend');
  const origin = join(work, 'frontend-origin.git');
  const ghLog = join(work, 'gh-args.json');
  const fakeGh = join(work, 'fake-gh.mjs');
  const env = () => ({
    ...graphEnv,
    KIT_GH: fakeGh,
    GIT_AUTHOR_NAME: 'Kit Agent',
    GIT_AUTHOR_EMAIL: 'agent@example.com',
    GIT_COMMITTER_NAME: 'Kit Agent',
    GIT_COMMITTER_EMAIL: 'agent@example.com',
  });
  async function tools6(...args: string[]) {
    const out: string[] = [];
    const err: string[] = [];
    const code = await tools([...args, '--root', caps], env(), {
      out: (l: string) => out.push(l),
      err: (l: string) => err.push(l),
    });
    return { code, out: out.join('\n'), err: err.join('\n') };
  }
  const copyPanel = (dir: string) => cpSync(PANEL, dir, { recursive: true });

  beforeAll(() => {
    // The frontend's remote, where the one branch goes; and a stand-in for gh.
    exampleGit(work, ['init', '-q', '--bare', origin]);
    exampleGit(frontend, ['remote', 'add', 'origin', origin]);
    writeFileSync(
      fakeGh,
      `#!/usr/bin/env node\nimport { readFileSync, writeFileSync } from 'node:fs';\nconst args = process.argv.slice(2);\nif (args[0] === 'auth') process.exit(0);\nconst body = readFileSync(args[args.indexOf('--body-file') + 1], 'utf8');\nwriteFileSync(${JSON.stringify(ghLog)}, JSON.stringify({ args, body }));\nconsole.log('https://github.com/example-org/invoicing-frontend/pull/12');\n`,
      { mode: 0o755 },
    );
  });

  it("records the existing app's conventions from its source before any code is written", async () => {
    const out = await ok(tools6('detect-conventions'));
    expect(out).toContain('invoicing-frontend at');
    const c = readJson('redesign/conventions/invoicing-frontend.json');
    expect(c.framework).toMatchObject({ name: 'angular', version: '21' });
    expect(c.framework.evidence[0]).toMatchObject({
      file: 'package.json',
      snippet: '    "@angular/core": "^21.0.0",',
    });
    expect(c.styling).toEqual({ language: 'css', tailwind: null });
    expect(c.packages.state).toEqual([]);
    expect(
      Object.fromEntries(
        c.rules.map((r: { rule: string; value: string }) => [r.rule, r.value]),
      ),
    ).toEqual({
      'standalone-components': 'yes',
      'signal-inputs': 'yes',
      'control-flow-blocks': 'unknown',
      'inject-function': 'yes',
      'on-push': 'mixed',
      'component-file-suffix': 'yes',
    });
    expect(c.layout).toEqual({
      app_dir: 'src/app',
      chat_dir: 'src/app/chat',
      mount: 'src/app/app.component.ts',
      config: 'src/app/app.config.ts',
      environments: ['src/environments/environment.ts'],
    });
    expect(await ok(tools6('detect-conventions', '--check'))).toContain('ok');
  });

  it('passes preflight with the target branch, the designs and gh', async () => {
    const r = await tools6('preflight', '--phase', 'chat');
    expect(r.out).toContain('ok    target branch: main at');
    expect(r.out).toContain('ok    chat designs: 12 normalized');
    expect(r.out).toContain('ok    gh: signed in');
    // Every check passes but the Node version on runtimes older than 24.
    expect(
      r.out
        .split('\n')
        .filter((l) => l.startsWith('FAIL') && !l.startsWith('FAIL  node')),
    ).toEqual([]);
  });

  it("checks the panel: only allowed files, the client untouched, the app's conventions followed", async () => {
    const dir = (await ok(tools6('chat-scaffold'))).trim();
    expect(
      readFileSync(join(dir, 'src/app/chat/chat-client.ts'), 'utf8'),
    ).toContain("The graph-rag kit's chat client");
    const empty = await tools6('check-chat', '--work', dir);
    expect(empty.code).toBe(1);
    expect(empty.err).toContain('no panel under src/app/chat/');
    expect(empty.err).toContain('the panel is not wired in');

    copyPanel(dir);
    const ts = join(dir, 'src/app/chat/chat-panel.component.ts');
    const good = readFileSync(ts, 'utf8');
    writeFileSync(
      ts,
      good
        .replace(
          "import { Router } from '@angular/router';",
          "import { Router } from '@angular/router';\nimport { marked } from 'marked';",
        )
        .replace(
          'readonly open = signal(false);',
          '@Input() title = "";\n  readonly open = signal(false);\n  private x: any;',
        ),
    );
    writeFileSync(join(dir, 'src/app/chat/chat-client.ts'), '// mine\n');
    writeFileSync(join(dir, 'package.json'), '{}\n');
    writeFileSync(join(dir, 'src/main.ts'), '// changed\n');
    const bad = await tools6('check-chat', '--work', dir);
    expect(bad.code).toBe(1);
    for (const p of [
      'package.json: changed; the panel adds no dependencies',
      'src/main.ts: changed; only src/app/app.component.ts, src/app/app.config.ts, src/environments/environment.ts may change',
      "src/app/chat/chat-client.ts differs from the kit's; never edit it",
      'src/app/chat/chat-panel.component.ts: uses `any`',
      'src/app/chat/chat-panel.component.ts: uses @Input/@Output; the app uses signal inputs',
      'src/app/chat/chat-panel.component.ts: imports marked, which is not a dependency of the app',
    ])
      expect(bad.err).toContain(p);
    rmSync(dir, { recursive: true, force: true });
  });

  it('refuses a clone the builder switched branch or committed in, and a client that is a link', async () => {
    const dir = (await ok(tools6('chat-scaffold'))).trim();
    copyPanel(dir);
    exampleGit(dir, ['checkout', '-q', '-B', 'main']);
    const moved = await tools6('check-chat', '--work', dir);
    expect(moved.code).toBe(1);
    expect(moved.err).toContain(
      'the clone is on "main"; the panel goes on "kit/chat-panel-1.1"',
    );
    exampleGit(dir, ['checkout', '-q', 'kit/chat-panel-1.1']);
    exampleGit(dir, ['add', '-A']);
    exampleGit(dir, ['commit', '-q', '-m', 'mine']);
    const committed = await tools6('check-chat', '--work', dir);
    expect(committed.code).toBe(1);
    expect(committed.err).toContain(
      'the clone has commits chat-pr did not make',
    );
    rmSync(dir, { recursive: true, force: true });

    const linked = (await ok(tools6('chat-scaffold'))).trim();
    copyPanel(linked);
    const client = join(linked, 'src/app/chat/chat-client.ts');
    const kitCopy = join(work, 'kit-chat-client.ts');
    cpSync(client, kitCopy);
    rmSync(client);
    symlinkSync(kitCopy, client);
    const link = await tools6('check-chat', '--work', linked);
    expect(link.code).toBe(1);
    expect(link.err).toContain(
      'src/app/chat/chat-client.ts: a symbolic link; the panel adds plain files',
    );
    rmSync(linked, { recursive: true, force: true });
  });

  it('opens one draft pull request against the configured branch, with the disclaimer', async () => {
    const dir = (await ok(tools6('chat-scaffold'))).trim();
    copyPanel(dir);
    expect(await ok(tools6('check-chat', '--work', dir))).toContain(
      'check-chat: ok',
    );
    // A failed push is reported, and a rerun on the same clone carries on
    // without a second commit. Local tags never travel with the branch.
    exampleGit(dir, ['config', 'push.followTags', 'true']);
    exampleGit(dir, ['tag', '-a', 'local-only', '-m', 'local']);
    exampleGit(dir, ['remote', 'set-url', 'origin', join(work, 'nowhere.git')]);
    const failed = await tools6(
      'chat-pr',
      '--work',
      dir,
      '--model',
      'recorded-chat-panel-builder',
    );
    expect(failed.code).toBe(1);
    expect(failed.err).toContain('never do that yourself');
    exampleGit(dir, ['remote', 'set-url', 'origin', origin]);
    expect(
      await ok(
        tools6(
          'chat-pr',
          '--work',
          dir,
          '--model',
          'recorded-chat-panel-builder',
        ),
      ),
    ).toContain(
      'draft pull request: https://github.com/example-org/invoicing-frontend/pull/12',
    );
    const pr = readJson('redesign/chat/pull-request.json');
    expect(pr).toMatchObject({
      repo: 'invoicing-frontend',
      base: 'main',
      branch: 'kit/chat-panel-1.1',
      draft: true,
      url: 'https://github.com/example-org/invoicing-frontend/pull/12',
      files: [
        'src/app/app.component.ts',
        'src/app/chat/chat-client.ts',
        'src/app/chat/chat-panel.component.css',
        'src/app/chat/chat-panel.component.html',
        'src/app/chat/chat-panel.component.ts',
        'src/environments/environment.ts',
      ],
    });
    // One branch on the remote, holding the panel; nothing else changed there.
    expect(exampleGit(origin, ['branch', '--list'])).toBe('kit/chat-panel-1.1');
    expect(exampleGit(origin, ['tag', '--list'])).toBe('');
    expect(
      exampleGit(origin, [
        'rev-list',
        '--count',
        `${pr.base_commit}..kit/chat-panel-1.1`,
      ]),
    ).toBe('1');
    expect(
      exampleGit(origin, ['log', '-1', '--format=%s', 'kit/chat-panel-1.1']),
    ).toBe('Add the chat panel (graph-rag kit, Phase 6)');
    const gh = JSON.parse(readFileSync(ghLog, 'utf8'));
    expect(gh.args).toEqual(
      expect.arrayContaining([
        'pr',
        'create',
        '--draft',
        '--base',
        'main',
        '--repo',
        'example-org/invoicing-frontend',
      ]),
    );
    expect(gh.body).toContain(
      'Stitch can hallucinate, and these designs will not be perfect',
    );
    expect(gh.body).toContain('signal-inputs: yes');
    // The source checkout itself is untouched.
    expect(exampleGit(frontend, ['status', '--porcelain'])).toBe('');
    rmSync(dir, { recursive: true, force: true });
    const out = await ok(runTools('status'));
    expect(out).toContain('Phase 6: use cases and user jobs');
    expect(out).toContain('next (agent): Follow prompts/phase6-jobs.md');
  });

  it('serves "what does this screen do?" to allowed browser origins, through the projection for clients', async () => {
    const principal = { subject: 'u', tenant: 'tenant-b', roles: ['staff'] };
    const listen = async (deps: ServeDeps) => {
      const server = createHttpServer(
        deps,
        async () => principal,
        () => undefined,
      );
      await new Promise<void>((r) => server.listen(0, r));
      return {
        server,
        base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      };
    };
    const { server, base } = await listen(
      serveDeps({ allowedOrigins: ['https://app.example.com'] }),
    );
    try {
      const res = await fetch(`${base}/screen?route=/invoices/42/credit`, {
        headers: {
          origin: 'https://app.example.com',
          authorization: 'Bearer x',
        },
      });
      expect(res.status).toBe(200);
      expect(res.headers.get('access-control-allow-origin')).toBe(
        'https://app.example.com',
      );
      const body = (await res.json()) as {
        route: string;
        routes: string[];
        scenarios: { title: string }[];
      };
      expect(body.route).toBe('invoices/42/credit');
      expect(body.routes).toEqual(['invoices/:id/credit']);
      expect(body.scenarios.map((s: { title: string }) => s.title)).toEqual([
        'Reject a credit note larger than the invoice total',
        'Reject a credit note for an unpaid invoice',
        'Issue a credit note against a paid invoice',
      ]);
      const pre = await fetch(`${base}/triage`, {
        method: 'OPTIONS',
        headers: { origin: 'https://evil.example.com' },
      });
      expect(pre.status).toBe(403);
      expect(pre.headers.get('access-control-allow-origin')).toBeNull();
      const ok204 = await fetch(`${base}/triage`, {
        method: 'OPTIONS',
        headers: { origin: 'https://app.example.com' },
      });
      expect(ok204.status).toBe(204);
      expect(ok204.headers.get('access-control-allow-headers')).toContain(
        'authorization',
      );
    } finally {
      server.close();
    }
    // A client sees the screen through the projection: no ids beyond its own.
    const client = await listen(
      serveDeps({
        audience: 'client',
        projection: loadProjection(new Paths(caps)),
      }),
    );
    try {
      const body = (await (
        await fetch(`${client.base}/screen?route=invoices/:id/credit`, {
          headers: { authorization: 'Bearer x' },
        })
      ).json()) as { scenarios: unknown[] };
      expect(body.scenarios).toHaveLength(3);
      expect(JSON.stringify(body)).not.toMatch(/INV-|EP-0|Client [ABC]/);
    } finally {
      client.server.close();
    }
  });
});

describe('Phase 6: use cases and user jobs', () => {
  const RECORDED6 = join(EXAMPLE, 'recorded', 'redesign', 'jobs');
  const git = (...args: string[]) => exampleGit(caps, args);
  const writeCaps = (rel: string, data: unknown) =>
    writeFileSync(join(caps, rel), JSON.stringify(data, null, 2) + '\n');

  it("gathers each capability's facts by script, shaped only by accepted roadmap items", async () => {
    expect(await ok(runTools('job-inputs'))).toContain(
      '3 capabilities for the job-analyst; 0 left out by accepted retire items; 0 accepted merges',
    );
    const inputs = readJson('redesign/jobs/inputs.json');
    expect(
      inputs.capabilities.map(
        (c: { key: string; roles: string[]; open: boolean }) => [
          c.key,
          c.roles,
          c.open,
        ],
      ),
    ).toEqual([
      ['invoicing.credit-notes', ['Finance.Write'], false],
      ['invoicing.invoices', [], true],
      ['invoicing.locking', ['Finance.Admin'], false],
    ]);
    expect(inputs.capabilities[0].screens).toEqual(['invoices/:id/credit']);
    expect(inputs.capabilities[2].tickets).toEqual([
      'INV-11',
      'INV-12',
      'INV-16',
      'INV-7',
    ]);
  });

  it("checks the job-analyst's jobs: real roles and scenarios, quotes found, every capability placed", async () => {
    cpSync(
      join(RECORDED6, 'jobs.json'),
      join(caps, 'redesign', 'jobs', 'jobs.json'),
    );
    expect(await ok(runTools('check-jobs'))).toContain('check-jobs: ok');
    const jobs = readJson('redesign/jobs/jobs.json');
    const good = JSON.stringify(jobs);
    jobs.jobs[0].role = 'Finance.Admin';
    jobs.jobs[0].use_cases[1].quotes[0].quote = 'Issue a refund';
    jobs.jobs[0].use_cases[1].scenarios.push('invoicing.locking.c23d');
    jobs.jobs = jobs.jobs.filter(
      (j: { capabilities: string[] }) =>
        !j.capabilities.includes('invoicing.locking'),
    );
    writeCaps('redesign/jobs/jobs.json', jobs);
    const r = await runTools('check-jobs');
    expect(r.code).toBe(1);
    for (const p of [
      'job "resolve-a-billing-query": role "Finance.Admin" is not a role of its capabilities\' endpoints (Finance.Write',
      'use case "credit-a-paid-invoice": "Issue a refund" is not in scenario invoicing.credit-notes.b7cc',
      'use case "credit-a-paid-invoice": scenario invoicing.locking.c23d is not in the job\'s capabilities',
      'invoicing.locking is neither in a job nor set aside with a reason',
    ])
      expect(r.err).toContain(p);
    writeFileSync(
      join(caps, 'redesign', 'jobs', 'jobs.json'),
      JSON.stringify(JSON.parse(good), null, 2) + '\n',
    );
  });

  it('drops what a person accepted to retire, and nothing a person did not accept', async () => {
    git('add', '-A');
    git('commit', '-q', '-m', 'Phase 6: chat panel and user jobs');
    // RM-0004 (retire the lock endpoint) was rejected, so locking stays in.
    const before = readJson('redesign/jobs/inputs.json');
    expect(before.excluded).toEqual([]);
    // A person accepts it in a pull request of their own.
    const roadmap = readJson('roadmap/roadmap.json');
    const rm4 = roadmap.items.find((i: { id: string }) => i.id === 'RM-0004');
    Object.assign(rm4.decision, {
      verdict: 'accept',
      by: 'pat-doe',
      date: '2026-04-05',
      note: null,
      evidence_hash: rm4.evidence_hash,
    });
    writeCaps('roadmap/roadmap.json', roadmap);
    const r = await runTools('check-jobs');
    expect(r.code).toBe(1);
    expect(r.err).toContain(
      'redesign/jobs/inputs.json differs from what job-inputs gives now',
    );
    expect(r.err).toContain(
      'job "close-the-month": invoicing.locking is left out: every endpoint is retired by RM-0004, accepted on the roadmap',
    );
    expect(await ok(runTools('status'))).toContain(
      'Phase 6: the user jobs are behind the roadmap or the signals',
    );
    git('checkout', '-q', '--', 'roadmap/roadmap.json');
  });

  it('passes ci, and status moves on to Phase 7 while a person reviews the draft pull request', async () => {
    expect(await ok(runTools('ci'))).toContain('ci: all gates passed');
    const out = await ok(runTools('status'));
    expect(out).toContain(
      'Phase 6 complete: chat panel draft pull request opened, use cases and user jobs proposed; Phase 7',
    );
    expect(out).toContain('next (agent): Follow prompts/phase7-screens.md');
    expect(out).toContain(
      'also pending: Review the chat panel draft pull request https://github.com/example-org/invoicing-frontend/pull/12',
    );
    expect(out).toContain(
      'also pending: Check redesign/jobs/jobs.json with two or three users or support staff before approving the screens',
    );
    expect(readdirSync(join(caps, 'redesign')).sort()).toEqual([
      'DESIGN.md',
      'chat',
      'conventions',
      'inputs',
      'jobs',
      'theme.css',
    ]);
  });
});

describe('Phase 7: the first screens of the redesign', () => {
  const RECORDED7 = join(EXAMPLE, 'recorded', 'redesign', 'screens');
  const git = (...args: string[]) => exampleGit(caps, args);
  const commit = (message: string) => {
    git('add', '-A');
    git('commit', '-q', '-m', message);
  };
  const writeCaps = (rel: string, data: unknown) =>
    writeFileSync(join(caps, rel), JSON.stringify(data, null, 2) + '\n');
  const recorded = (name: string) =>
    JSON.parse(readFileSync(join(RECORDED7, name), 'utf8'));
  const APPROVED = [
    'close-the-month',
    'correct-a-closed-month',
    'resolve-a-billing-query',
    'check-an-invoice',
    'explain-a-rejected-credit-note',
  ];

  /** Stitch, stood in by the recorded screens. */
  function fakeStitch() {
    const calls: string[] = [];
    const ids: string[] = [];
    const keyOf = (prompt: string) =>
      readJson('redesign/screens/brief.json').screens.find(
        (s: { prompt: string }) => prompt.startsWith(s.prompt),
      ).key as string;
    const api: StitchApi & { calls: string[] } = {
      calls,
      createProject: async () => 'project-7',
      createDesignSystem: async () => 'ds-7',
      async generate(_p, prompt) {
        const key = keyOf(prompt);
        calls.push(key);
        ids.push(key);
        return {
          screenId: key,
          htmlUrl: `html:${key}`,
          imageUrl: `png:${key}`,
        };
      },
      screenIds: async () => [...ids],
      screen: async (_p, id) => ({
        screenId: id,
        htmlUrl: `html:${id}`,
        imageUrl: `png:${id}`,
      }),
      download: async (url) => {
        const [kind, key] = url.split(':');
        return readFileSync(
          join(
            RECORDED7,
            'stitch',
            key,
            kind === 'html' ? 'source.html' : 'screenshot.png',
          ),
        );
      },
      close: async () => undefined,
    };
    return api;
  }
  async function runStitch(api: StitchApi, ...args: string[]) {
    const out: string[] = [];
    const err: string[] = [];
    const code = await graph(
      ['stitch', '--subject', 'screens', ...args, '--root', caps],
      graphEnv,
      { out: (l: string) => out.push(l), err: (l: string) => err.push(l) },
      {
        store,
        embedder,
        chat: null,
        stitch: api,
        sleep: async () => undefined,
      },
    );
    return { code, out: out.join('\n'), err: err.join('\n') };
  }

  it('starts from the jobs once Phase 6 is done; preflight waits for no person yet', async () => {
    // What Phase 6 left is the main branch from here on.
    git('checkout', '-q', '-B', 'main');
    const r = await runTools('preflight', '--phase', 'redesign');
    expect(r.code).toBe(0);
    for (const line of [
      'ok    theme: redesign/theme.css exists',
      'ok    jobs: user jobs pass check-jobs',
      'warn  screens: no approval counts yet (the jobs are not ranked yet)',
    ])
      expect(r.out).toContain(line);
  });

  it("gathers each job's ticket volume, clients and entry points by script", async () => {
    git('checkout', '-q', '-b', 'rank');
    expect(await ok(runTools('screen-inputs'))).toContain(
      '6 jobs for the screen-ranker; 5 screens to propose',
    );
    const inputs = readJson('redesign/screens/inputs.json');
    expect(
      Object.fromEntries(
        inputs.jobs.map(
          (j: { key: string; measures: Record<string, number> }) => [
            j.key,
            Object.values(j.measures),
          ],
        ),
      ),
    ).toEqual({
      'check-an-invoice': [1, 1, 1],
      'close-the-month': [4, 2, 1],
      'correct-a-closed-month': [5, 2, 2],
      'explain-a-rejected-credit-note': [1, 1, 1],
      'issue-a-credit-note': [1, 1, 1],
      'resolve-a-billing-query': [2, 2, 2],
    });
    expect(
      inputs.jobs[2].entry_points.map((e: { id: string }) => e.id),
    ).toEqual(['EP-0002', 'EP-0004']);
    // The recorded approval was made on exactly this evidence.
    expect(inputs.evidence_hash).toBe(recorded('decision.json').evidence_hash);
  });

  it('checks the ranking: every job once, against the numbers only with a reason', async () => {
    cpSync(
      join(RECORDED7, 'ranking.json'),
      join(caps, 'redesign', 'screens', 'ranking.json'),
    );
    expect(await ok(runTools('check-screens'))).toBe('check-screens: ok');
    const ranking = recorded('ranking.json');
    ranking.ranking[0].reason = 'Closing the month comes first for finance.';
    ranking.ranking.pop();
    ranking.ranking.push({ ...ranking.ranking[1] });
    writeCaps('redesign/screens/ranking.json', ranking);
    const r = await runTools('check-screens');
    expect(r.code).toBe(1);
    for (const p of [
      '"close-the-month" (4 tickets, 2 clients, 1 entry points) is ranked above "correct-a-closed-month" (5 tickets, 2 clients, 2 entry points), which has as many or more of each; its reason must name correct-a-closed-month',
      '"correct-a-closed-month" is ranked twice',
      'job "explain-a-rejected-credit-note" is not ranked',
    ])
      expect(r.err).toContain(p);
    cpSync(
      join(RECORDED7, 'ranking.json'),
      join(caps, 'redesign', 'screens', 'ranking.json'),
    );
    const report = await ok(runTools('screens-report'));
    expect(report).toContain(
      '| 1 | Close the month (`close-the-month`) | Finance.Admin | 4 | 2 | 1 | yes |',
    );
    expect(report).toContain(
      '| 6 | Explain a rejected credit note (`explain-a-rejected-credit-note`) | Finance.Write | 1 | 1 | 1 |  |',
    );
    expect(report).toContain(
      `"evidence_hash": "${readJson('redesign/screens/inputs.json').evidence_hash}"`,
    );
  });

  it('designs nothing until a person approves the screens', async () => {
    commit('Phase 7: screen ranking');
    expect(
      await ok(runTools('ci', '--base', 'main', '--author', 'agent-bot')),
    ).toContain('ci: all gates passed');
    const status = await ok(runTools('status'));
    expect(status).toContain(
      'Phase 7: the first 5 screens wait for a person (no person has approved the screens yet)',
    );
    expect(status).toContain('next (person): Read the ranking');
    const gated = await runTools('check-screens', '--approved');
    expect(gated.code).toBe(1);
    expect(gated.err).toContain('nothing is designed until a person approves');
    // Even with a brief in place, Stitch is never called.
    cpSync(
      join(RECORDED7, 'brief.json'),
      join(caps, 'redesign', 'screens', 'brief.json'),
    );
    const api = fakeStitch();
    const r = await runStitch(api);
    expect(r.code).toBe(1);
    expect(r.err).toContain('no approval of the screens counts');
    expect(api.calls).toEqual([]);
    expect((await runTools('check-screens-brief')).code).toBe(1);
    // Ranking never waits for a design tool, even with a brief and no
    // designs and no Stitch credentials (review of build step 5d).
    const pre = await runTools('preflight', '--phase', 'redesign');
    expect(pre.code).toBe(0);
    expect(pre.out).not.toContain('stitch');
    rmSync(join(caps, 'redesign', 'screens', 'brief.json'));
    git('checkout', '-q', 'main');
    git('merge', '-q', '--ff-only', 'rank');
  });

  it('takes the approval only from a pull request of its own, signed by its author', async () => {
    git('checkout', '-q', '-b', 'approve');
    // The person keeps four proposed screens and swaps the sixth job in.
    cpSync(
      join(RECORDED7, 'decision.json'),
      join(caps, 'redesign', 'screens', 'decision.json'),
    );
    commit('Approve the screens');
    expect(
      await ok(runTools('ci', '--base', 'main', '--author', 'pat-doe')),
    ).toContain('ci: all gates passed');
    const signedByOther = await runTools(
      'check-pr',
      '--base',
      'main',
      '--author',
      'agent-bot',
    );
    expect(signedByOther.code).toBe(1);
    expect(signedByOther.err).toContain(
      'redesign/screens/decision.json is signed "pat-doe" but the pull request is by agent-bot',
    );
    // SCREEN_DECIDERS names who may approve; ROADMAP_DECIDERS when unset.
    for (const env of [
      { SCREEN_DECIDERS: 'lee-roe' },
      { ROADMAP_DECIDERS: 'lee-roe' },
    ]) {
      const out: string[] = [];
      const err: string[] = [];
      const code = await tools(
        ['check-pr', '--base', 'main', '--author', 'pat-doe', '--root', caps],
        { ...graphEnv, ...env },
        { out: (l) => out.push(l), err: (l) => err.push(l) },
      );
      expect(code).toBe(1);
      expect(err.join('\n')).toContain(
        'pat-doe is not one of the screen deciders',
      );
    }
    // An approval on other evidence does not count.
    const stale = recorded('decision.json');
    stale.evidence_hash = `sha256:${'0'.repeat(64)}`;
    writeCaps('redesign/screens/decision.json', stale);
    commit('Approve on other evidence');
    const wrongHash = await runTools('check-pr', '--base', 'main');
    expect(wrongHash.code).toBe(1);
    expect(wrongHash.err).toContain(
      'copy evidence_hash from redesign/screens/inputs.json',
    );
    git('reset', '-q', '--hard', 'HEAD~1');
    // An agent cannot approve its own ranking in the same pull request.
    const ranking = readJson('redesign/screens/ranking.json');
    ranking.model = 'recorded-screen-ranker-2';
    writeCaps('redesign/screens/ranking.json', ranking);
    commit('Rank again and approve');
    const mixed = await runTools('check-pr', '--base', 'main');
    expect(mixed.code).toBe(1);
    expect(mixed.err).toContain(
      'is set in a pull request that also changes redesign/screens/ranking.json',
    );
    git('reset', '-q', '--hard', 'HEAD~1');
    git('checkout', '-q', 'main');
    git('merge', '-q', '--ff-only', 'approve');
    // Removing the approval is a person's change too.
    git('checkout', '-q', '-b', 'unapprove');
    rmSync(join(caps, 'redesign', 'screens', 'decision.json'));
    commit('Remove the approval');
    const removed = await runTools('check-pr', '--base', 'main');
    expect(removed.code).toBe(1);
    expect(removed.err).toContain('decision.json was deleted');
    // Moving it away is removing it (review of build step 5d).
    git('reset', '-q', '--hard', 'HEAD~1');
    git('mv', 'redesign/screens/decision.json', 'redesign/notes.json');
    commit('Move the approval');
    const moved = await runTools('check-pr', '--base', 'main');
    expect(moved.code).toBe(1);
    expect(moved.err).toContain('decision.json was deleted');
    git('checkout', '-q', 'main');
    git('branch', '-q', '-D', 'unapprove');

    const status = await ok(runTools('status'));
    expect(status).toContain(
      'Phase 7: screens approved (close-the-month, correct-a-closed-month, resolve-a-billing-query, check-an-invoice, explain-a-rejected-credit-note); designs',
    );
    expect(status).toContain('next (agent): Follow prompts/phase7-design.md');
  });

  it('designs only the approved screens: the brief checked, Stitch, then normalized onto the tokens', async () => {
    git('checkout', '-q', '-b', 'design-screens');
    expect(await ok(runTools('check-screens', '--approved'))).toBe(
      `check-screens: ok; approved: ${APPROVED.join(', ')}`,
    );
    const brief = recorded('brief.json');
    const good = JSON.stringify(brief);
    brief.screens.push({
      ...brief.screens[0],
      key: 'issue-a-credit-note',
    });
    brief.screens[3].endpoints = ['EP-0004'];
    brief.screens[4].examples[0].quote = 'Reject every credit note';
    brief.screens[1].examples.push({ source: 'INV-13', quote: 'Missing' });
    writeCaps('redesign/screens/brief.json', brief);
    const r = await runTools('check-screens-brief');
    expect(r.code).toBe(1);
    for (const p of [
      'screen "issue-a-credit-note": not one of the screens a person approved',
      'screen "check-an-invoice": endpoint EP-0004 is not an entry point of the job\'s capabilities (EP-0001)',
      'screen "explain-a-rejected-credit-note": "Reject every credit note" is not in scenario invoicing.credit-notes.394d',
      'screen "correct-a-closed-month": INV-13 is neither a scenario nor a ticket of the job\'s capabilities',
    ])
      expect(r.err).toContain(p);
    // Stitch refuses a brief with a screen no person approved.
    const refused = await runStitch(fakeStitch());
    expect(refused.code).toBe(1);
    expect(refused.err).toContain(
      'the screens brief has screens no person approved (issue-a-credit-note)',
    );
    writeCaps('redesign/screens/brief.json', JSON.parse(good));
    expect(await ok(runTools('check-screens-brief'))).toBe(
      'check-screens-brief: ok',
    );

    const api = fakeStitch();
    expect(await ok(runStitch(api))).toContain(
      'stitch: 5 generated, 0 already done or exported, 0 failed',
    );
    expect(api.calls).toEqual(APPROVED);
    expect(readJson('redesign/screens/stitch.json').title).toBe(
      'Redesign screens (graph-rag kit)',
    );
    const out = await ok(runTools('normalize-design'));
    expect(out).toContain('normalize-design: 17 screens normalized');
    expect(out).toContain(
      'screens/close-the-month (stitch): 15 classes renamed',
    );
    const normalized = readFileSync(
      join(
        caps,
        'redesign',
        'screens',
        'designs',
        'check-an-invoice',
        'normalized.html',
      ),
      'utf8',
    );
    expect(normalized).not.toContain('cdn.tailwindcss.com');
    expect(normalized).toContain('../../../theme.css');
    commit('Phase 7: screen designs');
    expect(
      await ok(runTools('ci', '--base', 'main', '--author', 'agent-bot')),
    ).toContain('ci: all gates passed');
    const status = await ok(runTools('status'));
    expect(status).toContain(
      'Phase 7: the 5 approved screens are designed and normalized',
    );
    expect(status).toContain(
      'next (person): A person installs the sample app, once the screen designs are merged',
    );
    git('checkout', '-q', 'main');
    git('merge', '-q', '--ff-only', 'design-screens');
  });

  it('lets a person swap a screen after the designs exist; status sends the brief back to design (review of build step 5d)', async () => {
    git('checkout', '-q', '-b', 'swap');
    const d = recorded('decision.json');
    d.screens[4] = 'issue-a-credit-note';
    d.date = '2026-04-07';
    writeCaps('redesign/screens/decision.json', d);
    commit('Swap a screen');
    // The person's own pull request passes, though the brief is now stale.
    expect(
      await ok(runTools('ci', '--base', 'main', '--author', 'pat-doe')),
    ).toContain('ci: all gates passed');
    const status = await ok(runTools('status'));
    expect(status).toContain(
      'Phase 7: the screens brief or designs do not match the approved screens',
    );
    expect(status).toContain('next (agent): Follow prompts/phase7-design.md');
    const stale = await runTools('check-screens-brief');
    expect(stale.code).toBe(1);
    expect(stale.err).toContain(
      'approved screen "issue-a-credit-note" has no entry in the brief',
    );
    // Stitch will not draw from the old brief.
    const api = fakeStitch();
    expect((await runStitch(api)).err).toContain(
      'the screens brief has screens no person approved (explain-a-rejected-credit-note)',
    );
    expect(api.calls).toEqual([]);
    // A broken decision or hand-edited inputs never count, and never stop status.
    writeCaps('redesign/screens/decision.json', { ...d, date: '7 April' });
    expect(await ok(runTools('status'))).toContain(
      'Phase 7: the first 5 screens wait for a person',
    );
    git('checkout', '-q', '--', '.');
    const inputs = readJson('redesign/screens/inputs.json');
    inputs.jobs[0].measures.tickets = 99;
    writeCaps('redesign/screens/inputs.json', inputs);
    expect(screensState(new Paths(caps)).approved).toBeNull();
    git('checkout', '-q', '--', '.');
    git('checkout', '-q', 'main');
    git('branch', '-q', '-D', 'swap');
  });

  it('lets the approval lapse when the jobs change, without failing pull requests that do not touch the screens', async () => {
    git('checkout', '-q', '-b', 'jobs-again');
    const jobs = readJson('redesign/jobs/jobs.json');
    jobs.jobs[1].goal =
      'Stop invoices of a finished month from changing, every month.';
    writeCaps('redesign/jobs/jobs.json', jobs);
    commit('Phase 6: user jobs again');
    // The jobs' own pull request passes, though the approval no longer counts.
    expect(
      await ok(runTools('ci', '--base', 'main', '--author', 'agent-bot')),
    ).toContain('ci: all gates passed');
    const status = await ok(runTools('status'));
    expect(status).toContain(
      'Phase 7: the screen ranking is behind the user jobs',
    );
    expect(status).toContain('next (agent): Follow prompts/phase7-screens.md');
    const api = fakeStitch();
    const r = await runStitch(api, '--screens', 'check-an-invoice');
    expect(r.code).toBe(1);
    expect(r.err).toContain(
      'the user jobs changed since the screens were ranked',
    );
    expect(api.calls).toEqual([]);
    // A theme change regenerates the screens' normalized files, and still
    // passes while the approval has lapsed (review of build step 5d).
    const tokens = readJson('inputs/design/tokens.json');
    tokens.color.status.info = {
      $value: '#0369a1',
      $extensions: { mode: { dark: '#38bdf8' } },
    };
    writeCaps('inputs/design/tokens.json', tokens);
    await ok(runTools('design-theme'));
    await ok(runTools('normalize-design'));
    commit('Add an info colour');
    expect(git('diff', '--name-only', 'HEAD~1').split('\n')).toContain(
      'redesign/screens/designs/check-an-invoice/normalize.json',
    );
    expect(
      await ok(runTools('ci', '--base', 'main', '--author', 'agent-bot')),
    ).toContain('ci: all gates passed');
    // A pull request that changes the brief then fails until a person approves again.
    const brief = readJson('redesign/screens/brief.json');
    brief.screens[0].title = 'Month end';
    writeCaps('redesign/screens/brief.json', brief);
    commit('Rename a screen');
    const touched = await runTools('ci', '--base', 'main');
    expect(touched.code).toBe(1);
    expect(touched.err).toContain(
      'check-screens-brief: no approval of the screens counts',
    );
    git('checkout', '-q', 'main');
    git('branch', '-q', '-D', 'jobs-again');
  });

  it("passes a person's later roadmap decision; the jobs fall behind and status says so", async () => {
    git('checkout', '-q', '-b', 'decide-later');
    // A person accepts the retire item they once rejected, in a pull request
    // of their own. It shapes the jobs, but they are rerun by an agent later.
    const roadmap = readJson('roadmap/roadmap.json');
    const rm4 = roadmap.items.find((i: { id: string }) => i.id === 'RM-0004');
    Object.assign(rm4.decision, {
      verdict: 'accept',
      by: 'pat-doe',
      date: '2026-04-08',
      note: null,
      evidence_hash: rm4.evidence_hash,
    });
    writeCaps('roadmap/roadmap.json', roadmap);
    commit('Accept RM-0004');
    expect(
      await ok(runTools('ci', '--base', 'main', '--author', 'pat-doe')),
    ).toContain('ci: all gates passed');
    expect(await ok(runTools('status'))).toContain(
      'Phase 6: the user jobs are behind the roadmap or the signals',
    );
    // The command the Phase 6 prompt runs still holds the jobs to the roadmap.
    expect((await runTools('check-jobs')).err).toContain(
      'redesign/jobs/inputs.json differs from what job-inputs gives now',
    );
    // So does ci, on a pull request that changes the jobs without rerunning job-inputs.
    const jobs = readJson('redesign/jobs/jobs.json');
    jobs.jobs[1].title = 'Close the month end';
    writeCaps('redesign/jobs/jobs.json', jobs);
    commit('Rename a job');
    const stale = await runTools('ci', '--base', 'main');
    expect(stale.code).toBe(1);
    expect(stale.err).toContain(
      'check-jobs: redesign/jobs/inputs.json differs from what job-inputs gives now',
    );
    git('checkout', '-q', 'main');
    git('branch', '-q', '-D', 'decide-later');
  });
});

describe('Phase 7: the sample app', () => {
  const git = (...args: string[]) => exampleGit(caps, args);
  const commit = (message: string) => {
    git('add', '-A');
    git('commit', '-q', '-m', message);
  };
  const BACKEND = 'snapshots/1.1/inventory/invoicing-backend.json';
  const configPath = () => join(caps, 'capabilities.config.yaml');
  const withoutShapes = (inv: {
    types?: unknown;
    extractor: unknown;
    endpoints: Record<string, unknown>[];
  }) => ({
    ...inv,
    types: undefined,
    extractor: undefined,
    endpoints: inv.endpoints.map(({ params: _params, ...e }) => e),
  });

  it('asks a person to install the app once the screens are designed; agents never run generators', async () => {
    const status = await ok(runTools('status'));
    expect(status).toContain(
      'Phase 7: the 5 approved screens are designed and normalized',
    );
    expect(status).toContain(
      'next (person): A person installs the sample app, once the screen designs are merged',
    );
    expect(status).toContain('npx nx g @graph-rag-kit/nx:redesign-web');
    expect(status).toContain('Agents never run generators');
  });

  it("then asks for the shapes of the screens' endpoints, which extract-types adds without changing anything else", async () => {
    git('checkout', '-q', '-b', 'types');
    // The person's install (the generator itself runs in the plugin's tests).
    mkdirSync(join(caps, 'apps', 'redesign-web'), { recursive: true });
    writeFileSync(
      join(caps, 'apps', 'redesign-web', 'project.json'),
      '{ "name": "redesign-web" }\n',
    );
    commit('Install the sample app');
    let status = await ok(runTools('status'));
    expect(status).toContain(
      "the screens' endpoints lack request and response shapes (EP-0001: the invoicing-backend inventory has no types section",
    );
    expect(status).toContain('next (agent): Follow prompts/phase7-types.md');
    expect(await ok(runTools('preflight', '--phase', 'types'))).toContain(
      'ok    extractor invoicing-backend',
    );

    await ok(runTools('pin-sources', '--snapshot', '1.1', '--no-fetch'));
    const before = readJson(BACKEND);
    // The extractor as Phase 0 built it writes no shapes.
    const old = await runTools(
      'extract-types',
      '--snapshot',
      '1.1',
      '--repo',
      'invoicing-backend',
    );
    expect(old.code).toBe(1);
    expect(old.err).toContain('the extractor wrote no types section');
    // The extractor, extended as the build-extractor skill says: its code
    // changes under tools/, its command in the config does not.
    mkdirSync(join(caps, 'tools', 'extract-invoicing-backend'), {
      recursive: true,
    });
    writeFileSync(
      join(caps, 'tools', 'extract-invoicing-backend', 'writes-types'),
      'the stand-in for the extended extractor\n',
    );
    expect(
      await ok(
        runTools(
          'extract-types',
          '--snapshot',
          '1.1',
          '--repo',
          'invoicing-backend',
        ),
      ),
    ).toContain(
      'invoicing-backend: 4 types (0 unresolved), params on 4 endpoints; nothing else changed',
    );
    const after = readJson(BACKEND);
    expect(withoutShapes(after)).toEqual(withoutShapes(before));
    expect(after.types.map((t: { name: string }) => t.name)).toEqual([
      'CreditNoteRequest',
      'Invoice',
      'InvoiceLine',
      'InvoiceStatus',
    ]);
    expect(after.endpoints[0].params).toEqual([
      { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
    ]);
    status = await ok(runTools('status'));
    expect(status).toContain(
      "Phase 7: apps/redesign-web (framework not recorded) is installed and the screens' endpoints have their shapes",
    );
    // The client is written for the framework kit-install.json records.
    expect(status).toContain(
      "next (person): A person runs npx nx g @graph-rag-kit/nx:redesign-web: kit-install.json does not record the app's framework",
    );
    commit('Phase 7: type shapes');
    expect(
      await ok(runTools('ci', '--base', 'main', '--author', 'agent-bot')),
    ).toContain('ci: all gates passed');

    // A shape must come from the source: ci re-reads each declaration.
    const forged = readJson(BACKEND);
    forged.types[1].hash = 'sha256:feedface';
    writeFileSync(join(caps, BACKEND), `${JSON.stringify(forged, null, 2)}\n`);
    const unsourced = await runTools('ci', '--base', 'main');
    expect(unsourced.code).toBe(1);
    expect(unsourced.err).toContain(
      'check-types 1.1: invoicing-backend type Invoice: src/invoices/invoice.ts:8-17 does not hash to sha256:feedface',
    );
    git('checkout', '-q', '--', '.');
    // An extractor command without {out} would write over the inventory.
    const config = readFileSync(configPath(), 'utf8');
    writeFileSync(configPath(), config.replaceAll(' --out {out}', ''));
    expect(
      (
        await runTools(
          'extract-types',
          '--snapshot',
          '1.1',
          '--repo',
          'invoicing-backend',
        )
      ).err,
    ).toContain("invoicing-backend's extractor command has no {out}");
    git('checkout', '-q', '--', '.');
    // An endpoint the brief names but the inventory lacks is the brief's
    // problem, not the extractor's.
    const brief = readJson('redesign/screens/brief.json');
    brief.screens[0].endpoints.push('EP-0999');
    writeFileSync(
      join(caps, 'redesign/screens/brief.json'),
      `${JSON.stringify(brief, null, 2)}\n`,
    );
    const pf = await runTools('preflight', '--phase', 'types');
    expect(pf.out + pf.err).toContain('FAIL  shape EP-0999');
    const st = await ok(runTools('status'));
    // check-screens-brief already fails such a brief, so status goes back
    // to the designs before it reaches the app.
    expect(st).toContain('next (agent): Follow prompts/phase7-design.md');
    expect(st).not.toContain('next (agent): Follow prompts/phase7-types.md');
    git('checkout', '-q', '--', '.');

    // Only the shapes may change in a snapshot whose work has started.
    git('checkout', '-q', '-b', 'facts');
    const tampered = readJson(BACKEND);
    tampered.endpoints[0].auth = ['Finance.Read'];
    writeFileSync(
      join(caps, BACKEND),
      `${JSON.stringify(tampered, null, 2)}\n`,
    );
    commit('Change a fact');
    expect((await runTools('ci', '--base', 'types')).err).toContain(
      'snapshots/1.1: inventory changed after Phase 1 work started on this snapshot',
    );
    git('checkout', '-q', 'types');
    git('branch', '-q', '-D', 'facts');

    // A shape that names a type nobody wrote fails validate.
    after.types[1].schema.properties.status = { $ref: '#/types/Nope' };
    writeFileSync(join(caps, BACKEND), `${JSON.stringify(after, null, 2)}\n`);
    const broken = await runTools('validate');
    expect(broken.code).toBe(1);
    expect(broken.err).toContain(
      'types: Invoice refers to #/types/Nope, which is not in types',
    );
    git('checkout', '-q', '--', '.');
    git('checkout', '-q', 'main');
    git('merge', '-q', '--ff-only', 'types');
  });

  it('then asks for the API client, which api-client writes from the shapes and ci holds (5g)', async () => {
    git('checkout', '-q', '-b', 'api-client');
    // The framework the person's install recorded.
    writeFileSync(
      join(caps, 'kit-install.json'),
      `${JSON.stringify({ redesignWeb: { framework: 'vue', state: 'pinia' } })}\n`,
    );
    let status = await ok(runTools('status'));
    expect(status).toContain('the API client is not generated yet');
    expect(status).toContain('next (agent): Run npx --no kit-tools api-client');
    const written = await ok(runTools('api-client'));
    expect(written).toContain(
      'api-client: apps/redesign-web/src/app/api (vue): 3 methods, 4 types from snapshot 1.1',
    );
    const client = readFileSync(
      join(caps, 'apps/redesign-web/src/app/api/client.ts'),
      'utf8',
    );
    for (const method of ['getInvoice(', 'issueCreditNote(', 'lockInvoice('])
      expect(client).toContain(method);
    status = await ok(runTools('status'));
    expect(status).toContain(
      "Phase 7: apps/redesign-web (vue) is installed and the screens' endpoints have their shapes, and the API client is generated",
    );
    expect(await ok(runTools('check-api-client'))).toContain(
      'check-api-client: ok',
    );
    // Edited by hand, it is stale: status asks for the run again.
    const mock = join(caps, 'apps/redesign-web/src/app/api/mock.ts');
    writeFileSync(
      mock,
      readFileSync(mock, 'utf8').replace('total: 100', 'total: 7'),
    );
    status = await ok(runTools('status'));
    expect(status).toContain(
      'the API client, or a file api-client writes for the acceptance tests, is not what api-client writes now',
    );
    const check = await runTools('check-api-client');
    expect(check.code).toBe(1);
    expect(check.err).toContain(
      'apps/redesign-web/src/app/api/mock.ts differs from what api-client writes',
    );
    git('checkout', '-q', 'main');
    git('branch', '-q', '-D', 'api-client');
    rmSync(join(caps, 'kit-install.json'), { force: true });
    rmSync(join(caps, 'apps/redesign-web/src'), {
      recursive: true,
      force: true,
    });
  });

  it('then names each screen to convert, and check-conversion holds a converted screen to its job (5g)', async () => {
    const app = (rel: string) => join(caps, 'apps/redesign-web', rel);
    const write = (path: string, text: string) => {
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, text);
    };
    writeFileSync(
      join(caps, 'kit-install.json'),
      `${JSON.stringify({ redesignWeb: { framework: 'react', state: 'tanstack-query' } })}\n`,
    );
    await ok(runTools('api-client'));
    let status = await ok(runTools('status'));
    expect(status).toContain('0 of 5 screens are converted');
    expect(status).toContain(
      'next (agent): Follow prompts/phase7-convert.md for the screen close-the-month (Close the month)',
    );
    expect(await ok(runTools('preflight', '--phase', 'convert'))).toContain(
      'ok    next screen: close-the-month (Close the month); 0 of 5 converted',
    );

    // The screen-builder role's work, as check-conversion reads it.
    write(
      app('src/app/close-the-month/close-the-month.tsx'),
      "import { closeTheMonthApi } from '../api';\n\nexport const lock = (id: string) => closeTheMonthApi.lockInvoice({ id });\nexport function CloseTheMonth() {\n  return <h1>Close the month</h1>;\n}\n",
    );
    write(
      app('src/app/routes.tsx'),
      "export const routes = [\n  { path: '/close-the-month', title: 'Close the month', element: null },\n];\n",
    );
    const e2e = (rel: string) => join(caps, 'apps/redesign-web-e2e/src', rel);
    const spec = e2e('close-the-month.spec.ts');
    const test = `import { expect, test } from '@playwright/test';
import { mockApi } from './support/mock-api';

test('invoicing.locking.c23d: Lock an invoice', async ({ page }) => {
  await mockApi(page, [{ method: 'lockInvoice', args: { id: 'open-1' }, resolve: null }]);
  await page.goto('/close-the-month');
  await page.getByRole('button', { name: 'Lock open-1' }).click();
  await expect(page.getByText('Locked')).toBeVisible();
});
`;
    write(spec, test);
    let checked = await runTools('check-conversion');
    expect(checked.err).toContain(
      'close-the-month: apps/redesign-web-e2e/src/close-the-month.verify.json is missing; the acceptance-verifier role reads the tests against the scenarios',
    );
    // The acceptance-verifier's reading, bound to this version of the spec.
    const reading = {
      screen: 'close-the-month',
      spec_hash: (
        await ok(
          runTools(
            'hash-file',
            '--file',
            'apps/redesign-web-e2e/src/close-the-month.spec.ts',
          ),
        )
      ).trim(),
      scenarios: [
        {
          id: 'invoicing.locking.c23d',
          steps: [
            {
              step: 'Given a user with the "Finance.Admin" role',
              quotes: ["await page.goto('/close-the-month');"],
            },
            {
              step: 'When the user locks an invoice by id',
              quotes: [
                "await page.getByRole('button', { name: 'Lock open-1' }).click();",
              ],
            },
            {
              step: 'Then the invoice status is set to "Locked"',
              quotes: ["await expect(page.getByText('Locked')).toBeVisible();"],
            },
          ],
          verdict: 'covers',
          note: null,
        },
      ],
      model: 'recorded-acceptance-verifier',
    };
    const verify = e2e('close-the-month.verify.json');
    write(verify, `${JSON.stringify(reading, null, 2)}\n`);
    expect(await ok(runTools('check-conversion'))).toContain(
      'check-conversion: ok',
    );
    status = await ok(runTools('status'));
    expect(status).toContain('1 of 5 screens are converted');
    expect(status).toContain(
      'for the screen correct-a-closed-month (Correct a closed month)',
    );

    // What the Playwright run proved: each scenario's test, and the smoke
    // test, passed in both themes.
    const run = (
      tests: {
        file: string;
        title: string;
        theme: string;
        annotations?: string[];
        status?: string;
      }[],
    ) => ({
      config: { projects: [{ name: 'light' }, { name: 'dark' }] },
      suites: [...new Set(tests.map((t) => t.file))].map((file) => ({
        title: file,
        file,
        specs: [
          ...new Set(tests.filter((t) => t.file === file).map((t) => t.title)),
        ].map((title) => ({
          title,
          file,
          tests: tests
            .filter((t) => t.file === file && t.title === title)
            .map((t) => ({
              projectName: t.theme,
              expectedStatus: t.annotations?.includes('fail')
                ? 'failed'
                : 'passed',
              status: t.status ?? 'expected',
              annotations: (t.annotations ?? []).map((type) => ({ type })),
              results: [
                { status: t.status === 'skipped' ? 'skipped' : 'passed' },
              ],
            })),
        })),
      })),
    });
    const passed = ['light', 'dark'].flatMap((theme) => [
      { file: 'smoke.spec.ts', title: 'follows the system theme', theme },
      {
        file: 'close-the-month.spec.ts',
        title: 'invoicing.locking.c23d: Lock an invoice',
        theme,
      },
    ]);
    const results = join(work, 'playwright-results.json');
    writeFileSync(results, JSON.stringify(run(passed)));
    expect(
      await ok(runTools('check-acceptance', '--results', results)),
    ).toContain('check-acceptance: ok');
    writeFileSync(
      results,
      JSON.stringify(
        run([
          passed[0]!,
          passed[1]!,
          passed[2]!,
          { ...passed[3]!, annotations: ['fail'] },
        ]),
      ),
    );
    const doctored = await runTools('check-acceptance', '--results', results);
    expect(doctored.code).toBe(1);
    expect(doctored.err).toContain(
      'close-the-month: the test of invoicing.locking.c23d did not pass in the dark theme: marked fail',
    );
    writeFileSync(
      results,
      JSON.stringify(run(passed.filter((t) => t.theme === 'light'))),
    );
    expect(
      (await runTools('check-acceptance', '--results', results)).err,
    ).toContain(
      'close-the-month: the test of invoicing.locking.c23d did not run in the dark theme',
    );

    // A quote that is not in the test, or a verdict that it fails, fails.
    write(
      verify,
      JSON.stringify({
        ...reading,
        scenarios: [
          {
            ...reading.scenarios[0],
            steps: [
              reading.scenarios[0]!.steps[0],
              reading.scenarios[0]!.steps[1],
              {
                step: 'Then the invoice status is set to "Locked"',
                quotes: ['await expect(true).toBe(true);'],
              },
            ],
            verdict: 'fails',
            note: 'nothing checks the status',
          },
        ],
      }),
    );
    checked = await runTools('check-conversion');
    expect(checked.err).toContain(
      'quotes "await expect(true).toBe(true);" for "Then the invoice status is set to "Locked"", which is not in its test',
    );
    expect(checked.err).toContain(
      'the acceptance-verifier finds that the test of invoicing.locking.c23d does not carry out its scenario: nothing checks the status',
    );
    // A broken converted screen comes first in status.
    expect(await ok(runTools('status'))).toContain(
      'next (agent): Follow prompts/phase7-convert.md for the screen close-the-month, to fix it',
    );
    write(verify, `${JSON.stringify(reading, null, 2)}\n`);

    // A test retitled, one more, one skipped, no mock answer; a folder
    // that is no screen; a route to a screen without its folder. Any
    // change to the spec needs a new reading.
    write(
      spec,
      test
        .replace('c23d: Lock an invoice', 'c23d: Locks an invoice')
        .replace(
          "  await mockApi(page, [{ method: 'lockInvoice', args: { id: 'open-1' }, resolve: null }]);\n",
          '',
        ) +
        "\ntest('invoicing.invoices.faed: Look up a missing invoice', async ({ page }) => {\n  test.skip(true, 'not yet');\n  await mockApi(page, [{ method: 'getInvoice', args: { id: 'missing-1' }, reject: { status: 404 } }]);\n  await page.goto('/close-the-month');\n  await expect(page).toHaveTitle(/x/);\n});\n",
    );
    write(app('src/app/shared/format.ts'), 'export const x = 1;\n');
    write(
      app('src/app/routes.tsx'),
      "export const routes = [\n  { path: '/close-the-month', title: 'Close the month', element: null },\n  { path: '/check-an-invoice', title: 'Check an invoice', element: null },\n];\n",
    );
    const failed = await runTools('check-conversion');
    expect(failed.code).toBe(1);
    for (const problem of [
      'close-the-month: apps/redesign-web-e2e/src/close-the-month.spec.ts titles invoicing.locking.c23d "invoicing.locking.c23d: Locks an invoice"; the scenario\'s title is "invoicing.locking.c23d: Lock an invoice"',
      'close-the-month: apps/redesign-web-e2e/src/close-the-month.spec.ts: invoicing.locking.c23d sets no answers for the mock',
      'close-the-month: apps/redesign-web-e2e/src/close-the-month.spec.ts has the test "invoicing.invoices.faed: Look up a missing invoice", which is not a scenario of the job',
      'close-the-month: apps/redesign-web-e2e/src/close-the-month.spec.ts uses test.skip, fixme or fail inside a test or hook',
      'close-the-month: apps/redesign-web-e2e/src/close-the-month.verify.json read another version of',
      'apps/redesign-web/src/app/shared/ is not an approved screen of redesign/screens/brief.json',
      'check-an-invoice: apps/redesign-web/src/app/routes.tsx routes /check-an-invoice, but apps/redesign-web/src/app/check-an-invoice/ does not exist',
    ])
      expect(failed.err).toContain(problem);
    // ci runs it with the app's other checks.
    expect((await runTools('ci')).err).toContain(
      'check-conversion: close-the-month',
    );

    // One screen per pull request, against the brief and jobs merged.
    git('checkout', '-q', '-b', 'convert-two');
    write(
      app('src/app/check-an-invoice/check-an-invoice.tsx'),
      'export const c = 1;\n',
    );
    const briefPath = join(caps, 'redesign/screens/brief.json');
    writeFileSync(briefPath, `${readFileSync(briefPath, 'utf8')}\n`);
    commit('Two screens and the brief');
    const pr = await runTools('check-pr', '--base', 'main');
    expect(pr.err).toContain(
      'this pull request changes the screens check-an-invoice, close-the-month; one screen per pull request (D36)',
    );
    expect(pr.err).toContain(
      'a screen is converted against the brief and jobs already merged, so they change in a pull request of their own (D36)',
    );
    git('checkout', '-q', 'main');
    git('branch', '-q', '-D', 'convert-two');

    rmSync(join(caps, 'kit-install.json'), { force: true });
    for (const dir of ['apps/redesign-web/src', 'apps/redesign-web-e2e'])
      rmSync(join(caps, dir), { recursive: true, force: true });
  });
});

describe('Phase 8: the contracts per snapshot', () => {
  const git = (...args: string[]) => exampleGit(caps, args);
  const commit = (message: string) => {
    git('add', '-A');
    git('commit', '-q', '-m', message);
  };
  const contract = (label: string) =>
    join(caps, 'snapshots', label, 'contracts');
  const statusNow = () =>
    contractsStatus(
      {
        paths: new Paths(caps),
        opts: {},
        env: graphEnv,
        out: () => undefined,
        err: () => undefined,
      },
      'Phase 7 complete: every approved screen is converted',
      [],
    );

  it('follows Phase 7 in status, and first asks for the shapes, database and runtime of every snapshot (D40, D42, D43)', async () => {
    const st = statusNow();
    expect(st.stage).toContain(
      'Phase 8: the inventories of 1.0 lack what the contracts need (invoicing-backend: its inventory has no database or runtime section; invoicing-backend: its inventory has no types section)',
    );
    expect(st.next).toBe('Follow prompts/phase8-contracts.md');
    const pf = await ok(runTools('preflight', '--phase', 'contracts'));
    expect(pf).toContain('ok    snapshots: 1.0, 1.1');
    expect(pf).toContain(
      'warn  shapes invoicing-backend@1.0: its inventory has no types section; npx --no kit-tools extract-types --snapshot 1.0 --repo invoicing-backend adds them',
    );
    expect(pf).toContain(
      'warn  data invoicing-backend@1.1: its inventory has no database or runtime section; npx --no kit-tools extract-data --snapshot 1.1 --repo invoicing-backend adds it',
    );
    expect(pf).toContain('ok    oasdiff: 1.42.0');
    expect(pf).toContain('ok    buf: 1.76.0');
  });

  it('writes openapi.yaml from the inventories, citing a source for every element, and compares it with the previous snapshot', async () => {
    git('checkout', '-q', '-b', 'contracts');
    await ok(runTools('pin-sources', '--snapshot', '1.0', '--no-fetch'));
    expect(
      await ok(
        runTools(
          'extract-types',
          '--snapshot',
          '1.0',
          '--repo',
          'invoicing-backend',
        ),
      ),
    ).toContain(
      'invoicing-backend: 4 types (0 unresolved), params on 3 endpoints; nothing else changed',
    );
    // The database and runtime come from an extractor extended for them
    // (the build-extractor skill's "Database and runtime"), never a model.
    const old = await runTools(
      'extract-data',
      '--snapshot',
      '1.0',
      '--repo',
      'invoicing-backend',
    );
    expect(old.code).toBe(1);
    expect(old.err).toContain(
      'the extractor wrote no database or runtime section',
    );
    writeFileSync(
      join(caps, 'tools', 'extract-invoicing-backend', 'writes-data'),
      '',
    );
    for (const label of ['1.0', '1.1']) {
      await ok(runTools('pin-sources', '--snapshot', label, '--no-fetch'));
      expect(
        await ok(
          runTools(
            'extract-data',
            '--snapshot',
            label,
            '--repo',
            'invoicing-backend',
          ),
        ),
      ).toContain(
        'invoicing-backend: no database (0 tables, 0 indexes, 0 views, 0 routines, 0 triggers), runtime with 3 unresolved facts; nothing else changed',
      );
    }
    // A walked snapshot is compared with the one before it, so 1.0 comes
    // first, and nothing is written until it does.
    const early = await runTools('contracts', '--snapshot', '1.1');
    expect(early.code).toBe(1);
    expect(early.err).toContain(
      'snapshots/1.0/contracts/openapi.yaml is missing: the contract of 1.0 comes first',
    );
    expect(existsSync(contract('1.1'))).toBe(false);

    expect(await ok(runTools('contracts', '--snapshot', '1.0'))).toContain(
      'contracts 1.0: 3 operations, 0 other entry points, 4 schemas, 0 .proto files, 0 database objects, 1 runtime entry',
    );
    const out = await ok(runTools('contracts', '--snapshot', '1.1'));
    // What the source does not say stays unresolved, with the reason.
    expect(out).toContain(
      '  unresolved runtime invoicing-backend tenancy: no tenant column or filter in the source',
    );
    expect(out).toContain(
      'contracts 1.1: 4 operations, 0 other entry points, 4 schemas, 0 .proto files, 0 database objects, 1 runtime entry',
    );
    expect(out).toMatch(
      /since 1\.0: \d+ OpenAPI changes \(0 breaking\), 0 breaking \.proto changes, 0 data changes \(0 breaking\), 0 runtime changes \(0 breaking\)/,
    );

    const text = readFileSync(join(contract('1.1'), 'openapi.yaml'), 'utf8');
    expect(text.startsWith('# Written by kit-tools contracts')).toBe(true);
    const doc = readYaml<Record<string, any>>(
      join(contract('1.1'), 'openapi.yaml'),
    );
    expect(doc.openapi).toBe('3.1.0');
    expect(doc['x-snapshot']).toBe('1.1');
    const lock = doc.paths['/api/invoices/{id}/lock'].post;
    expect(lock).toMatchObject({
      operationId: 'EP-0004',
      'x-action': 'InvoicesController.lockInvoice',
      'x-repo': 'invoicing-backend',
      'x-capability': 'invoicing.locking',
      'x-roles': ['Finance.Admin'],
      parameters: [
        { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
      ],
    });
    expect(lock['x-evidence'][0]).toMatchObject({
      repo: 'invoicing-backend',
      file: 'src/invoices/invoices.controller.ts',
      lines: [24, 28],
    });
    // No status code is recorded, so the response is `default`.
    expect(Object.keys(lock.responses)).toEqual(['default']);
    expect(
      doc.paths['/api/invoices/{id}'].get.responses.default.content[
        'application/json'
      ].schema,
    ).toEqual({ $ref: '#/components/schemas/Invoice' });
    expect(
      doc.paths['/api/invoices/{id}/credit-notes'].post.requestBody.content[
        'application/json'
      ].schema,
    ).toEqual({ $ref: '#/components/schemas/CreditNoteRequest' });
    expect(doc.components.schemas.Invoice.properties.status).toEqual({
      $ref: '#/components/schemas/InvoiceStatus',
    });
    expect(doc.components.schemas.Invoice['x-evidence']).toEqual([
      {
        repo: 'invoicing-backend',
        file: 'src/invoices/invoice.ts',
        lines: [8, 17],
        hash: 'sha256:5892f642caf933a12a22f6d8a601d62ce3899decdacbbef912458e269b77fcef',
      },
    ]);

    const changes = readJson('snapshots/1.1/contracts/changes.json');
    expect(changes).toMatchObject({
      snapshot: '1.1',
      from: '1.0',
      openapi: { tool: 'oasdiff 1.42.0' },
      proto: { tool: 'buf 1.76.0', rules: 'FILE', breaking: [] },
      data: { tool: 'kit-tools', changes: [] },
      runtime: { tool: 'kit-tools', changes: [] },
    });
    expect(readJson('snapshots/1.1/contracts/data.json')).toMatchObject({
      snapshot: '1.1',
      databases: [],
      unresolved: [],
    });
    expect(
      readJson('snapshots/1.1/contracts/runtime.json').services,
    ).toMatchObject([
      {
        repo: 'invoicing-backend',
        database: null,
        auth: {
          scheme: { unresolved: expect.stringContaining('../framework') },
        },
      },
    ]);
    expect(changes.openapi.changes).toContainEqual(
      expect.objectContaining({
        id: 'endpoint-added',
        level: 'info',
        operation: 'POST',
        path: '/api/invoices/{id}/lock',
      }),
    );
    expect(existsSync(join(contract('1.0'), 'changes.json'))).toBe(false);

    for (const label of ['1.0', '1.1']) {
      expect(
        await ok(runTools('check-contracts', '--snapshot', label)),
      ).toContain('check-contracts: ok');
      expect(
        await ok(runTools('check-evidence', '--snapshot', label)),
      ).toContain(', and the contract)');
    }
  });

  it('renders the contract changes into the changelog, passes ci, and status says Phase 8 is done', async () => {
    await ok(runTools('render', '--snapshot', '1.1'));
    const md = readFileSync(join(caps, 'snapshots/1.1/changelog.md'), 'utf8');
    expect(md).toContain('## Contract changes');
    expect(md).toContain(
      'From the contracts of 1.0 to 1.1 (oasdiff 1.42.0, buf 1.76.0 breaking with rules FILE, kit-tools for data and runtime)',
    );
    expect(md).toMatch(
      /- Info `POST \/api\/invoices\/\{id\}\/lock` \(EP-0004\)/,
    );
    expect(readFileSync(join(caps, 'CHANGELOG.md'), 'utf8')).toContain(
      '### Contract changes',
    );
    commit('Phase 8: API contracts');
    const ci = await ok(
      runTools('ci', '--base', 'main', '--author', 'agent-bot'),
    );
    expect(ci).toContain('ok    check-contracts 1.0');
    expect(ci).toContain('ok    check-contracts 1.1');
    expect(ci).toContain('ok    check-evidence 1.1 contract');
    expect(ci).toContain('ok    check-data 1.1');
    expect(ci).toContain('ci: all gates passed');
    expect(statusNow().stage).toBe(
      'Phase 8 complete: the contracts of every snapshot are written',
    );
  });

  it('refuses a contract edited by hand, an endpoint left out, a forged citation and a doctored changelog', async () => {
    const path = join(contract('1.1'), 'openapi.yaml');
    const original = readFileSync(path, 'utf8');
    const write = (text: string) => writeFileSync(path, text);
    const check = async (label = '1.1') => {
      const r = await runTools('check-contracts', '--snapshot', label);
      expect(r.code).toBe(1);
      return r.err;
    };

    // A role widened by hand.
    write(original.replace('- Finance.Admin', '- Finance.Read'));
    expect(await check()).toContain(
      'openapi.yaml differs from what contracts writes now',
    );

    // An operation left out: the inventory and the contract match both ways.
    write(original);
    const doc = readYaml<Record<string, any>>(path);
    delete doc.paths['/api/invoices/{id}/lock'];
    doc.paths['/api/invoices/{id}/void'] = {
      post: { ...doc.paths['/api/invoices/{id}'].get, operationId: 'EP-0099' },
    };
    write(toYaml(doc));
    let err = await check();
    expect(err).toContain(
      'EP-0004 (POST api/invoices/{id}/lock, invoicing-backend) is not an operation of openapi.yaml',
    );
    expect(err).toContain(
      'POST /api/invoices/{id}/void (EP-0099) is not an endpoint of the 1.1 inventories',
    );

    // An element with no citation, and a citation that is not the source.
    write(original);
    const uncited = readYaml<Record<string, any>>(path);
    uncited.components.schemas.InvoiceLine['x-evidence'] = [];
    uncited.components.schemas.Invoice['x-evidence'][0].hash =
      'sha256:feedface';
    write(toYaml(uncited));
    expect(await check()).toContain(
      'components.schemas.InvoiceLine cites no source and is not marked x-library',
    );
    const forged = await runTools('check-evidence', '--snapshot', '1.1');
    expect(forged.code).toBe(1);
    expect(forged.err).toContain(
      'snapshots/1.1/contracts/openapi.yaml components.schemas.Invoice x-evidence[0]: invoicing-backend src/invoices/invoice.ts:8-17 does not hash to sha256:feedface',
    );

    // Not OpenAPI 3.1.
    write(original.replace('openapi: 3.1.0', 'openapi: 3.0.3'));
    expect((await runTools('validate')).err).toContain(
      'snapshots/1.1/contracts/openapi.yaml /openapi: must match pattern',
    );
    write(original);

    // The changelog is what oasdiff and buf say, not what an agent wrote.
    const changesPath = join(contract('1.1'), 'changes.json');
    const changes = readFileSync(changesPath, 'utf8');
    const doctored = JSON.parse(changes);
    doctored.openapi.changes = [];
    writeFileSync(changesPath, `${JSON.stringify(doctored, null, 2)}\n`);
    expect(await check()).toContain(
      "contracts/changes.json differs from what oasdiff, buf and the kit's diff say now about 1.0 to 1.1",
    );
    writeFileSync(changesPath, changes);

    // The runtime contract holds setting names, never values, and is what
    // contracts writes now.
    const runtimePath = join(contract('1.1'), 'runtime.json');
    const runtime = readFileSync(runtimePath, 'utf8');
    const leaked = JSON.parse(runtime);
    const cited =
      readYaml<Record<string, any>>(path).paths['/api/invoices/{id}/lock'].post[
        'x-evidence'
      ];
    leaked.services[0].auth.roles_claim = {
      value: 'password=hunter2',
      evidence: cited,
    };
    writeFileSync(runtimePath, `${JSON.stringify(leaked, null, 2)}\n`);
    err = await check();
    expect(err).toContain(
      'runtime.json.services[0].auth.roles_claim.value looks like a credential assignment',
    );
    expect(err).toContain(
      'runtime.json differs from what contracts writes now',
    );
    writeFileSync(runtimePath, runtime);

    // A hand edit to 1.0's contract: ci checks 1.0, and 1.1 too, since its
    // changes compare with 1.0, rebuilt from the source rather than read
    // from the pull request's files.
    git('checkout', '-q', '-b', 'contracts-stale');
    const v10 = join(contract('1.0'), 'openapi.yaml');
    writeFileSync(
      v10,
      readFileSync(v10, 'utf8').replace(
        'customer:\n          type: string',
        'customer:\n          type: integer',
      ),
    );
    commit('Change the 1.0 contract');
    const ci = await runTools('ci', '--base', 'contracts');
    expect(ci.out).toContain('FAIL  check-contracts 1.0');
    expect(ci.out).toContain('ok    check-contracts 1.1');
    git('checkout', '-q', 'contracts');
    git('branch', '-q', '-D', 'contracts-stale');

    // A contract removed, with the changelog it compares left behind (or
    // forged): ci still checks the snapshot, and the changelog ignores a
    // changes.json without its contract.
    git('checkout', '-q', '-b', 'contracts-gone');
    rmSync(join(contract('1.1'), 'openapi.yaml'));
    const forgedChanges = JSON.parse(
      readFileSync(join(contract('1.1'), 'changes.json'), 'utf8'),
    );
    forgedChanges.openapi.changes = [];
    writeFileSync(
      join(contract('1.1'), 'changes.json'),
      `${JSON.stringify(forgedChanges, null, 2)}\n`,
    );
    commit('Remove the 1.1 contract');
    let gone = await runTools('ci', '--base', 'contracts');
    expect(gone.err).toContain(
      'check-contracts 1.1: snapshots/1.1/contracts/ has files but no openapi.yaml',
    );
    rmSync(contract('1.1'), { recursive: true, force: true });
    commit('Remove all of it');
    gone = await runTools('ci', '--base', 'contracts');
    expect(gone.err).toContain(
      'check-contracts 1.1: snapshots/1.1/contracts/ was removed',
    );
    git('checkout', '-q', 'contracts');
    git('branch', '-q', '-D', 'contracts-gone');
    git('checkout', '-q', 'main');
    git('merge', '-q', '--ff-only', 'contracts');
  });

  it('loads the contracts into the graph: each endpoint gains what it takes and returns (Phase 3)', async () => {
    const out = await ok(runGraph(['load']));
    expect(out).toContain('2 units loaded, 1 unchanged');
    const client = await mcpClient({
      retriever: retrieverFor(serveDeps(), null),
      principal: null,
      version: 'test',
    });
    const cap = await call(client, 'get_capability', {
      capability: 'invoicing.credit-notes',
    });
    expect(cap.endpoints[0]).toMatchObject({
      id: 'EP-0002',
      contract: 'openapi.yaml',
      params: ['path id: {"type":"string"}'],
      request: {
        type: 'object',
        properties: { amount: { type: 'number' } },
        required: ['amount'],
      },
      response: null,
    });
    const invoices = await call(client, 'get_capability', {
      capability: 'invoicing.invoices',
    });
    const get = invoices.endpoints.find(
      (e: { id: string }) => e.id === 'EP-0001',
    );
    expect(get.response.properties.status).toEqual({
      type: 'string',
      enum: ['Open', 'Paid', 'Locked'],
    });
    expect(get.response.properties.lines.items.required).toEqual([
      'description',
      'amount',
    ]);
  });
});

describe('A later release (1.2): its database and runtime in the contracts', () => {
  const git = (...args: string[]) => exampleGit(caps, args);
  const commit = (message: string) => {
    git('add', '-A');
    git('commit', '-q', '-m', message);
  };
  const contract = (label: string) =>
    join(caps, 'snapshots', label, 'contracts');

  it('walks 1.2 like any release: storage moves to SQL Server, and INV-17 caps credit notes (Phase 2)', async () => {
    git('checkout', '-q', 'main');
    exampleAddRelease(caps, '1.2');
    await exampleWalk12(caps, prs, (...args) => ok(runTools(...args)));
    const changes = readJson('snapshots/1.2/diff/changes.json');
    expect(
      changes.endpoints
        .filter((e: { change: string }) => e.change === 'changed')
        .map((e: { endpoint_id: string }) => e.endpoint_id),
    ).toEqual(['EP-0001', 'EP-0002', 'EP-0004']);
    expect(await ok(runTools('check-deltas', '--snapshot', '1.2'))).toContain(
      'check-deltas: ok (3 endpoints)',
    );
    // The run-extractors of a release walked after Phase 8 already has
    // the extended extractor: the inventory carries its database.
    expect(
      readJson('snapshots/1.2/inventory/invoicing-backend.json').database
        .engine,
    ).toBe('sqlserver');
    commit('Phase 2: walk to 1.2');
    // The graph reloads first; the contracts of 1.2 follow (Phase 8).
    expect(await ok(runTools('status'))).toContain(
      'next (agent): Follow prompts/phase3-graph.md',
    );
  });

  it('writes the data and runtime contracts of 1.2 from its source, and the changes since 1.1', async () => {
    git('checkout', '-q', '-b', 'contracts-1.2');
    await ok(runTools('pin-sources', '--snapshot', '1.2', '--no-fetch'));
    const out = await ok(runTools('contracts', '--snapshot', '1.2'));
    expect(out).toContain(
      'contracts 1.2: 4 operations, 0 other entry points, 4 schemas, 0 .proto files, 7 database objects, 1 runtime entry',
    );
    expect(out).toContain(
      '  since 1.1: 1 OpenAPI changes (0 breaking), 0 breaking .proto changes, 8 data changes (0 breaking), 8 runtime changes (0 breaking)',
    );
    const data = readJson('snapshots/1.2/contracts/data.json');
    const db = data.databases[0];
    expect(db).toMatchObject({
      repo: 'invoicing-backend',
      engine: 'sqlserver',
      version: '160',
    });
    expect(db.tables.map((x: { name: string }) => x.name)).toEqual([
      'dbo.CreditNotes',
      'dbo.InvoiceLines',
      'dbo.Invoices',
    ]);
    const credit = db.tables[0];
    expect(credit.columns[0]).toEqual({
      name: 'Id',
      type: 'int',
      nullable: false,
      default: null,
      identity: true,
      computed: null,
    });
    expect(credit).toMatchObject({
      triggers: ['dbo.trg_CreditNotes_Cap'],
      indexes: [{ name: 'IX_CreditNotes_InvoiceId', include: ['Amount'] }],
    });
    const proc = db.routines.find(
      (r: { name: string }) => r.name === 'dbo.IssueCreditNote',
    );
    expect(proc.definition).toContain(
      "THROW 50001, 'Credit notes would exceed the invoice total', 1;",
    );
    expect(proc.used_by).toEqual({ endpoints: ['EP-0002'], objects: [] });
    expect(proc.evidence[0]).toMatchObject({
      repo: 'invoicing-backend',
      file: 'database/Procedures/IssueCreditNote.sql',
      lines: [1, 13],
    });
    const runtime = readJson('snapshots/1.2/contracts/runtime.json');
    expect(runtime.services[0]).toMatchObject({
      database: {
        engine: { value: 'sqlserver' },
        driver: { value: { name: 'mssql', version: '11.0.1' } },
        sign_in: { value: 'entra_token' },
        settings: [
          { name: 'INVOICING_DB_HOST', purpose: 'host' },
          { name: 'INVOICING_DB_NAME', purpose: 'database' },
        ],
        pooling: { value: { max: 10, min: 0, idleTimeoutMillis: 30000 } },
      },
      auth: {
        scheme: { value: 'jwt_bearer' },
        roles_claim: { value: 'roles' },
      },
      tenancy: { unresolved: expect.stringContaining('no tenant column') },
    });
    const changes = readJson('snapshots/1.2/contracts/changes.json');
    expect(changes.data.changes).toContainEqual(
      expect.objectContaining({
        id: 'table-added',
        level: 'info',
        object: 'dbo.CreditNotes',
      }),
    );
    expect(changes.data.changes).toContainEqual(
      expect.objectContaining({ id: 'trigger-added', level: 'warning' }),
    );
    expect(changes.runtime.changes).toContainEqual(
      expect.objectContaining({
        id: 'setting-added',
        level: 'warning',
        text: 'database reads a new setting, INVOICING_DB_HOST (host): a deployment must set it',
      }),
    );
    await ok(runTools('render', '--snapshot', '1.2'));
    const md = readFileSync(join(caps, 'snapshots/1.2/changelog.md'), 'utf8');
    expect(md).toContain(
      '- Warning data `invoicing-backend`: trigger dbo.trg_CreditNotes_Cap added on dbo.CreditNotes: writes to it now run it',
    );
    for (const label of ['1.0', '1.1', '1.2'])
      expect(
        await ok(runTools('check-contracts', '--snapshot', label)),
      ).toContain('check-contracts: ok');
    expect(await ok(runTools('check-evidence', '--snapshot', '1.2'))).toContain(
      ', and the contract)',
    );
    commit('Phase 8: the contracts of 1.2');
    const ci = await ok(
      runTools('ci', '--base', 'main', '--author', 'agent-bot'),
    );
    expect(ci).toContain('ok    check-contracts 1.2');
    expect(ci).toContain('ok    check-data 1.2');
    expect(ci).toContain('ci: all gates passed');
  });

  it('refuses a data contract edited by hand and a forged citation', async () => {
    const path = join(contract('1.2'), 'data.json');
    const original = readFileSync(path, 'utf8');
    const edited = JSON.parse(original);
    edited.databases[0].tables[0].columns[2].type = 'money';
    edited.databases[0].routines[0].evidence[0].hash = `sha256:${'0'.repeat(64)}`;
    writeFileSync(path, `${JSON.stringify(edited, null, 2)}\n`);
    const r = await runTools('check-contracts', '--snapshot', '1.2');
    expect(r.code).toBe(1);
    expect(r.err).toContain('data.json differs from what contracts writes now');
    const forged = await runTools('check-evidence', '--snapshot', '1.2');
    expect(forged.code).toBe(1);
    expect(forged.err).toContain(
      'snapshots/1.2/contracts/data.json databases[0].routines[0].evidence[0]: invoicing-backend database/Procedures/IssueCreditNote.sql:1-13 does not hash to',
    );
    writeFileSync(path, original);

    // A pull request that removes a manifest hides nothing: ci says so, and
    // still checks the snapshot's contracts (review of build step 6a,
    // second pull request).
    git('checkout', '-q', '-b', 'contracts-no-manifest');
    rmSync(join(caps, 'snapshots/1.2/manifest.json'));
    const runtimePath = join(contract('1.2'), 'runtime.json');
    const forgedRuntime = JSON.parse(readFileSync(runtimePath, 'utf8'));
    forgedRuntime.services[0].tenancy = {
      value: { model: 'roles', columns: [] },
      evidence: forgedRuntime.services[0].auth.roles_claim.evidence,
    };
    writeFileSync(runtimePath, `${JSON.stringify(forgedRuntime, null, 2)}\n`);
    commit('Drop the 1.2 manifest and say tenants are kept apart by roles');
    const ci = await runTools('ci', '--base', 'contracts-1.2');
    expect(ci.code).toBe(1);
    expect(ci.err).toContain(
      'check-pr manifests: snapshots/1.2/manifest.json was removed',
    );
    expect(ci.out).toContain('FAIL  check-contracts 1.2');
    git('checkout', '-q', 'contracts-1.2');
    git('branch', '-q', '-D', 'contracts-no-manifest');
    git('checkout', '-q', 'main');
    git('merge', '-q', '--ff-only', 'contracts-1.2');
  });

  it('loads the database objects into the graph: each endpoint shows the objects it uses, with their columns or definition (Phase 3)', async () => {
    await ok(runGraph(['load']));
    const client = await mcpClient({
      retriever: retrieverFor(serveDeps(), null),
      principal: null,
      version: 'test',
    });
    const cap = await call(client, 'get_capability', {
      capability: 'invoicing.credit-notes',
      snapshot: '1.2',
    });
    const ep = cap.endpoints[0];
    expect(ep.id).toBe('EP-0002');
    expect(ep.database.map((d: { name: string }) => d.name)).toEqual([
      'dbo.InvoiceSummary',
      'dbo.IssueCreditNote',
    ]);
    expect(ep.database[1]).toMatchObject({
      contract: 'data.json',
      type: 'procedure',
      parameters: ['@InvoiceId uniqueidentifier', '@Amount decimal(12, 2)'],
    });
    expect(ep.database[0].columns).toContain('creditedAmount');
    expect(ep.database[1].definition).toContain('dbo.CreditNotes');
  });
});
