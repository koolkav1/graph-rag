// Line-level facts about what changed between two commits, from git only.

import { git } from './git.js';

/** One hunk of `git diff -U0`: old lines [oldStart, oldStart+oldCount-1] became new lines [newStart, ...]. */
export interface Hunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
}

/** Hunks per file path (the new path; files are compared by path, renames are not followed). */
export function parseHunks(diff: string): Map<string, Hunk[]> {
  const out = new Map<string, Hunk[]>();
  let current: Hunk[] | null = null;
  let oldPath: string | null = null;
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) {
      current = null;
      oldPath = null;
      continue;
    }
    if (line.startsWith('--- ')) {
      oldPath = line.slice(4).replace(/^a\//, '');
      continue;
    }
    if (line.startsWith('+++ ')) {
      const newPath = line.slice(4).replace(/^b\//, '');
      // A deleted file has +++ /dev/null: key it by its old path.
      const path = newPath === '/dev/null' ? (oldPath ?? newPath) : newPath;
      current = out.get(path) ?? [];
      out.set(path, current);
      continue;
    }
    const m = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (m && current) {
      current.push({
        oldStart: Number(m[1]),
        oldCount: m[2] === undefined ? 1 : Number(m[2]),
        newStart: Number(m[3]),
        newCount: m[4] === undefined ? 1 : Number(m[4]),
      });
    }
  }
  return out;
}

/** Every hunk between two commits of one repo, by file. Empty when the commits are equal. */
export function repoHunks(
  dir: string,
  from: string,
  to: string,
): Map<string, Hunk[]> {
  if (from === to) return new Map();
  return parseHunks(
    git(dir, [
      'diff',
      '-U0',
      '--no-color',
      '--no-renames',
      '--no-ext-diff',
      from,
      to,
    ]),
  );
}

const touchesRange = (
  start: number,
  count: number,
  [s, e]: [number, number],
) =>
  count > 0
    ? start <= e && start + count - 1 >= s
    : // A pure insertion or deletion sits between line `start` and `start + 1`.
      start >= s && start < e;

/** True when a hunk changes old lines [s, e] of a file. */
export function overlapsOld(hunks: Hunk[], range: [number, number]): boolean {
  return hunks.some((h) => touchesRange(h.oldStart, h.oldCount, range));
}

/** True when a hunk changes new lines [s, e] of a file. */
export function overlapsNew(hunks: Hunk[], range: [number, number]): boolean {
  return hunks.some((h) => touchesRange(h.newStart, h.newCount, range));
}

/**
 * Where old lines [s, e] are in the new file, or null when a hunk changed
 * them. Lines only move by the net size of the hunks above them.
 */
export function mapRange(
  hunks: Hunk[],
  range: [number, number],
): [number, number] | null {
  if (overlapsOld(hunks, range)) return null;
  const [s, e] = range;
  let shift = 0;
  for (const h of hunks) {
    const before =
      h.oldCount > 0 ? h.oldStart + h.oldCount - 1 < s : h.oldStart < s;
    if (before) shift += h.newCount - h.oldCount;
  }
  return [s + shift, e + shift];
}

/**
 * Where old lines [s, e] went in the new file, even when hunks changed them:
 * the range grows or shrinks by the hunks inside it. Never empty.
 */
export function mapRangeLoose(
  hunks: Hunk[],
  [s, e]: [number, number],
): [number, number] {
  let before = 0;
  let inside = 0;
  for (const h of hunks) {
    const isBefore =
      h.oldCount > 0 ? h.oldStart + h.oldCount - 1 < s : h.oldStart < s;
    if (isBefore) before += h.newCount - h.oldCount;
    else if (overlapsOld([h], [s, e])) inside += h.newCount - h.oldCount;
  }
  const start = Math.max(1, s + before);
  return [start, Math.max(start, e + before + inside)];
}

/** Commits in from..to that changed lines [s, e] of a file as it is at `to`. */
export function commitsTouchingLines(
  dir: string,
  from: string,
  to: string,
  file: string,
  [s, e]: [number, number],
): string[] {
  if (from === to) return [];
  try {
    return git(dir, [
      'log',
      '-s',
      '--format=%H',
      `-L${s},${e}:${file}`,
      `${from}..${to}`,
    ])
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => /^[0-9a-f]{40}$/.test(l));
  } catch {
    // The range is not valid at `to` (file shorter or missing): fall back to the file.
    return commitsTouchingFile(dir, from, to, file);
  }
}

/** Commits in from..to that changed how often a string occurs in a file (git's pickaxe). */
export function commitsChangingString(
  dir: string,
  from: string,
  to: string,
  file: string,
  needle: string,
): string[] {
  if (from === to) return [];
  return git(dir, [
    'log',
    '--format=%H',
    `-S${needle}`,
    `${from}..${to}`,
    '--',
    file,
  ])
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
}

/** Commits in from..to that changed a file at all. */
export function commitsTouchingFile(
  dir: string,
  from: string,
  to: string,
  file: string,
): string[] {
  if (from === to) return [];
  return git(dir, ['log', '--format=%H', `${from}..${to}`, '--', file])
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
}

/**
 * For every commit in from..to, the first-parent commit that brought it onto
 * the line from `from` to `to`: itself for a direct commit, or the merge that
 * merged its branch. Ticket keys of a merge (its branch name) apply to the
 * commits it brought in.
 */
export function introducers(
  dir: string,
  from: string,
  to: string,
): Map<string, string> {
  const map = new Map<string, string>();
  if (from === to) return map;
  const firstParent = git(dir, [
    'rev-list',
    '--first-parent',
    '--parents',
    `${from}..${to}`,
  ])
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split(' '));
  for (const [sha, ...parents] of firstParent) {
    // Members of a merge are reachable from it but not from its first parent,
    // so no commit belongs to two first-parent merges.
    if (parents.length > 1) {
      for (const member of git(dir, ['rev-list', `${parents[0]}..${sha}`])
        .split('\n')
        .filter(Boolean))
        map.set(member, sha);
    }
    map.set(sha, sha);
  }
  return map;
}
