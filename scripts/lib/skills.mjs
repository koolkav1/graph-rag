// Shared helpers for vendoring and installing agent skills.
// Plain Node (>= 24) with no dependencies, so cloud agents can run it straight
// after cloning the kit.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';

export const SKILL_NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export const HARNESS_DIRS = {
  agents: '.agents/skills',
  claude: '.claude/skills',
  cursor: '.cursor/skills',
  github: '.github/skills',
};

export function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function writeJson(path, value) {
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n');
}

export function loadManifest(kitRoot) {
  const manifest = readJson(join(kitRoot, 'skills', 'manifest.json'));
  const seen = new Set();
  for (const skill of manifest.skills) {
    if (!SKILL_NAME_RE.test(skill.name) || skill.name.length > 64) {
      throw new Error(`manifest: invalid skill name "${skill.name}"`);
    }
    if (seen.has(skill.name)) {
      throw new Error(`manifest: duplicate skill name "${skill.name}"`);
    }
    seen.add(skill.name);
    if (!manifest.sets[skill.set]) {
      throw new Error(
        `manifest: skill "${skill.name}" uses unknown set "${skill.set}"`,
      );
    }
    if (!['local', 'vendored', 'upstream'].includes(skill.mode)) {
      throw new Error(
        `manifest: skill "${skill.name}" has unknown mode "${skill.mode}"`,
      );
    }
    if (skill.mode !== 'local' && !skill.source) {
      throw new Error(`manifest: skill "${skill.name}" needs a source`);
    }
  }
  return manifest;
}

/** Where a vendored or local skill lives inside the kit. */
export function kitSkillDir(kitRoot, skill) {
  if (skill.mode === 'local') return join(kitRoot, 'skills', skill.name);
  if (skill.mode === 'vendored') {
    const owner = skill.source.repo.split('/').at(-2) ?? 'unknown';
    return join(kitRoot, 'skills', 'vendor', owner, skill.name);
  }
  throw new Error(`skill "${skill.name}" is upstream and has no kit copy`);
}

/** Every file under dir, as sorted forward-slash relative paths. */
export function listFiles(dir) {
  const out = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile())
        out.push(relative(dir, full).split(sep).join('/'));
    }
  };
  walk(dir);
  return out.sort();
}

/** Content hash of a directory: path and bytes of every file, in sorted order. */
export function hashDir(dir) {
  const hash = createHash('sha256');
  for (const file of listFiles(dir)) {
    hash.update(file);
    hash.update('\0');
    hash.update(readFileSync(join(dir, file)));
    hash.update('\0');
  }
  return 'sha256-' + hash.digest('hex');
}

export function readFrontmatterName(skillDir) {
  const text = readFileSync(join(skillDir, 'SKILL.md'), 'utf8');
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) throw new Error(`${skillDir}/SKILL.md has no frontmatter`);
  const name = match[1].match(/^name:\s*["']?([^"'\r\n]+?)["']?\s*$/m);
  if (!name) throw new Error(`${skillDir}/SKILL.md frontmatter has no name`);
  return name[1];
}

/** Rewrite the frontmatter name field. Used only for vendored renames. */
export function setFrontmatterName(skillDir, newName) {
  const path = join(skillDir, 'SKILL.md');
  const text = readFileSync(path, 'utf8');
  const updated = text.replace(
    /^(---\r?\n[\s\S]*?)^name:[^\r\n]*$/m,
    (_, head) => `${head}name: ${newName}`,
  );
  if (updated === text) throw new Error(`could not rename skill in ${path}`);
  writeFileSync(path, updated);
}

function git(args, cwd) {
  return execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
    .toString()
    .trim();
}

/** Turn "owner/name" into a clone URL; full URLs and local paths pass through. */
export function repoUrl(repo) {
  if (/^[\w.-]+\/[\w.-]+$/.test(repo)) return `https://github.com/${repo}.git`;
  return repo;
}

/**
 * Fetch one commit of a repo with only the given paths checked out.
 * Returns the checkout directory; the caller removes it with cleanup().
 */
export function sparseFetch(repo, sha, dirs, files = []) {
  const dir = mkdtempSync(join(tmpdir(), 'kit-skill-'));
  const patterns = [...dirs.map((p) => `/${p}/`), ...files.map((p) => `/${p}`)];
  git(['init', '-q'], dir);
  git(['remote', 'add', 'origin', repoUrl(repo)], dir);
  git(['sparse-checkout', 'set', '--no-cone', ...patterns], dir);
  git(['fetch', '-q', '--depth', '1', 'origin', sha], dir);
  git(['checkout', '-q', 'FETCH_HEAD'], dir);
  const head = git(['rev-parse', 'HEAD'], dir);
  if (head !== sha) {
    rmSync(dir, { recursive: true, force: true });
    throw new Error(`${repo}: fetched ${head}, expected ${sha}`);
  }
  return dir;
}

export function cleanup(dir) {
  rmSync(dir, { recursive: true, force: true });
}

/** Replace dest with a copy of src. */
export function replaceDir(src, dest) {
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(resolve(dest, '..'), { recursive: true });
  cpSync(src, dest, { recursive: true });
}

export function isDir(path) {
  return existsSync(path) && statSync(path).isDirectory();
}

/** Group skills by repo and sha so each source is fetched once. */
export function groupBySource(skills) {
  const groups = new Map();
  for (const skill of skills) {
    const key = `${skill.source.repo}@${skill.source.sha}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(skill);
  }
  return groups;
}

/** Fetch one source group and copy its skills to destFor(skill). */
export function fetchGroup(skills, destFor) {
  const { repo, sha } = skills[0].source;
  const dirs = skills.map((s) => s.source.path);
  const files = [
    ...new Set(skills.map((s) => s.source.licenseFile).filter(Boolean)),
  ];
  const checkout = sparseFetch(repo, sha, dirs, files);
  try {
    materialise(checkout, skills, destFor);
  } finally {
    cleanup(checkout);
  }
}

/**
 * Copy each skill of one fetched source into destFor(skill), applying any
 * rename, and check that the final frontmatter name matches the folder.
 */
export function materialise(checkout, skills, destFor) {
  for (const skill of skills) {
    const src = join(checkout, skill.source.path);
    if (!existsSync(join(src, 'SKILL.md'))) {
      throw new Error(
        `${skill.source.repo}: no SKILL.md at ${skill.source.path}`,
      );
    }
    const dest = destFor(skill);
    replaceDir(src, dest);
    if (skill.source.renameFrom) setFrontmatterName(dest, skill.name);
    const actual = readFrontmatterName(dest);
    if (actual !== skill.name) {
      throw new Error(
        `${skill.source.repo}/${skill.source.path}: frontmatter name "${actual}" ` +
          `does not match manifest name "${skill.name}"`,
      );
    }
    if (skill.source.licenseFile) {
      const licenseSrc = join(checkout, skill.source.licenseFile);
      writeFileSync(join(dest, 'LICENSE.upstream'), readFileSync(licenseSrc));
    }
  }
}
