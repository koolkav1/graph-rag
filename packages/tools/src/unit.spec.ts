import { configFromEnv } from './commands/setup.js';
import { fetchGitHubPulls, parseMergeMessage } from './commands/history.js';
import {
  assignEndpointIds,
  joinInventories,
  normaliseRoute,
} from './commands/inventory.js';
import {
  fetchIssues,
  issuesFromCsv,
  parseCsv,
  toText,
} from './commands/jira.js';
import {
  pickBatch,
  registerScenarioIds,
  scenarioIdOf,
} from './commands/ledger.js';
import {
  commitQuoteText,
  type DeltaInputs,
  deltaProblems,
  matchProblems,
  removedDeltaProblems,
} from './commands/delta-checks.js';
import {
  extendTaxonomy,
  NOT_PLACED,
  taxonomyExtensionProblems,
} from './commands/walk.js';
import {
  commitsBehindLines,
  commitsTouchingLines,
  mapRange,
  mapRangeLoose,
  overlapsNew,
  overlapsOld,
  parseHunks,
  repoHunks,
} from './lib/diff.js';
import { GRPC_ROUTE } from './lib/grpc.js';
import { validate } from './lib/schemas.js';
import inventorySchema from './schemas/inventory.schema.json' with { type: 'json' };
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  addFrameworkCommand,
  FRAMEWORK_SKILL,
  isRecommended,
} from './commands/preflight.js';
import { seededSample } from './commands/render.js';
import type {
  Changes,
  Config,
  Delta,
  Evidence,
  Inventory,
  Issue,
  Matches,
  Scenario,
  ScenarioFile,
  ScenarioIdRow,
  Taxonomy,
} from './lib/types.js';

const baseEnv = {
  SOURCE_REPO_1_URL: 'https://github.com/example-org/shop-api.git',
  SOURCE_REPO_1_ROLE: 'backend',
  SOURCE_REPO_2_URL: 'git@github.com:example-org/shop-web.git',
  SOURCE_REPO_2_ROLE: 'frontend',
  SNAPSHOTS: '2.0=release/2.0, 2.1=main',
};

describe('configFromEnv', () => {
  it('builds repos, snapshots and defaults', () => {
    const c = configFromEnv(baseEnv);
    expect(c.repos.map((r) => r.id)).toEqual(['shop-api', 'shop-web']);
    expect(c.snapshots).toEqual([
      {
        label: '2.0',
        refs: { 'shop-api': 'release/2.0', 'shop-web': 'release/2.0' },
      },
      { label: '2.1', refs: { 'shop-api': 'main', 'shop-web': 'main' } },
    ]);
    expect(c.baseline).toBe('2.0');
    expect(c.jira.access).toBe('auto');
  });

  it('explains a permalink cut short by an unquoted # in .env', () => {
    expect(() =>
      configFromEnv({
        ...baseEnv,
        SOURCE_REPO_1_PERMALINK:
          'https://github.com/{repo}/blob/{commit}/{path}',
      }),
    ).toThrow(/unquoted # starts a comment/);
  });

  it('rejects an unknown role', () => {
    expect(() =>
      configFromEnv({ ...baseEnv, SOURCE_REPO_2_ROLE: 'mobile' }),
    ).toThrow(/must be one of/);
  });
});

describe('join', () => {
  it('normalises parameters in every common syntax', () => {
    expect(
      normaliseRoute('https://x.io/api/Orders/:id/items/{itemId}?x=1'),
    ).toEqual(['api', 'orders', '{}', 'items', '{}']);
    expect(normaliseRoute('${base}/api/orders/${id}')).toEqual([
      '{}',
      'api',
      'orders',
      '{}',
    ]);
  });

  it('prefers the route sharing the most literal segments, and never guesses between equals', () => {
    const backend: Inventory = {
      repo: 'api',
      snapshot: '1',
      commit: 'a'.repeat(40),
      extractor: { name: 't', version: '1' },
      endpoints: [
        ['EP-0001', 'GET', 'api/orders/{id}'],
        ['EP-0002', 'GET', 'health'],
        ['EP-0003', 'GET', 'api/orders/recent'],
        ['EP-0004', 'GET', 'v2/orders/{id}'],
      ].map(([id, verb, route]) => ({
        id,
        verb,
        route,
        entry_class: 'ui' as const,
        action_symbol: `C.${id}`,
        file: 'f',
        lines: [1, 1] as [number, number],
        auth: [],
        request_type: null,
        response_type: null,
        calls: [],
        db_objects: [],
        flags: [],
        unresolved_calls: [],
      })),
    };
    const call = (id: string, url: string, resolved = true) => ({
      id,
      verb: 'GET',
      url_pattern: url,
      resolved,
      service_symbol: null,
      file: 'f',
      lines: [1, 1] as [number, number],
      callers: [],
    });
    const frontend: Inventory = {
      repo: 'web',
      snapshot: '1',
      commit: 'b'.repeat(40),
      extractor: { name: 't', version: '1' },
      http_calls: [
        call('A', '{base}/api/orders/{id}'),
        call('B', '/api/orders/recent'),
        call('C', '/orders/{id}'),
        call('D', '{dynamic}', false),
      ],
    };
    const join = joinInventories('1', [backend, frontend]);
    expect(join.links).toEqual([
      {
        endpoint_id: 'EP-0001',
        repo: 'web',
        http_call_id: 'A',
        match: 'pattern',
      },
      {
        endpoint_id: 'EP-0003',
        repo: 'web',
        http_call_id: 'B',
        match: 'exact',
      },
    ]);
    expect(join.ambiguous).toEqual([]);
    expect(join.frontend_unmatched).toEqual([
      { repo: 'web', http_call_id: 'C', reason: 'no_endpoint' },
      { repo: 'web', http_call_id: 'D', reason: 'unresolved_url' },
    ]);
    expect(join.join_rate).toBe(0.5);
  });
});

describe('join edge cases', () => {
  const ep = (id: string, verb: string, route: string) => ({
    id,
    verb,
    route,
    entry_class: 'ui' as const,
    action_symbol: `C.${id}`,
    file: 'f',
    lines: [1, 1] as [number, number],
    auth: [],
    request_type: null,
    response_type: null,
    calls: [],
    db_objects: [],
    flags: [],
    unresolved_calls: [],
  });
  const call = (id: string, verb: string, url: string) => ({
    id,
    verb,
    url_pattern: url,
    resolved: true,
    service_symbol: null,
    file: 'f',
    lines: [1, 1] as [number, number],
    callers: [],
  });
  const inv = (
    repo: string,
    endpoints: ReturnType<typeof ep>[],
    calls: ReturnType<typeof call>[],
  ): Inventory => ({
    repo,
    snapshot: '1',
    commit: 'a'.repeat(40),
    extractor: { name: 't', version: '1' },
    endpoints,
    http_calls: calls,
  });

  it('links calls in a full-stack repo to its own endpoints, catch-alls, ANY handlers and form actions', () => {
    const app = inv(
      'app',
      [
        ep('EP-0001', 'GET', 'files/{*path}'),
        ep('EP-0002', 'ANY', 'api/proxy'),
        ep('EP-0003', 'POST', 'invoices/{id}?/credit'),
        ep('EP-0004', 'POST', 'invoices/{id}?/void'),
      ],
      [
        call('HC-1', 'GET', '{base}/files/a/b.pdf'),
        call('HC-2', 'DELETE', 'api/proxy'),
        call('HC-3', 'POST', 'invoices/{id}?/credit'),
        call('HC-4', 'GET', '{base}/other'),
      ],
    );
    const join = joinInventories('1', [app]);
    expect(
      join.links.map((l) => `${l.http_call_id}->${l.endpoint_id}`),
    ).toEqual(['HC-1->EP-0001', 'HC-2->EP-0002', 'HC-3->EP-0003']);
    expect(join.frontend_unmatched).toEqual([
      { repo: 'app', http_call_id: 'HC-4', reason: 'no_endpoint' },
    ]);
  });

  it('joins a frontend calling gRPC methods and a REST sign-in fully to its backend', () => {
    const backend = inv(
      'api',
      [
        ep('EP-0001', 'GRPC', 'invoicing.v1.InvoiceService/GetInvoice'),
        ep('EP-0002', 'GRPC', 'invoicing.v1.InvoiceService/ListInvoices'),
        ep('EP-0003', 'GRPC', 'invoicing.v1.CreditNoteService/IssueCreditNote'),
        ep('EP-0004', 'POST', 'api/auth/login'),
        ep('EP-0005', 'POST', 'api/auth/refresh'),
      ],
      [],
    );
    const web = inv(
      'web',
      [],
      [
        call('HC-1', 'POST', '{apiUrl}/api/auth/login'),
        call('HC-2', 'POST', '{apiUrl}/api/auth/refresh'),
        call('HC-3', 'GRPC', 'invoicing.v1.InvoiceService/GetInvoice'),
        call('HC-4', 'GRPC', 'invoicing.v1.InvoiceService/ListInvoices'),
        call('HC-5', 'GRPC', 'invoicing.v1.CreditNoteService/IssueCreditNote'),
      ],
    );
    const join = joinInventories('1', [backend, web]);
    expect(
      join.links.map((l) => `${l.http_call_id}->${l.endpoint_id} ${l.match}`),
    ).toEqual([
      'HC-1->EP-0004 pattern',
      'HC-2->EP-0005 pattern',
      'HC-3->EP-0001 exact',
      'HC-4->EP-0002 exact',
      'HC-5->EP-0003 exact',
    ]);
    expect(join.frontend_unmatched).toEqual([]);
    expect(join.ambiguous).toEqual([]);
    expect(join.backend_unmatched).toEqual([]);
    expect(join.join_rate).toBe(1);
  });

  it('links a gRPC call only to a GRPC endpoint of exactly its full name', () => {
    const backend = inv(
      'api',
      [
        ep('EP-0001', 'GRPC', 'invoicing.v1.InvoiceService/GetInvoice'),
        ep('EP-0002', 'ANY', 'invoicing.v1.CreditNoteService/{*rest}'),
        ep('EP-0003', 'GRPC', 'invoicing.v1.InvoiceService/VoidInvoice'),
      ],
      [],
    );
    const gateway = inv(
      'gateway',
      [ep('EP-0004', 'GRPC', 'invoicing.v1.InvoiceService/VoidInvoice')],
      [],
    );
    const web = inv(
      'web',
      [],
      [
        // gRPC names are case-sensitive.
        call('HC-1', 'GRPC', 'invoicing.v1.InvoiceService/getInvoice'),
        // A base URL is not part of the name, so it is never matched by suffix.
        call('HC-2', 'GRPC', '{apiUrl}/invoicing.v1.InvoiceService/GetInvoice'),
        // A service or method that is not known is not a name.
        call('HC-3', 'GRPC', 'invoicing.v1.InvoiceService/{method}'),
        // A handler for ANY verb never takes a gRPC method.
        call('HC-4', 'GRPC', 'invoicing.v1.CreditNoteService/IssueCreditNote'),
        // An HTTP call never links to a gRPC method.
        call('HC-5', 'POST', 'invoicing.v1.InvoiceService/GetInvoice'),
        // Two endpoints of one name are ambiguous, as for HTTP.
        call('HC-6', 'GRPC', 'invoicing.v1.InvoiceService/VoidInvoice'),
      ],
    );
    const join = joinInventories('1', [backend, gateway, web]);
    expect(join.links).toEqual([]);
    expect(join.ambiguous).toEqual([
      {
        repo: 'web',
        http_call_id: 'HC-6',
        candidates: ['EP-0003', 'EP-0004'],
      },
    ]);
    expect(
      join.frontend_unmatched.map((u) => `${u.http_call_id} ${u.reason}`),
    ).toEqual([
      'HC-1 grpc_name_case',
      'HC-2 no_endpoint',
      'HC-3 no_endpoint',
      'HC-4 no_endpoint',
      'HC-5 no_endpoint',
    ]);
  });

  it('holds GRPC endpoints and resolved gRPC calls to the full-name form, with no params', () => {
    const backend = inv(
      'api',
      [
        ep('EP-0001', 'GRPC', 'invoicing.v1.InvoiceService/GetInvoice'),
        ep('EP-0002', 'GRPC', '/invoicing.v1.InvoiceService/ListInvoices'),
        ep('EP-0003', 'GRPC', 'invoicing.v1.InvoiceService/CreateInvoice'),
      ],
      [],
    );
    backend.endpoints![2].params = [
      { name: 'id', in: 'query', required: true, schema: { type: 'string' } },
    ];
    expect(validate('inventory', backend)).toEqual([
      '/endpoints/1/route: must match pattern "^[A-Za-z_][A-Za-z0-9_]*(?:\\.[A-Za-z_][A-Za-z0-9_]*)*/[A-Za-z_][A-Za-z0-9_]*$"',
      '/endpoints/1: must match "then" schema',
      '/endpoints/2/params: must NOT have more than 0 items',
      '/endpoints/2: must match "then" schema',
    ]);
    const web = inv(
      'web',
      [],
      [
        call('HC-1', 'GRPC', 'invoicing.v1.InvoiceService/GetInvoice'),
        call('HC-2', 'GRPC', '{apiUrl}/invoicing.v1.InvoiceService/GetInvoice'),
        { ...call('HC-3', 'GRPC', '{service}/GetInvoice'), resolved: false },
        // Another spelling would skip the GRPC rules (and the exact join).
        call(
          'HC-4',
          'GRPC-WEB',
          '{apiUrl}/invoicing.v1.InvoiceService/GetInvoice',
        ),
        call('HC-5', 'grpc', 'invoicing.v1.InvoiceService/GetInvoice'),
      ],
    );
    const problems = validate('inventory', web);
    expect(problems).toContain(
      '/http_calls/1/url_pattern: must match pattern "^[A-Za-z_][A-Za-z0-9_]*(?:\\.[A-Za-z_][A-Za-z0-9_]*)*/[A-Za-z_][A-Za-z0-9_]*$"',
    );
    expect(
      [...new Set(problems.map((p) => p.split(/[:/]/)[2]))].sort(),
    ).toEqual(['1', '3', '4']);
    // The schema and the join use one definition of a full name.
    const patterns = [
      inventorySchema.properties.http_calls.items.then.properties.url_pattern
        .pattern,
      inventorySchema.properties.endpoints.items.then.properties.route.pattern,
    ];
    for (const p of patterns)
      expect(new RegExp(p).source).toBe(GRPC_ROUTE.source);
  });
});

describe('assign-endpoint-ids', () => {
  it('gives one handler serving two routes two stable ids', () => {
    const endpoint = (route: string) => ({
      verb: 'GET',
      route,
      entry_class: 'ui' as const,
      action_symbol: 'InvoicesController.Get',
      file: 'f',
      lines: [1, 2] as [number, number],
      auth: [],
      request_type: null,
      response_type: null,
      calls: [],
      db_objects: [],
      flags: [],
      unresolved_calls: [],
    });
    const make = (): Inventory => ({
      repo: 'api',
      snapshot: '1',
      commit: 'a'.repeat(40),
      extractor: { name: 't', version: '1' },
      endpoints: [endpoint('invoices/{id}'), endpoint('v2/invoices/{id}')],
    });
    const rows: Parameters<typeof assignEndpointIds>[0] = [];
    const first = make();
    expect(assignEndpointIds(rows, [first], '1', new Set()).added).toEqual([
      'EP-0001',
      'EP-0002',
    ]);
    const again = make();
    const result = assignEndpointIds(
      rows,
      [again],
      '2',
      new Set(['EP-0001', 'EP-0002']),
    );
    expect(result.added).toEqual([]);
    expect(again.endpoints!.map((e) => e.id)).toEqual(['EP-0001', 'EP-0002']);
  });
});

describe('history', () => {
  it.each([
    [
      'Merge pull request #12 from org/feature/ABC-1-x',
      '',
      { pr: 12, branch: 'feature/ABC-1-x' },
    ],
    ['Add export (#34)', '', { pr: 34, branch: null }],
    ['Merged PR 56: Add export', '', { pr: 56, branch: null }],
    [
      'Merged in feature/ABC-2 (pull request #7)',
      '',
      { pr: 7, branch: 'feature/ABC-2' },
    ],
    [
      "Merge branch 'feature/ABC-3' into 'main'",
      'See merge request group/app!88',
      { pr: 88, branch: 'feature/ABC-3' },
    ],
    ['Fix typo', '', { pr: null, branch: null }],
  ])('parses "%s"', (subject, body, expected) => {
    expect(parseMergeMessage(subject, body)).toEqual(expected);
  });

  it('pages through GitHub pull requests and keeps only merged ones', async () => {
    const pages = [
      Array.from({ length: 100 }, (_, i) => pr(i + 1, i % 2 === 0)),
      [pr(101, true)],
    ];
    const urls: string[] = [];
    const fake = (async (url: URL) => {
      urls.push(String(url));
      return new Response(
        JSON.stringify(pages[Number(url.searchParams.get('page')) - 1]),
      );
    }) as unknown as typeof fetch;
    const pulls = await fetchGitHubPulls(
      'https://api.github.com',
      'org/app',
      'tok',
      fake,
    );
    expect(urls).toHaveLength(2);
    expect(pulls).toHaveLength(51);
    expect(pulls[0]).toMatchObject({ number: 1, branch: 'b1', base: 'main' });
  });
});

function pr(number: number, merged: boolean) {
  return {
    number,
    title: `PR ${number}`,
    body: null,
    head: { ref: `b${number}` },
    base: { ref: 'main' },
    merge_commit_sha: 'c'.repeat(40),
    merged_at: merged ? '2026-01-01T00:00:00Z' : null,
    user: { login: 'dev' },
  };
}

describe('jira', () => {
  const config = {
    jira: {
      access: 'rest',
      deployment: 'cloud',
      baseUrl: 'https://x.atlassian.net',
      jql: 'project = ABC',
      exportPath: 'inputs/jira/',
      fields: { acceptanceCriteria: 'customfield_10042', client: null },
    },
  } as unknown as Config;

  it('flattens Atlassian Document Format to text', () => {
    const adf = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'First' },
            { type: 'hardBreak' },
            { type: 'text', text: 'line' },
          ],
        },
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'item' }],
                },
              ],
            },
          ],
        },
      ],
    };
    expect(toText(adf)).toBe('First\nline\nitem');
  });

  it('pages Jira Cloud with nextPageToken', async () => {
    const seen: string[] = [];
    const fake = (async (url: URL, init: RequestInit) => {
      seen.push(url.searchParams.get('nextPageToken') ?? 'first');
      expect((init.headers as Record<string, string>).authorization).toMatch(
        /^Basic /,
      );
      const token = url.searchParams.get('nextPageToken');
      const issues = [
        {
          key: token ? 'ABC-2' : 'ABC-1',
          fields: {
            summary: 's',
            issuetype: { name: 'Bug' },
            customfield_10042: 'AC',
          },
        },
      ];
      return new Response(
        JSON.stringify(
          token
            ? { issues, isLast: true }
            : { issues, nextPageToken: 't2', isLast: false },
        ),
      );
    }) as unknown as typeof fetch;
    const issues = await fetchIssues(
      config,
      { JIRA_EMAIL: 'a@example.com', JIRA_API_TOKEN: 't' },
      fake,
    );
    expect(seen).toEqual(['first', 't2']);
    expect(issues.map((i) => [i.key, i.type, i.acceptance_criteria])).toEqual([
      ['ABC-1', 'Bug', 'AC'],
      ['ABC-2', 'Bug', 'AC'],
    ]);
  });

  it('pages Jira Data Center with startAt and a bearer token', async () => {
    const dc = { jira: { ...config.jira, deployment: 'datacenter' } } as Config;
    const fake = (async (url: URL, init: RequestInit) => {
      expect(url.pathname).toBe('/rest/api/2/search');
      expect((init.headers as Record<string, string>).authorization).toBe(
        'Bearer t',
      );
      const start = Number(url.searchParams.get('startAt'));
      return new Response(
        JSON.stringify({
          total: 3,
          issues: [{ key: `ABC-${start + 1}`, fields: {} }],
        }),
      );
    }) as unknown as typeof fetch;
    const issues = await fetchIssues(dc, { JIRA_API_TOKEN: 't' }, fake);
    expect(issues.map((i) => i.key)).toEqual(['ABC-1', 'ABC-2', 'ABC-3']);
  });

  it('parses quoted CSV with commas, quotes and newlines', () => {
    expect(parseCsv('a,b\n"x, y","say ""hi""\nthere"\r\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"\nthere'],
    ]);
    const issues = issuesFromCsv(
      'Issue key,Summary,Fix Version/s,Fix Version/s\nABC-1,Thing,1.0,1.1\n',
      {
        acceptanceCriteria: null,
        client: null,
      },
    );
    expect(issues[0]).toMatchObject({
      key: 'ABC-1',
      fix_versions: ['1.0', '1.1'],
    });
  });
});

describe('ledger', () => {
  const row = (id: string, capability = 'a.b') => ({
    endpoint_id: id,
    capability,
    status: 'queued' as const,
    attempts: 0,
    pull_request: null,
    last_error: null,
  });

  it('keeps one controller together and respects the batch size', () => {
    const ledger = {
      snapshot: '1',
      rows: ['EP-0001', 'EP-0002', 'EP-0003', 'EP-0004', 'EP-0005'].map((id) =>
        row(id),
      ),
    };
    const controller = (id: string) =>
      ({
        'EP-0001': 'A',
        'EP-0002': 'A',
        'EP-0003': 'B',
        'EP-0004': 'B',
        'EP-0005': 'B',
      })[id]!;
    expect(
      pickBatch(
        ledger,
        { paused: false, batch_size: 3, pilot_capability: null },
        controller,
      ).ids,
    ).toEqual(['EP-0001', 'EP-0002']);
    expect(
      pickBatch(
        ledger,
        { paused: false, batch_size: 1, pilot_capability: null },
        controller,
      ).ids,
    ).toEqual(['EP-0001']);
  });

  it('takes only the pilot capability while it has queued rows', () => {
    const ledger = {
      snapshot: '1',
      rows: [row('EP-0001', 'x.one'), row('EP-0002', 'x.two')],
    };
    const r = pickBatch(
      ledger,
      { paused: false, batch_size: 10, pilot_capability: 'x.two' },
      () => 'C',
    );
    expect(r).toEqual({ ids: ['EP-0002'], pilot: 'x.two' });
  });

  it('registers scenario ids once, stable across reruns', () => {
    const rows: Parameters<typeof registerScenarioIds>[0] = [];
    const entries = [
      { endpoint_id: 'EP-0001', capability: 'a.b', title: 'Do  the Thing' },
    ];
    const first = registerScenarioIds(rows, entries, '1');
    expect(
      registerScenarioIds(
        rows,
        [{ ...entries[0], title: 'do the thing' }],
        '2',
      ),
    ).toEqual([]);
    expect(first[0].id).toMatch(/^a\.b\.[0-9a-f]{4}$/);
  });
});

describe('misc', () => {
  it("names a skill of each framework's set, and none for a framework without one", () => {
    const manifest = JSON.parse(
      readFileSync(
        join(import.meta.dirname, '../../../skills/manifest.json'),
        'utf8',
      ),
    ) as {
      sets: Record<string, unknown>;
      skills: { name: string; set: string }[];
    };
    for (const [fw, skill] of Object.entries(FRAMEWORK_SKILL)) {
      const set = `framework-${fw}`;
      if (skill === null) expect(manifest.sets[set]).toBeUndefined();
      else expect(manifest.skills.find((s) => s.name === skill)?.set).toBe(set);
    }
    expect(FRAMEWORK_SKILL.astro).toBeNull();
  });

  it('adds a framework set without dropping the ones installed, since --frameworks replaces the list', () => {
    expect(
      addFrameworkCommand(['core', 'design', 'framework-react'], 'angular'),
    ).toBe('npx nx g @graph-rag-kit/nx:init --frameworks angular,react');
    expect(addFrameworkCommand([], 'vue')).toBe(
      'npx nx g @graph-rag-kit/nx:init --frameworks vue',
    );
  });

  it('recognises recommended models by name', () => {
    expect(isRecommended('claude-opus-5-5')).toBe(true);
    expect(isRecommended('gemini-argon-pro')).toBe(true);
    expect(isRecommended('composer-2.5')).toBe(false);
  });

  it('samples reproducibly from a seed', () => {
    const items = Array.from({ length: 20 }, (_, i) => i);
    expect(seededSample(items, 3, 's')).toEqual(seededSample(items, 3, 's'));
    expect(seededSample(items, 3, 's')).not.toEqual(
      seededSample(items, 3, 't'),
    );
  });
});

// ---------------------------------------------------------------------------
// Phase 2
// ---------------------------------------------------------------------------

describe('line mapping between two commits', () => {
  const diff = [
    'diff --git a/src/a.ts b/src/a.ts',
    '--- a/src/a.ts',
    '+++ b/src/a.ts',
    '@@ -3,0 +4,2 @@ class A {',
    '+  added();',
    '+  added2();',
    '@@ -10 +12 @@',
    '-  old();',
    '+  new();',
    'diff --git a/src/gone.ts b/src/gone.ts',
    '--- a/src/gone.ts',
    '+++ /dev/null',
    '@@ -1,4 +0,0 @@',
  ].join('\n');
  const hunks = parseHunks(diff);

  it('parses hunks per file, deleted files under their old path', () => {
    expect([...hunks.keys()]).toEqual(['src/a.ts', 'src/gone.ts']);
    expect(hunks.get('src/a.ts')).toEqual([
      { oldStart: 3, oldCount: 0, newStart: 4, newCount: 2 },
      { oldStart: 10, oldCount: 1, newStart: 12, newCount: 1 },
    ]);
  });

  it('moves untouched lines by the hunks above them, and refuses changed ones', () => {
    const a = hunks.get('src/a.ts')!;
    expect(mapRange(a, [1, 3])).toEqual([1, 3]); // insertion right after line 3
    expect(mapRange(a, [5, 8])).toEqual([7, 10]);
    expect(mapRange(a, [9, 11])).toBeNull();
    expect(mapRange(a, [3, 4])).toBeNull(); // the insertion lands inside
    expect(mapRangeLoose(a, [9, 11])).toEqual([11, 13]);
    expect(mapRange(hunks.get('src/gone.ts')!, [2, 3])).toBeNull();
  });

  it('sees changes on the new side, pure deletions included', () => {
    const del = [{ oldStart: 5, oldCount: 2, newStart: 4, newCount: 0 }];
    expect(overlapsNew(del, [3, 5])).toBe(true);
    expect(overlapsNew(del, [5, 9])).toBe(false);
    expect(overlapsOld(del, [6, 8])).toBe(true);
  });
});

describe('line mapping edge cases (review fixes)', () => {
  it('maps lines that a hunk shrank or deleted onto where the change landed', () => {
    // Old lines 3-6 became one line: evidence at old 5-10 must cover new 3-7.
    expect(
      mapRangeLoose(
        [{ oldStart: 3, oldCount: 4, newStart: 3, newCount: 1 }],
        [5, 10],
      ),
    ).toEqual([3, 7]);
    // Old lines 5-8 deleted outright: cover both neighbours, new 4 and 5.
    expect(
      mapRangeLoose(
        [{ oldStart: 5, oldCount: 4, newStart: 4, newCount: 0 }],
        [5, 8],
      ),
    ).toEqual([4, 5]);
  });

  it('reads paths with spaces, non-ASCII and quotes, and ignores +++ and --- inside hunks', () => {
    const diff = [
      'diff --git a/sp ace.ts b/sp ace.ts',
      '--- a/sp ace.ts\t',
      '+++ b/sp ace.ts\t',
      '@@ -1 +1 @@',
      '-a',
      '+b',
      'diff --git "a/caf\\303\\251.ts" "b/caf\\303\\251.ts"',
      '--- "a/caf\\303\\251.ts"',
      '+++ "b/caf\\303\\251.ts"',
      '@@ -1,0 +2 @@',
      '+++ note',
      '@@ -9 +10 @@',
      '--- old sql comment',
      '+x',
    ].join('\n');
    const hunks = parseHunks(diff);
    expect([...hunks.keys()].sort()).toEqual(['café.ts', 'sp ace.ts']);
    expect(hunks.get('café.ts')).toHaveLength(2);
  });

  it('finds the commit behind deleted and shrunk evidence, and only that commit', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kit-lines-'));
    const g = (...args: string[]) =>
      execFileSync('git', args, {
        cwd: dir,
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 't',
          GIT_AUTHOR_EMAIL: 't@e.x',
          GIT_COMMITTER_NAME: 't',
          GIT_COMMITTER_EMAIL: 't@e.x',
        },
      })
        .toString()
        .trim();
    const lines = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`);
    const write = (l: string[]) =>
      writeFileSync(join(dir, 'f é.ts'), l.join('\n') + '\n');
    try {
      g('init', '-q');
      write(lines);
      g('add', '-A');
      g('commit', '-qm', 'base');
      const from = g('rev-parse', 'HEAD');
      write(['line 1 edited', ...lines.slice(1)]);
      g('commit', '-qam', 'unrelated');
      write(['line 1 edited', ...lines.slice(1, 4), ...lines.slice(8)]);
      g('commit', '-qam', 'delete middle');
      write(['line 1 edited', ...lines.slice(1, 4), ...lines.slice(8, 9)]);
      g('commit', '-qam', 'delete tail');
      const to = g('rev-parse', 'HEAD');
      const subject = (sha: string) => g('log', '-1', '--format=%s', sha);
      const hunks = repoHunks(dir, from, to).get('f é.ts') ?? [];
      expect(hunks.length).toBeGreaterThan(0);
      // Old lines 5-8 (deleted in the middle) and 11-12 (deleted at the end).
      expect(
        commitsBehindLines(
          dir,
          from,
          to,
          'f é.ts',
          hunks,
          [5, 8],
          'line 5',
        ).map(subject),
      ).toEqual(['delete middle']);
      expect(
        commitsBehindLines(
          dir,
          from,
          to,
          'f é.ts',
          hunks,
          [11, 12],
          'line 11',
        ).map(subject),
      ).toEqual(['delete tail']);
      // A range past the end of the file never falls back to every commit on the file.
      expect(
        commitsTouchingLines(dir, from, to, 'f é.ts', [20, 22]).map(subject),
      ).not.toContain('unrelated');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('ticket matches', () => {
  const sha = 'a'.repeat(40);
  const changes: Changes = {
    from: '1.0',
    to: '1.1',
    repos: {},
    endpoints: [
      {
        endpoint_id: 'EP-0001',
        repo: 'api',
        change: 'changed',
        reasons: ['symbol X changed'],
        commits: [sha],
        ticket_keys: [],
        rename_candidate: null,
      },
      {
        endpoint_id: 'EP-0002',
        repo: 'api',
        change: 'added',
        reasons: ['new endpoint'],
        commits: [],
        ticket_keys: ['INV-1'],
        rename_candidate: null,
      },
    ],
    unattached: [],
    commits: [
      {
        sha,
        repo: 'api',
        date: '2026-02-15T10:00:00Z',
        author: 'Sam Lee',
        subject: 'Round credit notes to cents',
        pr: null,
        branch: null,
        ticket_keys: [],
      },
    ],
    tickets: [],
  };
  const issue: Issue = {
    key: 'INV-5',
    type: 'Story',
    status: 'Done',
    resolution: 'Done',
    fix_versions: ['1.1'],
    affects_versions: [],
    summary: 'Round credit notes to cents',
    description: 'Credit note amounts are rounded to two decimals.',
    acceptance_criteria: null,
    client: null,
    assignee: 'Sam Lee',
    created: '2026-02-10 09:00',
    resolved: '2026-02-20 17:00',
    links: [],
    comments: [],
  };
  const issues = new Map([['INV-5', issue]]);
  const read = () =>
    'Round credit notes to cents\n\n+ return Math.round(amount * 100) / 100;';
  const match = (
    types: ('a' | 'b' | 'c' | 'd')[],
    confidence: 'high' | 'medium',
    decision: 'accepted' | 'pending' = 'accepted',
  ): Matches => ({
    matches: [
      {
        change_ref: 'EP-0001',
        ticket_key: 'INV-5',
        confidence,
        decision,
        signals: types.map((type) => ({
          type,
          commit: sha,
          ticket_quote:
            type === 'a' ? 'rounded to two decimals' : 'Round credit notes',
          code_or_commit_quote:
            type === 'a' ? 'Math.round(amount * 100)' : 'Round credit notes',
        })),
      },
    ],
    untracked: [],
    model: 'test',
  });

  it('recomputes confidence from the signals that check out', () => {
    expect(
      matchProblems(changes, match(['a', 'b', 'c', 'd'], 'high'), issues, read),
    ).toEqual([]);
    expect(
      matchProblems(
        changes,
        match(['a', 'd'], 'medium', 'pending'),
        issues,
        read,
      ),
    ).toEqual([]);
    expect(
      matchProblems(changes, match(['a', 'b'], 'high'), issues, read),
    ).toEqual([
      'match 0 (EP-0001 -> INV-5): confidence is high, but the signals make it medium',
    ]);
    expect(
      matchProblems(changes, match(['b', 'c', 'd'], 'high'), issues, read),
    ).toContain(
      'match 0 (EP-0001 -> INV-5): the checked signals (b, c, d) do not make a match; list the change as untracked',
    );
    expect(
      matchProblems(
        changes,
        match(['a', 'b', 'c'], 'high', 'pending'),
        issues,
        read,
      ),
    ).toContain(
      'match 0 (EP-0001 -> INV-5): a high match is accepted; decision must be "accepted"',
    );
  });

  it('accepts a multi-line code quote from a diff, without the diff prefixes', () => {
    const raw =
      'Round credit notes\n\nbody\x00\ndiff --git a/x.ts b/x.ts\nindex 1..2 100644\n--- a/x.ts\n+++ b/x.ts\n@@ -1,3 +1,4 @@\n ctx();\n-old();\n+if (!invoice) {\n+  throw new NotFound();\n }\n';
    const text = commitQuoteText(raw);
    expect(text).toContain('if (!invoice) {\n  throw new NotFound();\n}');
    expect(text).toContain('ctx();\nold();');
    expect(text).not.toContain('+if');
  });

  it('does not count a rejected match as accounting for a change', () => {
    expect(
      matchProblems(
        changes,
        match(['a', 'd'], 'medium', 'rejected' as 'pending'),
        issues,
        read,
      ),
    ).toContain(
      'EP-0001: has no ticket key and is neither matched nor listed as untracked',
    );
  });

  it('rejects quotes that are not in the ticket or the commit, and changes that already have a key', () => {
    const bad = match(['a', 'd'], 'medium', 'pending');
    bad.matches[0].signals[0].code_or_commit_quote = 'Math.floor(amount)';
    const problems = matchProblems(changes, bad, issues, read);
    expect(problems[0]).toContain('code_or_commit_quote is not in commit');
    const keyed = match(['a', 'd'], 'medium', 'pending');
    keyed.matches[0].change_ref = 'EP-0002';
    expect(matchProblems(changes, keyed, issues, read)).toContain(
      'EP-0001: has no ticket key and is neither matched nor listed as untracked',
    );
  });
});

describe('taxonomy extension', () => {
  const previous: Taxonomy = {
    areas: [
      {
        slug: 'invoicing',
        name: 'Invoicing',
        capabilities: [
          {
            slug: 'invoices',
            name: 'Invoices',
            endpoint_ids: ['EP-0001'],
            named_from: [],
          },
          {
            slug: 'export',
            name: 'Export',
            endpoint_ids: ['EP-0003'],
            named_from: [],
          },
        ],
      },
    ],
    unassigned: [],
    disagreements: [],
  };
  const changes = {
    endpoints: [
      { endpoint_id: 'EP-0001', change: 'carried' },
      { endpoint_id: 'EP-0003', change: 'removed' },
      { endpoint_id: 'EP-0004', change: 'added' },
    ],
  } as Changes;

  it('drops removed endpoints and empty capabilities, and waits for new ones to be placed', () => {
    const next = extendTaxonomy(previous, changes);
    expect(next.areas[0].capabilities.map((c) => c.slug)).toEqual(['invoices']);
    expect(next.unassigned).toEqual([
      { endpoint_id: 'EP-0004', why: NOT_PLACED },
    ]);
    expect(
      taxonomyExtensionProblems(previous, next, changes, [
        'EP-0001',
        'EP-0004',
      ]),
    ).toEqual([
      'EP-0004: not placed yet; the capability-taxonomy role places new endpoints',
    ]);
  });

  it('refuses to move or rename what was already there', () => {
    const next = extendTaxonomy(previous, changes);
    next.unassigned = [];
    next.areas[0].capabilities[0].name = 'Bills';
    next.areas[0].capabilities.push({
      slug: 'locking',
      name: 'Locking',
      endpoint_ids: ['EP-0004', 'EP-0001'],
      named_from: [],
    });
    next.areas[0].capabilities[0].endpoint_ids = [];
    const problems = taxonomyExtensionProblems(previous, next, changes, [
      'EP-0001',
      'EP-0004',
    ]);
    expect(problems).toContain(
      'EP-0001: moved from invoicing.invoices to invoicing.locking; only new endpoints are placed in Phase 2 (a move is a taxonomy change of its own)',
    );
    expect(problems).toContain(
      'invoicing.invoices: renamed from "Invoices"; existing capabilities keep their names',
    );
  });
});

describe('delta checks', () => {
  const scenario = (key: string, title: string, then: string): Scenario => ({
    local_key: key,
    title,
    kind: 'success',
    steps: [
      { kw: 'Given', text: 'an invoice', ev: ['E1'] },
      { kw: 'Then', text: then, ev: ['E2'] },
    ],
    ui_routes: [],
    source: 'code',
    status: 'observed',
    confidence: 'high',
    confidence_reason: '',
  });
  const file = (snapshot: string, scenarios: Scenario[]): ScenarioFile => ({
    endpoint_id: 'EP-0001',
    snapshot,
    capability: 'invoicing.invoices',
    scenarios,
    uncovered: [],
    unknowns: [],
    model: 'test',
  });
  const ids: ScenarioIdRow[] = [
    {
      id: 'invoicing.invoices.aaaa',
      endpoint_id: 'EP-0001',
      title: 'Show',
      first_seen: '1.0',
    },
    {
      id: 'invoicing.invoices.bbbb',
      endpoint_id: 'EP-0001',
      title: 'Hide',
      first_seen: '1.0',
    },
  ];
  const evidence = {
    endpoint_id: 'EP-0001',
    snapshot: '1.1',
    side: 'backend',
    ui: 'not_applicable',
    evidence: [
      {
        ev: 'E1',
        kind: 'branch',
        repo: 'api',
        file: 'a.ts',
        lines: [1, 1],
        symbol: 'A',
        snippet: 'if (x)',
        note: '',
      },
      {
        ev: 'E2',
        kind: 'response',
        repo: 'api',
        file: 'a.ts',
        lines: [2, 2],
        symbol: 'A',
        snippet: 'return y',
        note: '',
      },
    ],
    unresolved: [],
    changed_items: [{ ev: 'E2', commits: [] }],
    truncated: false,
    model: 'test',
  } as Evidence;
  const inputs = (delta: Partial<Delta>, now: Scenario[]): DeltaInputs => ({
    id: 'EP-0001',
    from: '1.0',
    to: '1.1',
    change: 'changed',
    delta: {
      endpoint_id: 'EP-0001',
      from: '1.0',
      to: '1.1',
      change: 'changed',
      scenarios: [],
      removed: [],
      neutral: [],
      mismatches: [],
      model: 'test',
      ...delta,
    },
    deltaVerify: null,
    scenarios: file('1.1', now),
    evidence: [evidence],
    previous: file('1.0', [
      scenario('s1', 'Show', 'y is returned'),
      scenario('s2', 'Hide', 'nothing is returned'),
    ]),
    scenarioIds: ids,
    tickets: [],
    issues: new Map(),
  });

  it('passes when every scenario before and after is accounted for', () => {
    expect(
      deltaProblems(
        inputs(
          {
            scenarios: [
              {
                local_key: 's1',
                relation: 'changed',
                was: 'invoicing.invoices.aaaa',
              },
            ],
            removed: [
              {
                id: 'invoicing.invoices.bbbb',
                reason: 'branch removed',
                ev: [],
              },
            ],
          },
          [scenario('s1', 'Show', 'z is returned')],
        ),
      ),
    ).toEqual([]);
  });

  it('finds a dropped scenario, a reworded unchanged one and an unreflected change', () => {
    const problems = deltaProblems(
      inputs(
        {
          scenarios: [
            {
              local_key: 's1',
              relation: 'unchanged',
              was: 'invoicing.invoices.aaaa',
            },
          ],
        },
        [scenario('s1', 'Show', 'z is returned')],
      ),
    );
    expect(problems).toEqual([
      'EP-0001 s1: marked unchanged but its title, kind or steps differ from invoicing.invoices.aaaa; do not reword unchanged scenarios',
      'EP-0001: invoicing.invoices.bbbb from 1.0 is neither kept, changed nor removed',
      'EP-0001: changed item E2 is in no changed, added or removed scenario and not listed as neutral',
    ]);
  });

  it('rejects delta-verify quotes too short to be evidence', () => {
    const x = inputs(
      {
        scenarios: [
          {
            local_key: 's1',
            relation: 'changed',
            was: 'invoicing.invoices.aaaa',
          },
        ],
        removed: [
          { id: 'invoicing.invoices.bbbb', reason: 'branch removed', ev: [] },
        ],
      },
      [scenario('s1', 'Show', 'z is returned')],
    );
    x.deltaVerify = {
      endpoint_id: 'EP-0001',
      snapshot: '1.1',
      uncovered_changes: [],
      rejected_neutral: [],
      intent_failures: [],
      bad_removals: [{ id: 'invoicing.invoices.bbbb', quote: '(' }],
      missed_mismatches: [],
      verdict: 'fail',
      model: 'test',
    };
    x.evidence[0].evidence[0].snippet = 'if (x)';
    expect(deltaProblems(x)).toContain(
      'EP-0001: delta-verify bad removal invoicing.invoices.bbbb: quote is shorter than 4 characters or not an exact substring of a snippet',
    );
  });

  it('checks that a removed endpoint removes every scenario it had', () => {
    const previous = file('1.0', [
      scenario('s1', 'Show', 'y'),
      scenario('s2', 'Hide', 'n'),
    ]);
    const delta: Delta = {
      endpoint_id: 'EP-0001',
      from: '1.0',
      to: '1.1',
      change: 'removed',
      scenarios: [],
      removed: [
        {
          id: 'invoicing.invoices.aaaa',
          reason: 'endpoint removed in 1.1',
          ev: [],
        },
      ],
      neutral: [],
      mismatches: [],
      model: 'test',
    };
    expect(removedDeltaProblems('EP-0001', delta, previous, ids)).toEqual([
      'EP-0001: removed endpoint, but invoicing.invoices.bbbb from its previous snapshot is not removed',
    ]);
    expect(removedDeltaProblems('EP-0001', null, previous, ids)).toEqual([
      'EP-0001: removed endpoint has no data/deltas/EP-0001.json',
    ]);
    expect(
      removedDeltaProblems('EP-0001', delta, previous, ids.slice(0, 1)),
    ).toContain(
      'EP-0001: scenario "Hide" has no permanent id; run register-ids for the previous snapshot',
    );
  });

  it('keeps a retitled scenario on its id as an alias', () => {
    const rows = structuredClone(ids);
    const added = registerScenarioIds(
      rows,
      [
        {
          endpoint_id: 'EP-0001',
          capability: 'invoicing.invoices',
          title: 'Show the invoice',
          was: 'invoicing.invoices.aaaa',
        },
      ],
      '1.1',
    );
    expect(added).toEqual([]);
    expect(rows[0].aliases).toEqual([
      { title: 'Show the invoice', snapshot: '1.1' },
    ]);
    expect(scenarioIdOf(rows, 'EP-0001', 'show the  invoice')).toBe(
      'invoicing.invoices.aaaa',
    );
  });
});
