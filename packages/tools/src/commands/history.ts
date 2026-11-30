import { URL } from 'node:url';
import {
  checkoutPath,
  findTicketKeys,
  loadConfig,
  repoById,
  repoPath,
  snapshotRefs,
  ticketKeyRegex,
} from '../lib/config.js';
import { type Command, type Ctx, list, str } from '../lib/command.js';
import { git, resolveRef } from '../lib/git.js';
import { exists, UserError, writeJson } from '../lib/io.js';
import { loadOptional } from '../lib/snapshot.js';
import type { Commit, Config, Issue, PullRequest } from '../lib/types.js';

// ---------------------------------------------------------------------------
// git-history
// ---------------------------------------------------------------------------

const RS = '\x1e';
const US = '\x1f';

export interface RawCommit {
  sha: string;
  date: string;
  author: string;
  parents: number;
  subject: string;
  body: string;
  files: string[];
}

export function parseLog(out: string): RawCommit[] {
  return out
    .split(RS)
    .filter((chunk) => chunk.trim())
    .map((chunk) => {
      const [head, files = ''] = chunk.split(`${US}FILES${US}`);
      const [sha, date, author, parents, subject, ...bodyParts] =
        head.split(US);
      const body = bodyParts.join(US);
      return {
        sha: sha.trim(),
        date,
        author,
        parents: parents.trim() ? parents.trim().split(' ').length : 0,
        subject,
        body: body.trim(),
        files: files
          .split('\n')
          .map((f) => f.trim())
          .filter(Boolean),
      };
    });
}

/** Pull request number and source branch from merge messages of GitHub, GitLab, Azure DevOps and Bitbucket. */
export function parseMergeMessage(
  subject: string,
  body: string,
): { pr: number | null; branch: string | null } {
  let m = subject.match(/^Merge pull request #(\d+) from [^/\s]+\/(\S+)/);
  if (m) return { pr: Number(m[1]), branch: m[2] };
  m = subject.match(/^Merged PR (\d+):/); // Azure DevOps
  if (m) return { pr: Number(m[1]), branch: null };
  m = subject.match(/^Merged in (\S+) \(pull request #(\d+)\)/); // Bitbucket
  if (m) return { pr: Number(m[2]), branch: m[1] };
  m = subject.match(/^Merge branch '([^']+)'/); // GitLab and plain git
  if (m) {
    const mr = body.match(/See merge request \S+!(\d+)/);
    return { pr: mr ? Number(mr[1]) : null, branch: m[1] };
  }
  m = subject.match(/\(#(\d+)\)\s*$/); // GitHub squash merge
  if (m) return { pr: Number(m[1]), branch: null };
  return { pr: null, branch: null };
}

const FORMAT = `--format=${RS}%H${US}%cI${US}%an${US}%P${US}%s${US}%b${US}FILES${US}`;

/**
 * Commits of one repo, each labelled with the first snapshot that contains it.
 * The baseline includes all history up to its commit, or since --since.
 */
export function mineHistory(
  dir: string,
  config: Config,
  repoId: string,
  opts: { since?: string; pulls?: PullRequest[] },
): Commit[] {
  const re = ticketKeyRegex(config);
  const pullsByMerge = new Map(
    (opts.pulls ?? [])
      .filter((p) => p.merge_commit_sha)
      .map((p) => [p.merge_commit_sha!, p]),
  );
  const pullsByNumber = new Map((opts.pulls ?? []).map((p) => [p.number, p]));
  const commits: Commit[] = [];
  let previous: string | null = null;
  for (const snap of config.snapshots) {
    const ref = snapshotRefs(config, snap.label)[repoId];
    const commit = resolveRef(dir, ref);
    if (commit === previous) continue;
    const range = previous ? [`${previous}..${commit}`] : [commit];
    const args = ['log', '--no-color', '--name-only', FORMAT, ...range];
    if (!previous && opts.since) args.push(`--since=${opts.since}`);
    for (const raw of parseLog(git(dir, args))) {
      const merge = parseMergeMessage(raw.subject, raw.body);
      const pull =
        pullsByMerge.get(raw.sha) ??
        (merge.pr != null ? pullsByNumber.get(merge.pr) : undefined);
      const branch = pull?.branch ?? merge.branch;
      commits.push({
        ...raw,
        snapshot: snap.label,
        pr: pull?.number ?? merge.pr,
        branch,
        ticket_keys: findTicketKeys(
          re,
          raw.subject,
          raw.body,
          branch,
          pull?.title,
        ),
      });
    }
    previous = commit;
  }
  return commits.sort(
    (a, b) => a.date.localeCompare(b.date) || a.sha.localeCompare(b.sha),
  );
}

function selectedRepos(ctx: Ctx, config: Config) {
  const ids = list(ctx, 'repo');
  return ids.length ? ids.map((id) => repoById(config, id)) : config.repos;
}

export const gitHistoryCommand: Command = {
  name: 'git-history',
  summary:
    'Mine commits up to the last snapshot into history/<repo>.commits.json, with ticket keys',
  usage: '[--repo <id>] [--since <date>]',
  options: {
    repo: { type: 'string', multiple: true },
    since: { type: 'string' },
  },
  run(ctx) {
    const config = loadConfig(ctx.paths);
    for (const repo of selectedRepos(ctx, config)) {
      const dir = checkoutPath(ctx.paths, repo);
      if (!exists(dir)) throw new UserError(`${repo.id}: no clone at ${dir}`);
      const pulls = loadOptional<{ pull_requests: PullRequest[] }>(
        ctx.paths.pullRequests(repo.id),
        'pull-requests',
      );
      const commits = mineHistory(dir, config, repo.id, {
        since: str(ctx, 'since'),
        pulls: pulls?.pull_requests,
      });
      const withKey = commits.filter((c) => c.ticket_keys.length).length;
      writeJson(ctx.paths.commits(repo.id), {
        repo: repo.id,
        commits,
        stats: { commits: commits.length, with_ticket_key: withKey },
      });
      const share = commits.length
        ? ((withKey / commits.length) * 100).toFixed(1)
        : '0.0';
      ctx.out(
        `${repo.id}: ${commits.length} commits, ${share}% carry a ticket key${pulls ? '' : ' (no pull request data)'}`,
      );
    }
    return 0;
  },
};

// ---------------------------------------------------------------------------
// pull-requests (GitHub)
// ---------------------------------------------------------------------------

type Fetch = typeof fetch;

export async function fetchGitHubPulls(
  apiBase: string,
  repoFullName: string,
  token: string | undefined,
  doFetch: Fetch = fetch,
): Promise<Omit<PullRequest, 'ticket_keys'>[]> {
  const out: Omit<PullRequest, 'ticket_keys'>[] = [];
  for (let page = 1; ; page++) {
    const url = new URL(
      `${apiBase.replace(/\/$/, '')}/repos/${repoFullName}/pulls`,
    );
    url.search = new URLSearchParams({
      state: 'closed',
      per_page: '100',
      page: String(page),
      sort: 'created',
      direction: 'asc',
    }).toString();
    const res = await doFetch(url, {
      headers: {
        accept: 'application/vnd.github+json',
        'user-agent': 'graph-rag-kit',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
    });
    if (!res.ok)
      throw new UserError(
        `GitHub API ${res.status} for ${repoFullName}: ${(await res.text()).slice(0, 200)}`,
      );
    const batch = (await res.json()) as {
      number: number;
      title: string;
      body: string | null;
      head: { ref: string };
      base: { ref: string };
      merge_commit_sha: string | null;
      merged_at: string | null;
      user: { login: string } | null;
    }[];
    for (const p of batch) {
      if (!p.merged_at) continue;
      out.push({
        number: p.number,
        title: p.title,
        body: p.body ?? '',
        branch: p.head.ref,
        base: p.base.ref,
        merge_commit_sha: p.merge_commit_sha,
        merged_at: p.merged_at,
        author: p.user?.login ?? '',
      });
    }
    if (batch.length < 100) return out;
  }
}

export const pullRequestsCommand: Command = {
  name: 'pull-requests',
  summary:
    'Fetch merged pull requests from GitHub (branch names survive squash merges there)',
  usage:
    '[--repo <id>]   env: GITHUB_TOKEN or APP_REPOS_TOKEN, optional GITHUB_API_URL',
  options: { repo: { type: 'string', multiple: true } },
  async run(ctx) {
    const config = loadConfig(ctx.paths);
    const re = ticketKeyRegex(config);
    const token = ctx.env.GITHUB_TOKEN || ctx.env.APP_REPOS_TOKEN;
    const api = ctx.env.GITHUB_API_URL || 'https://api.github.com';
    let skipped = 0;
    for (const repo of selectedRepos(ctx, config)) {
      const host = repo.url.match(/^(?:https?:\/\/|git@)([^/:]+)/)?.[1] ?? '';
      if (host !== 'github.com' && !ctx.env.GITHUB_API_URL) {
        ctx.out(
          `${repo.id}: not on github.com; skipped (git-history falls back to merge messages)`,
        );
        skipped++;
        continue;
      }
      const pulls = (
        await fetchGitHubPulls(api, repoPath(repo.url), token)
      ).map((p) => ({
        ...p,
        ticket_keys: findTicketKeys(re, p.title, p.branch),
      }));
      writeJson(ctx.paths.pullRequests(repo.id), {
        repo: repo.id,
        source: 'github',
        pull_requests: pulls,
      });
      ctx.out(`${repo.id}: ${pulls.length} merged pull requests`);
    }
    if (skipped)
      ctx.out('run git-history next; it reads these files when present');
    return 0;
  },
};

// ---------------------------------------------------------------------------
// link-tickets
// ---------------------------------------------------------------------------

export function linkTickets(
  config: Config,
  history: { repo: string; commits: Commit[]; pulls: PullRequest[] }[],
  issues: Issue[] | null,
) {
  const known = issues ? new Set(issues.map((i) => i.key)) : null;
  const links = new Map<
    string,
    {
      ticket: string;
      repo: string;
      commits: Set<string>;
      prs: Set<number>;
      branches: Set<string>;
      snapshots: Set<string>;
    }
  >();
  const get = (ticket: string, repo: string) => {
    const key = `${ticket}\0${repo}`;
    if (!links.has(key))
      links.set(key, {
        ticket,
        repo,
        commits: new Set(),
        prs: new Set(),
        branches: new Set(),
        snapshots: new Set(),
      });
    return links.get(key)!;
  };
  const stats: Record<
    string,
    { commits: number; with_ticket_key: number; share: number }
  > = {};
  for (const { repo, commits, pulls } of history) {
    for (const c of commits) {
      for (const k of c.ticket_keys) {
        const l = get(k, repo);
        l.commits.add(c.sha);
        l.snapshots.add(c.snapshot);
        if (c.pr != null) l.prs.add(c.pr);
        if (c.branch) l.branches.add(c.branch);
      }
    }
    for (const p of pulls) {
      for (const k of p.ticket_keys) {
        const l = get(k, repo);
        l.prs.add(p.number);
        l.branches.add(p.branch);
      }
    }
    const withKey = commits.filter((c) => c.ticket_keys.length).length;
    stats[repo] = {
      commits: commits.length,
      with_ticket_key: withKey,
      share: commits.length
        ? Math.round((withKey / commits.length) * 1000) / 1000
        : 0,
    };
  }
  const order = new Map(config.snapshots.map((s, i) => [s.label, i]));
  return {
    links: [...links.values()]
      .sort(
        (a, b) =>
          a.ticket.localeCompare(b.ticket, 'en', { numeric: true }) ||
          a.repo.localeCompare(b.repo),
      )
      .map((l) => ({
        ticket: l.ticket,
        repo: l.repo,
        commits: [...l.commits].sort(),
        prs: [...l.prs].sort((a, b) => a - b),
        branches: [...l.branches].sort(),
        snapshots: [...l.snapshots].sort(
          (a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0),
        ),
        known: known ? known.has(l.ticket) : false,
      })),
    stats,
  };
}

export const linkTicketsCommand: Command = {
  name: 'link-tickets',
  summary:
    'Link tickets to commits and pull requests by literal key only; writes jira/links.json',
  usage: '',
  run(ctx) {
    const config = loadConfig(ctx.paths);
    const history = config.repos.flatMap((repo) => {
      const commits = loadOptional<{ commits: Commit[] }>(
        ctx.paths.commits(repo.id),
        'commits',
      );
      if (!commits) return [];
      const pulls = loadOptional<{ pull_requests: PullRequest[] }>(
        ctx.paths.pullRequests(repo.id),
        'pull-requests',
      );
      return [
        {
          repo: repo.id,
          commits: commits.commits,
          pulls: pulls?.pull_requests ?? [],
        },
      ];
    });
    if (!history.length)
      throw new UserError(
        'no history/<repo>.commits.json files; run git-history first',
      );
    const issues = loadOptional<{ issues: Issue[] }>(
      ctx.paths.issues,
      'issues',
    );
    const result = linkTickets(config, history, issues?.issues ?? null);
    writeJson(ctx.paths.ticketLinks, result);
    const tickets = new Set(result.links.map((l) => l.ticket));
    const unknown = result.links.filter((l) => !l.known).length;
    ctx.out(
      `link-tickets: ${tickets.size} tickets linked to code${issues ? `; ${unknown} links name keys not in jira/issues.json` : ' (no jira/issues.json yet)'}`,
    );
    for (const [repo, s] of Object.entries(result.stats)) {
      ctx.out(
        `  ${repo}: ${(s.share * 100).toFixed(1)}% of ${s.commits} commits carry a key`,
      );
    }
    return 0;
  },
};
