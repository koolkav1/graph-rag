import { execFileSync } from 'node:child_process';
import { UserError } from './io.js';

export function git(
  cwd: string,
  args: string[],
  opts: { maxBuffer?: number } = {},
): string {
  try {
    return execFileSync('git', args, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: opts.maxBuffer ?? 512 * 1024 * 1024,
    }).toString();
  } catch (err) {
    const stderr = (err as { stderr?: Buffer }).stderr?.toString().trim();
    throw new UserError(
      `git ${args.join(' ')} (in ${cwd}) failed: ${stderr || (err as Error).message}`,
    );
  }
}

export function revParse(cwd: string, ref: string): string {
  return git(cwd, ['rev-parse', '--verify', `${ref}^{commit}`]).trim();
}

/** File content at a commit, or null when the path does not exist there. */
export function showFile(
  cwd: string,
  commit: string,
  path: string,
): string | null {
  try {
    return execFileSync('git', ['show', `${commit}:${path}`], {
      cwd,
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 64 * 1024 * 1024,
    }).toString();
  } catch {
    return null;
  }
}

/** Resolve a snapshot ref: tries the name as given, then origin/<name>. */
export function resolveRef(cwd: string, ref: string): string {
  for (const candidate of [ref, `origin/${ref}`]) {
    try {
      return revParse(cwd, candidate);
    } catch {
      // try the next form
    }
  }
  throw new UserError(
    `ref "${ref}" not found in ${cwd} (tried "${ref}" and "origin/${ref}"); run git fetch`,
  );
}

export function commitDate(cwd: string, commit: string): string {
  return git(cwd, ['show', '-s', '--format=%cI', commit]).trim();
}
