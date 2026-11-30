// End to end against the invented invoicing example (examples/invoicing):
// real git repositories, every deterministic step, recorded model outputs.

import { execFileSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from './cli.js';

const EXAMPLE = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'examples',
  'invoicing',
);
const work = mkdtempSync(join(tmpdir(), 'kit-e2e-'));
const caps = join(work, 'capabilities');
const repoDir = (name: string) => join(work, `invoicing-${name}`);

function git(cwd: string, args: string[], env: Record<string, string> = {}) {
  return execFileSync('git', args, {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Example Dev',
      GIT_AUTHOR_EMAIL: 'dev@example.com',
      GIT_COMMITTER_NAME: 'Example Dev',
      GIT_COMMITTER_EMAIL: 'dev@example.com',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
    .toString()
    .trim();
}

/** Build each example repo's history: one commit per history entry, the snapshot tree on its last commit. */
function buildRepos() {
  const history = JSON.parse(
    readFileSync(join(EXAMPLE, 'history.json'), 'utf8'),
  ) as Record<
    string,
    Record<string, { message: string; pr_branch?: string }[]>
  >;
  let clock = Date.parse('2026-01-01T09:00:00Z');
  const prs: Record<string, { number: number; branch: string; sha: string }[]> =
    {};
  for (const [name, snapshots] of Object.entries(history)) {
    const dir = repoDir(name);
    mkdirSync(dir, { recursive: true });
    git(dir, ['init', '-q', '-b', 'main']);
    for (const [snap, commits] of Object.entries(snapshots)) {
      commits.forEach((c, i) => {
        if (i === commits.length - 1) {
          for (const entry of readdirSync(dir))
            if (entry !== '.git' && entry !== 'NOTES.md')
              rmSync(join(dir, entry), { recursive: true });
          cpSync(join(EXAMPLE, 'repos', name, snap), dir, { recursive: true });
        } else {
          writeFileSync(
            join(dir, 'NOTES.md'),
            `${readFileSafe(join(dir, 'NOTES.md'))}${c.message}\n`,
          );
        }
        clock += 86_400_000;
        const date = new Date(clock).toISOString();
        git(dir, ['add', '-A']);
        git(dir, ['commit', '-q', '--allow-empty', '-m', c.message], {
          GIT_AUTHOR_DATE: date,
          GIT_COMMITTER_DATE: date,
        });
        if (c.pr_branch) {
          const number = Number(c.message.match(/\(#(\d+)\)/)?.[1]);
          (prs[name] ??= []).push({
            number,
            branch: c.pr_branch,
            sha: git(dir, ['rev-parse', 'HEAD']),
          });
        }
      });
      git(dir, ['branch', `release/${snap}`]);
    }
  }
  return prs;
}

function readFileSafe(path: string) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

async function run(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main([...args, '--root', caps], process.env, {
    out: (l: string) => out.push(l),
    err: (l: string) => err.push(l),
  });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

async function ok(...args: string[]) {
  const r = await run(...args);
  if (r.code !== 0)
    throw new Error(`${args[0]} failed (${r.code}):\n${r.err}\n${r.out}`);
  return r.out;
}

const readJson = (path: string) =>
  JSON.parse(readFileSync(join(caps, path), 'utf8'));
const writeJsonFile = (path: string, data: unknown) =>
  writeFileSync(join(caps, path), JSON.stringify(data, null, 2) + '\n');

function placeRecorded(rel: string) {
  cpSync(
    join(EXAMPLE, 'recorded', '1.0', rel),
    join(caps, 'snapshots', '1.0', rel),
    { recursive: true },
  );
}

let prs: ReturnType<typeof buildRepos>;

beforeAll(() => {
  prs = buildRepos();
  mkdirSync(caps);
  git(caps, ['init', '-q', '-b', 'main']);
  git(work, ['init', '-q', '--bare', 'origin.git']);
  git(caps, ['remote', 'add', 'origin', join(work, 'origin.git')]);
});

afterAll(() => rmSync(work, { recursive: true, force: true }));

describe('Phase 0: inventory', () => {
  it('says what to do next at every stage', async () => {
    expect(await ok('status')).toContain(
      'next (agent): Follow prompts/0.1-bootstrap.md',
    );
  });

  it('writes the config from .env settings', async () => {
    await ok('config-from-env', '--env-file', join(EXAMPLE, 'example.env'));
    mkdirSync(join(caps, 'inputs', 'jira'), { recursive: true });
    cpSync(
      join(EXAMPLE, 'jira', 'export.csv'),
      join(caps, 'inputs', 'jira', 'export.csv'),
    );
    const out = await ok('preflight', '--phase', 'history');
    expect(out).toContain('repo invoicing-backend');
    expect(await ok('status')).toContain(
      'prompts/0.2-build-extractor.md for repo invoicing-backend',
    );
    const config = readFileSync(join(caps, 'capabilities.config.yaml'), 'utf8');
    const extractor = `node ${join(EXAMPLE, 'recorded-extractor.mjs')} --repo {repo} --snapshot {snapshot} --commit {commit} --out {out}`;
    writeFileSync(
      join(caps, 'capabilities.config.yaml'),
      config.replaceAll('extractor: null', `extractor: "${extractor}"`),
    );
    expect(await ok('status')).toContain(
      'prompts/phase0-extract.md for snapshot 1.0',
    );
  });

  it('pins sources and records the exact commits', async () => {
    await ok('pin-sources', '--snapshot', '1.0', '--no-fetch');
    const manifest = readJson('snapshots/1.0/manifest.json');
    expect(manifest.repos['invoicing-backend'].commit).toBe(
      git(repoDir('backend'), ['rev-parse', 'release/1.0']),
    );
    expect(git(repoDir('backend'), ['rev-parse', 'HEAD'])).toBe(
      manifest.repos['invoicing-backend'].commit,
    );
  });

  it('assigns permanent endpoint ids and joins frontend to backend', async () => {
    await ok('run-extractors', '--snapshot', '1.0');
    await ok('assign-endpoint-ids', '--snapshot', '1.0');
    const ids = readJson('ids/endpoints.json').endpoints.map(
      (e: { id: string; route: string }) => `${e.id} ${e.route}`,
    );
    expect(ids).toEqual([
      'EP-0001 api/invoices/{id}',
      'EP-0002 api/invoices/{id}/credit-notes',
      'EP-0003 health',
    ]);
    const out = await ok('join', '--snapshot', '1.0');
    expect(out).toContain('join rate 100.0%');
    expect(readJson('snapshots/1.0/inventory/join.json').links).toHaveLength(2);
    await ok('init-snapshot', '--snapshot', '1.0');
    expect(
      readJson('snapshots/1.0/ledger.json').rows.every(
        (r: { status: string }) => r.status === 'queued',
      ),
    ).toBe(true);
  });

  it('keeps ids stable in the next snapshot and adds new ones', async () => {
    await ok('pin-sources', '--snapshot', '1.1', '--no-fetch');
    await ok('run-extractors', '--snapshot', '1.1');
    const out = await ok('assign-endpoint-ids', '--snapshot', '1.1');
    expect(out).toContain('new ids: 1');
    const inv = readJson('snapshots/1.1/inventory/invoicing-backend.json');
    expect(inv.endpoints.map((e: { id: string }) => e.id)).toEqual([
      'EP-0001',
      'EP-0002',
      'EP-0004',
      'EP-0003',
    ]);
  });
});

describe('Phase 0: history', () => {
  it('mines commits, recovers squash-merge branches from pull request data, links tickets by key', async () => {
    mkdirSync(join(caps, 'history'), { recursive: true });
    writeJsonFile('history/invoicing-backend.pull-requests.json', {
      repo: 'invoicing-backend',
      source: 'github',
      pull_requests: prs.backend.map((p) => ({
        number: p.number,
        title: 'Lock invoices after month end',
        body: '',
        branch: p.branch,
        base: 'main',
        merge_commit_sha: p.sha,
        merged_at: '2026-01-20T09:00:00Z',
        author: 'example-dev',
        ticket_keys: ['INV-7'],
      })),
    });
    await ok('git-history');
    const commits = readJson('history/invoicing-backend.commits.json');
    expect(
      commits.commits.map((c: { snapshot: string }) => c.snapshot),
    ).toEqual(['1.0', '1.0', '1.0', '1.1', '1.1']);
    const lock = commits.commits.find((c: { subject: string }) =>
      c.subject.startsWith('Lock invoices'),
    );
    expect(lock).toMatchObject({
      pr: 9,
      branch: 'feature/INV-7-lock-invoices',
      ticket_keys: ['INV-7'],
    });
    const merge = commits.commits.find((c: { subject: string }) =>
      c.subject.startsWith('Merge pull request #4'),
    );
    expect(merge).toMatchObject({
      pr: 4,
      branch: 'feature/INV-3-credit-notes',
      ticket_keys: ['INV-3'],
    });

    await ok('jira-import', '--input', 'inputs/jira');
    const issues = readJson('jira/issues.json').issues;
    expect(issues.map((i: { key: string }) => i.key)).toEqual([
      'INV-1',
      'INV-3',
      'INV-7',
      'INV-9',
    ]);
    const inv3 = issues.find((i: { key: string }) => i.key === 'INV-3');
    expect(inv3.acceptance_criteria).toContain(
      'Only paid invoices can be credited.',
    );
    expect(inv3.client).toBe('Client B');
    expect(inv3.comments[0]).toMatchObject({ author: 'Ana Diaz' });
    expect(inv3.comments[0].body).toContain('"total"');
    expect(inv3.links).toEqual([{ type: 'Blocks', key: 'INV-7' }]);

    await ok('link-tickets');
    const links = readJson('jira/links.json').links.map(
      (l: { ticket: string; repo: string }) => `${l.ticket} ${l.repo}`,
    );
    expect(links).toEqual([
      'INV-1 invoicing-backend',
      'INV-3 invoicing-backend',
      'INV-3 invoicing-frontend',
      'INV-7 invoicing-backend',
    ]);
  });
});

describe('Phase 1: baseline', () => {
  it('applies the approved taxonomy; unassigned endpoints become open items', async () => {
    expect(await ok('status')).toContain(
      'prompts/phase1-taxonomy.md for snapshot 1.0',
    );
    expect(await ok('preflight', '--phase', 'taxonomy')).toContain(
      'preflight: ready',
    );
    placeRecorded('capabilities.yaml');
    await ok('apply-taxonomy', '--snapshot', '1.0');
    expect(await ok('status')).toContain(
      'next (person): Choose a pilot capability',
    );
    const rows = readJson('snapshots/1.0/ledger.json').rows;
    expect(
      rows.find((r: { endpoint_id: string }) => r.endpoint_id === 'EP-0003'),
    ).toMatchObject({ status: 'needs_human' });
    expect(
      rows.find((r: { endpoint_id: string }) => r.endpoint_id === 'EP-0002')
        .capability,
    ).toBe('invoicing.credit-notes');
  });

  it('runs nothing while paused, then picks the pilot capability first', async () => {
    let decision = JSON.parse(await ok('next-batch', '--no-remote'));
    expect(decision).toMatchObject({ action: 'exit' });
    expect(decision.reason).toContain('paused');
    writeJsonFile('snapshots/1.0/run-config.json', {
      paused: false,
      batch_size: 10,
      pilot_capability: 'invoicing.credit-notes',
    });
    decision = JSON.parse(await ok('next-batch', '--no-remote'));
    expect(decision).toEqual({
      action: 'run',
      snapshot: '1.0',
      ids: ['EP-0002'],
      branch: 'batch/1.0/EP-0002-EP-0002',
      pilot: 'invoicing.credit-notes',
    });
  });

  it('accepts evidence copied from source and verdicts quoting it', async () => {
    for (const kind of ['evidence', 'scenarios', 'verify'])
      placeRecorded(`data/${kind}`);
    expect(await ok('check-evidence', '--snapshot', '1.0')).toContain(
      'ok (4 files)',
    );
    await ok('check-verdicts', '--snapshot', '1.0');
    const second = readJson('snapshots/1.0/data/scenarios/EP-0002.json');
    writeJsonFile('snapshots/1.0/data/scenarios/EP-0002.second.json', second);
    expect(
      await ok('compare-second', '--snapshot', '1.0', '--ids', 'EP-0002'),
    ).toContain('EP-0002: same');
    second.scenarios[2].steps[2].text =
      'the request is rejected with "Amount too large"';
    writeJsonFile('snapshots/1.0/data/scenarios/EP-0002.second.json', second);
    expect(
      await ok('compare-second', '--snapshot', '1.0', '--ids', 'EP-0002'),
    ).toContain('only in the second: [Amount too large]');
    rmSync(join(caps, 'snapshots/1.0/data/scenarios/EP-0002.second.json'));
    const recorded = await ok(
      'update-ledger',
      '--snapshot',
      '1.0',
      '--ids',
      'EP-0002,EP-0001',
      '--pr',
      'https://example.com/pr/1',
    );
    expect(recorded).toContain(
      'pilot invoicing.credit-notes finished; paused the snapshot',
    );
    expect(readJson('snapshots/1.0/run-config.json')).toEqual({
      paused: true,
      batch_size: 10,
      pilot_capability: null,
    });
    await ok('register-ids', '--snapshot', '1.0');
    const ids = readJson('ids/scenarios.json').scenarios;
    expect(ids).toHaveLength(5);
    expect(
      ids.every((s: { id: string }) =>
        /^invoicing\.(invoices|credit-notes)\.[0-9a-f]{4}$/.test(s.id),
      ),
    ).toBe(true);
  });

  it('renders readable, stable capability files with permalinks', async () => {
    await ok('render', '--snapshot', '1.0');
    const md = readFileSync(
      join(caps, 'snapshots/1.0/capabilities/invoicing/credit-notes.md'),
      'utf8',
    );
    const commit = readJson('snapshots/1.0/manifest.json').repos[
      'invoicing-backend'
    ].commit;
    expect(md).toContain('# Credit notes');
    expect(md).toContain(
      '| EP-0002 | `POST api/invoices/{id}/credit-notes` | ui | `/invoices/:id/credit` | verified |',
    );
    expect(md).toContain(
      '  Then the request is rejected with "Credit note exceeds invoice total"',
    );
    expect(md).toContain(
      `https://github.com/example-org/invoicing-backend/blob/${commit}/src/invoices/invoice.service.ts#L16-L18`,
    );
    expect(md).toContain(
      'unknown: Does the role check run before the status check?',
    );
    const index = readFileSync(join(caps, 'snapshots/1.0/index.md'), 'utf8');
    expect(index).toContain(
      '3 entry points: 2 verified, 1 need a person, 0 not processed yet.',
    );
    await ok('check-render', '--snapshot', '1.0');
    await ok('check-ledger', '--snapshot', '1.0');
    await ok('check-coverage', '--snapshot', '1.0');
    await ok('validate');
    const sample = await ok(
      'sample',
      '--snapshot',
      '1.0',
      '--ids',
      'EP-0001,EP-0002',
      '--seed',
      'batch/1.0/EP-0001-EP-0002',
    );
    expect(sample.split('\n')).toHaveLength(3);
    const report = await ok(
      'batch-report',
      '--snapshot',
      '1.0',
      '--ids',
      'EP-0001,EP-0002',
      '--seed',
      'batch/1.0/EP-0001-EP-0002',
    );
    expect(report).toContain('| 2 | 2 | 0 | 0 | 5 | 0 | 1 |');
    expect(report).toContain('- decipher: recorded-fixture');
    expect(report).toContain('**paused** for review');
    expect(
      await ok(
        'sample',
        '--snapshot',
        '1.0',
        '--ids',
        'EP-0001,EP-0002',
        '--seed',
        'batch/1.0/EP-0001-EP-0002',
      ),
    ).toBe(sample);
    expect(JSON.parse(await ok('next-batch', '--no-remote'))).toMatchObject({
      action: 'exit',
      reason: 'nothing is queued in any snapshot',
    });
    expect(await ok('status')).toContain('Phase 1 complete for 1.0');
    expect(await ok('ci')).toContain('ci: all gates passed');
  });
});

describe('the gates fail when they should', () => {
  const evPath = 'snapshots/1.0/data/evidence/EP-0002.backend.json';
  const verifyPath = 'snapshots/1.0/data/verify/EP-0002.json';

  it('rejects a retyped snippet', async () => {
    const original = readJson(evPath);
    const tampered = structuredClone(original);
    tampered.evidence[2].snippet = tampered.evidence[2].snippet.replace(
      'invoice.total',
      'invoice.subtotal',
    );
    writeJsonFile(evPath, tampered);
    const r = await run('check-evidence', '--snapshot', '1.0');
    writeJsonFile(evPath, original);
    expect(r.code).toBe(1);
    expect(r.err).toContain(
      'EP-0002.backend E3: snippet differs from src/invoices/invoice.service.ts L16-L18 at line 16',
    );
  });

  it('rejects a quote that is not in the cited snippet, and will not mark it verified', async () => {
    const original = readJson(verifyPath);
    const tampered = structuredClone(original);
    tampered.scenario_verdicts[0].steps[3].quote = 'credit note is saved';
    writeJsonFile(verifyPath, tampered);
    const verdicts = await run(
      'check-verdicts',
      '--snapshot',
      '1.0',
      '--ids',
      'EP-0002',
    );
    const ledger = await run(
      'update-ledger',
      '--snapshot',
      '1.0',
      '--ids',
      'EP-0002',
    );
    writeJsonFile(verifyPath, original);
    expect(verdicts.code).toBe(1);
    expect(verdicts.err).toContain(
      'EP-0002 s1 step 3: quote is not an exact substring of a cited snippet',
    );
    expect(ledger.code).toBe(1);
    expect(ledger.err).toContain('the files do not prove it verified');
  });

  it('rejects a rendered file edited by hand', async () => {
    const path = join(caps, 'snapshots/1.0/capabilities/invoicing/invoices.md');
    const original = readFileSync(path, 'utf8');
    writeFileSync(path, original.replace('# Invoices', '# Invoices (edited)'));
    const r = await run('check-render', '--snapshot', '1.0');
    writeFileSync(path, original);
    expect(r.code).toBe(1);
    expect(r.err).toContain(
      'capabilities/invoicing/invoices.md: differs from a fresh render',
    );
  });

  it('rejects a pull request that rewrites ids or edits rendered files alone', async () => {
    git(caps, ['add', '-A']);
    git(caps, ['commit', '-q', '-m', 'baseline']);
    const base = git(caps, ['rev-parse', 'HEAD']);
    const ids = readJson('ids/endpoints.json');
    ids.endpoints[0].route = 'api/invoice/{id}';
    writeJsonFile('ids/endpoints.json', ids);
    const index = join(caps, 'snapshots/1.0/index.md');
    writeFileSync(index, readFileSync(index, 'utf8') + '\nhand edit\n');
    git(caps, ['commit', '-qam', 'bad change']);
    const r = await run('check-pr', '--base', base);
    expect(r.code).toBe(1);
    expect(r.err).toContain('ids/endpoints.json: row 0 was changed or removed');
  });
});
