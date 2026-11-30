import { basename, isAbsolute, join, resolve } from 'node:path';
import { exists, readYaml, UserError } from './io.js';
import { Paths } from './paths.js';
import { validate } from './schemas.js';
import type { Config, RepoConfig } from './types.js';

export function loadConfig(paths: Paths): Config {
  if (!exists(paths.config)) {
    throw new UserError(`${paths.config} not found; run config-from-env first`);
  }
  const config = readYaml<Config>(paths.config);
  const problems = validate('config', config);
  if (problems.length) {
    throw new UserError(
      `capabilities.config.yaml is invalid:\n  ${problems.join('\n  ')}`,
    );
  }
  const ids = new Set(config.repos.map((r) => r.id));
  if (ids.size !== config.repos.length)
    throw new UserError('capabilities.config.yaml: repo ids must be unique');
  const labels = config.snapshots.map((s) => s.label);
  if (new Set(labels).size !== labels.length) {
    throw new UserError(
      'capabilities.config.yaml: snapshot labels must be unique',
    );
  }
  if (!labels.includes(config.baseline)) {
    throw new UserError(
      `capabilities.config.yaml: baseline "${config.baseline}" is not a snapshot label`,
    );
  }
  for (const s of config.snapshots) {
    for (const id of Object.keys(s.refs)) {
      if (!ids.has(id))
        throw new UserError(`snapshot ${s.label} names unknown repo "${id}"`);
    }
  }
  const first = config.snapshots[0];
  for (const repo of config.repos) {
    if (!first.refs[repo.id]) {
      throw new UserError(
        `the first snapshot (${first.label}) must give a ref for every repo; "${repo.id}" has none`,
      );
    }
  }
  return config;
}

export function repoById(config: Config, id: string): RepoConfig {
  const repo = config.repos.find((r) => r.id === id);
  if (!repo)
    throw new UserError(
      `unknown repo "${id}"; known: ${config.repos.map((r) => r.id).join(', ')}`,
    );
  return repo;
}

/** "owner/name" (or "group/sub/name") from a clone URL. */
export function repoPath(url: string): string {
  const cleaned = url.replace(/\.git$/, '').replace(/\/+$/, '');
  const ssh = cleaned.match(/^[^@]+@[^:]+:(.+)$/);
  if (ssh) return ssh[1];
  try {
    return new URL(cleaned).pathname.replace(/^\/+/, '');
  } catch {
    return cleaned;
  }
}

/** Absolute path of a repo's local clone. Default: ../<repo name> beside the capabilities repo. */
export function checkoutPath(paths: Paths, repo: RepoConfig): string {
  const rel = repo.checkout ?? join('..', basename(repoPath(repo.url)));
  return isAbsolute(rel) ? rel : resolve(paths.root, rel);
}

/** The ref each repo uses in a snapshot; a repo left out keeps its previous ref. */
export function snapshotRefs(
  config: Config,
  label: string,
): Record<string, string> {
  const index = config.snapshots.findIndex((s) => s.label === label);
  if (index < 0) throw new UserError(`unknown snapshot "${label}"`);
  const refs: Record<string, string> = {};
  for (const s of config.snapshots.slice(0, index + 1))
    Object.assign(refs, s.refs);
  return refs;
}

export function previousSnapshot(config: Config, label: string): string | null {
  const index = config.snapshots.findIndex((s) => s.label === label);
  return index > 0 ? config.snapshots[index - 1].label : null;
}

export function permalink(
  repo: RepoConfig,
  commit: string,
  path: string,
  start: number,
  end: number,
): string {
  return repo.permalink
    .replaceAll('{repo}', repoPath(repo.url))
    .replaceAll('{commit}', commit)
    .replaceAll('{path}', path.split('/').map(encodeURIComponent).join('/'))
    .replaceAll('{start}', String(start))
    .replaceAll('{end}', String(end));
}

export function ticketKeyRegex(config: Config): RegExp {
  try {
    return new RegExp(`\\b(?:${config.ticketKeyPattern})\\b`, 'g');
  } catch (err) {
    throw new UserError(
      `ticketKeyPattern is not a valid regex: ${(err as Error).message}`,
    );
  }
}

export function findTicketKeys(
  re: RegExp,
  ...texts: (string | null | undefined)[]
): string[] {
  const keys = new Set<string>();
  for (const text of texts) {
    if (!text) continue;
    for (const m of text.matchAll(re)) keys.add(m[0]);
  }
  return [...keys].sort();
}
