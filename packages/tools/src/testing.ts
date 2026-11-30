// The invented invoicing example (D38) as test fixtures: real git repositories
// built from examples/invoicing, and the deterministic pipeline up to the end
// of Phase 2 with recorded outputs in place of model calls. Used by the
// kit-tools end-to-end test and continued by the graph package's.

import { execFileSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

export const EXAMPLE = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'examples',
  'invoicing',
);

export function exampleGit(
  cwd: string,
  args: string[],
  env: Record<string, string> = {},
) {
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

export const exampleRepoDir = (work: string, name: string) =>
  join(work, `invoicing-${name}`);

function readFileSafe(path: string) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

export type ExamplePrs = Record<
  string,
  { number: number; branch: string; sha: string }[]
>;

/** Build each example repo's history: one commit per history entry, the snapshot tree on its last commit. */
export function buildExampleRepos(work: string): ExamplePrs {
  const history = JSON.parse(
    readFileSync(join(EXAMPLE, 'history.json'), 'utf8'),
  ) as Record<
    string,
    Record<
      string,
      {
        message: string;
        pr_branch?: string;
        edits?: { file: string; find: string; replace: string }[];
      }[]
    >
  >;
  let clock = Date.parse('2026-01-01T09:00:00Z');
  const prs: ExamplePrs = {};
  for (const [name, snapshots] of Object.entries(history)) {
    const dir = exampleRepoDir(work, name);
    mkdirSync(dir, { recursive: true });
    exampleGit(dir, ['init', '-q', '-b', 'main']);
    for (const [snap, commits] of Object.entries(snapshots)) {
      commits.forEach((c, i) => {
        if (i === commits.length - 1) {
          for (const entry of readdirSync(dir))
            if (entry !== '.git' && entry !== 'NOTES.md')
              rmSync(join(dir, entry), { recursive: true });
          cpSync(join(EXAMPLE, 'repos', name, snap), dir, { recursive: true });
        } else if (c.edits) {
          for (const e of c.edits) {
            const path = join(dir, e.file);
            writeFileSync(
              path,
              readFileSync(path, 'utf8').replace(e.find, e.replace),
            );
          }
        } else {
          writeFileSync(
            join(dir, 'NOTES.md'),
            `${readFileSafe(join(dir, 'NOTES.md'))}${c.message}\n`,
          );
        }
        clock += 86_400_000;
        const date = new Date(clock).toISOString();
        exampleGit(dir, ['add', '-A']);
        exampleGit(dir, ['commit', '-q', '--allow-empty', '-m', c.message], {
          GIT_AUTHOR_DATE: date,
          GIT_COMMITTER_DATE: date,
        });
        if (c.pr_branch) {
          const number = Number(c.message.match(/\(#(\d+)\)/)?.[1]);
          (prs[name] ??= []).push({
            number,
            branch: c.pr_branch,
            sha: exampleGit(dir, ['rev-parse', 'HEAD']),
          });
        }
      });
      exampleGit(dir, ['branch', `release/${snap}`]);
    }
  }
  return prs;
}

/** The pull requests GitHub would return for the example's squash merges. */
export function examplePullRequests(prs: ExamplePrs) {
  return {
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
  };
}

/**
 * Every deterministic step from bootstrap to the end of the Phase 2 walk, in a
 * fresh capabilities repo at `caps`, with recorded outputs for the model
 * roles. `run` is kit-tools main bound to that repo; it must throw on failure.
 */
export async function examplePipeline(
  work: string,
  caps: string,
  run: (...args: string[]) => Promise<unknown>,
): Promise<void> {
  const prs = buildExampleRepos(work);
  mkdirSync(caps);
  exampleGit(caps, ['init', '-q', '-b', 'main']);
  exampleGit(work, ['init', '-q', '--bare', 'origin.git']);
  exampleGit(caps, ['remote', 'add', 'origin', join(work, 'origin.git')]);
  const writeJson = (path: string, data: unknown) => {
    mkdirSync(join(caps, path, '..'), { recursive: true });
    writeFileSync(join(caps, path), JSON.stringify(data, null, 2) + '\n');
  };
  const place = (snap: string, rel: string) =>
    cpSync(
      join(EXAMPLE, 'recorded', snap, rel),
      join(caps, 'snapshots', snap, rel),
      { recursive: true },
    );

  await run('config-from-env', '--env-file', join(EXAMPLE, 'example.env'));
  mkdirSync(join(caps, 'inputs', 'jira'), { recursive: true });
  cpSync(
    join(EXAMPLE, 'jira', 'export.csv'),
    join(caps, 'inputs', 'jira', 'export.csv'),
  );
  const configPath = join(caps, 'capabilities.config.yaml');
  const extractor = `node ${join(EXAMPLE, 'recorded-extractor.mjs')} --repo {repo} --snapshot {snapshot} --commit {commit} --out {out}`;
  writeFileSync(
    configPath,
    readFileSync(configPath, 'utf8').replaceAll(
      'extractor: null',
      `extractor: "${extractor}"`,
    ),
  );
  for (const snap of ['1.0', '1.1']) {
    await run('pin-sources', '--snapshot', snap, '--no-fetch');
    await run('run-extractors', '--snapshot', snap);
    await run('assign-endpoint-ids', '--snapshot', snap);
    await run('join', '--snapshot', snap);
  }
  await run('init-snapshot', '--snapshot', '1.0');
  writeJson(
    'history/invoicing-backend.pull-requests.json',
    examplePullRequests(prs),
  );
  await run('git-history');
  await run('jira-import', '--input', 'inputs/jira');
  await run('link-tickets');

  place('1.0', 'capabilities.yaml');
  await run('apply-taxonomy', '--snapshot', '1.0');
  writeJson('snapshots/1.0/run-config.json', {
    paused: false,
    batch_size: 10,
    pilot_capability: null,
  });
  for (const kind of ['evidence', 'scenarios', 'verify'])
    place('1.0', `data/${kind}`);
  await run('update-ledger', '--snapshot', '1.0', '--ids', 'EP-0001,EP-0002');
  await run('register-ids', '--snapshot', '1.0');
  await run('render', '--snapshot', '1.0');

  await run('diff', '--snapshot', '1.1');
  await run('extend-taxonomy', '--snapshot', '1.1');
  place('1.1', 'capabilities.yaml');
  place('1.1', 'diff/matches.json');
  await run('plan-deltas', '--snapshot', '1.1');
  for (const kind of [
    'evidence',
    'scenarios',
    'verify',
    'deltas',
    'delta-verify',
  ])
    place('1.1', `data/${kind}`);
  await run('mark-changes', '--snapshot', '1.1', '--ids', 'EP-0001,EP-0004');
  await run('update-ledger', '--snapshot', '1.1', '--ids', 'EP-0001,EP-0004');
  await run('register-ids', '--snapshot', '1.1');
  await run('render', '--snapshot', '1.1');
}
