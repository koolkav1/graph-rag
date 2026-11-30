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
import { pickBatch, registerScenarioIds } from './commands/ledger.js';
import { isRecommended } from './commands/preflight.js';
import { seededSample } from './commands/render.js';
import type { Config, Inventory } from './lib/types.js';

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
