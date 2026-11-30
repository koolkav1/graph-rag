// Line-level facts about what changed between two commits, from git only.

import { git, showFile } from './git.js';

/** One hunk of `git diff -U0`: old lines [oldStart, oldStart+oldCount-1] became new lines [newStart, ...]. */
export interface Hunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
}

const ESCAPES: Record<string, number> = {
  a: 7,
  b: 8,
  t: 9,
  n: 10,
  v: 11,
  f: 12,
  r: 13,
};

/**
 * A path as git prints it in a diff header: a trailing tab follows a path with
 * a space, and a path with unusual characters is C-quoted with octal-escaped
 * UTF-8 bytes ("b/caf\303\251.ts").
 */
export function decodeDiffPath(raw: string): string {
  const p = raw.replace(/\t$/, '');
  if (!(p.length > 1 && p.startsWith('"') && p.endsWith('"'))) return p;
  const body = p.slice(1, -1);
  const bytes: number[] = [];
  for (let i = 0; i < body.length; i++) {
    if (body[i] !== '\\') {
      bytes.push(...Buffer.from(body[i], 'utf8'));
      continue;
    }
    const next = body[++i];
    if (/[0-7]/.test(next)) {
      bytes.push(parseInt(body.slice(i, i + 3), 8));
      i += 2;
    } else bytes.push(ESCAPES[next] ?? next.charCodeAt(0));
  }
  return Buffer.from(bytes).toString('utf8');
}

/** Hunks per file path (the new path; files are compared by path, renames are not followed). */
export function parseHunks(diff: string): Map<string, Hunk[]> {
  const out = new Map<string, Hunk[]>();
  let current: Hunk[] | null = null;
  let oldPath: string | null = null;
  // ---/+++ are file headers only before a file's first hunk: inside a hunk a
  // line "+++ x" is an added line "++ x".
  let header = false;
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) {
      current = null;
      oldPath = null;
      header = true;
      continue;
    }
    if (header && line.startsWith('--- ')) {
      oldPath = decodeDiffPath(line.slice(4)).replace(/^a\//, '');
      continue;
    }
    if (header && line.startsWith('+++ ')) {
      const newPath = decodeDiffPath(line.slice(4)).replace(/^b\//, '');
      // A deleted file has +++ /dev/null: key it by its old path.
      const path = newPath === '/dev/null' ? (oldPath ?? newPath) : newPath;
      current = out.get(path) ?? [];
      out.set(path, current);
      continue;
    }
    const m = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (m && current) {
      header = false;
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
      '-c',
      'core.quotePath=false',
      'diff',
      '-U0',
      '--no-color',
      '--no-renames',
      '--no-ext-diff',
      '--src-prefix=a/',
      '--dst-prefix=b/',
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
 * Where old lines [s, e] went in the new file, even when hunks changed them.
 * The range covers every hunk that touched them, so `git log -L` on it finds
 * those commits: a replaced block by its new lines, a deleted block by the
 * two lines it sat between. Never empty.
 */
export function mapRangeLoose(
  hunks: Hunk[],
  [s, e]: [number, number],
): [number, number] {
  let before = 0;
  let inside = 0;
  let lo = Infinity;
  let hi = -Infinity;
  for (const h of hunks) {
    const isBefore =
      h.oldCount > 0 ? h.oldStart + h.oldCount - 1 < s : h.oldStart < s;
    if (isBefore) before += h.newCount - h.oldCount;
    else if (overlapsOld([h], [s, e])) {
      inside += h.newCount - h.oldCount;
      lo = Math.min(lo, h.newStart);
      hi = Math.max(
        hi,
        h.newCount > 0 ? h.newStart + h.newCount - 1 : h.newStart + 1,
      );
    }
  }
  const start = Math.max(1, Math.min(s + before, lo));
  return [start, Math.max(start, e + before + inside, hi)];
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
  const content = showFile(dir, to, file);
  // A file gone at `to`: the commits that touched it are the ones that removed it.
  if (content == null) return commitsTouchingFile(dir, from, to, file);
  const length =
    content === '' ? 0 : content.replace(/\n$/, '').split('\n').length;
  if (!length) return [];
  // Clamp to the file, so git never fails on a range past its end; any other
  // failure is a real error.
  const a = Math.min(Math.max(1, s), length);
  const b = Math.min(Math.max(a, e), length);
  return git(dir, [
    'log',
    '-s',
    '--format=%H',
    `-L${a},${b}:${file}`,
    `${from}..${to}`,
  ])
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^[0-9a-f]{40}$/.test(l));
}

/**
 * Commits in from..to that changed old lines [s, e] of a file, given the
 * step's hunks and the old lines' text. `git log -L` on where the lines went
 * finds most; a block deleted at the very end of a file leaves no line to
 * follow, so the commit that removed its longest line is found by pickaxe.
 */
export function commitsBehindLines(
  dir: string,
  from: string,
  to: string,
  file: string,
  hunks: Hunk[],
  range: [number, number],
  snippet: string,
): string[] {
  const found = commitsTouchingLines(
    dir,
    from,
    to,
    file,
    mapRangeLoose(hunks, range),
  );
  if (found.length) return found;
  const needle = snippet
    .split('\n')
    .map((l) => l.trim())
    .sort((x, y) => y.length - x.length)[0];
  return needle && needle.length >= 4
    ? commitsChangingString(dir, from, to, file, needle)
    : [];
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
