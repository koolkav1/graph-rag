#!/usr/bin/env node
// Install the kit's skills into a target repository (normally the
// capabilities repo) for every agent harness, and pin what was installed.
//
//   node scripts/install-skills.mjs --target ../capabilities
//   node scripts/install-skills.mjs --target ../capabilities --frameworks angular --design
//   node scripts/install-skills.mjs --target ../capabilities --check
//
// Skills are copied as real files (not symlinks), because Cursor automation
// runs only load skills committed under .cursor/skills. The master copy is
// .agents/skills; the other harness folders are identical copies.
//
// Writes, in the target:
//   skills-lock.json  every installed skill with its source and content hash

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  HARNESS_DIRS,
  fetchGroup,
  groupBySource,
  hashDir,
  isDir,
  kitSkillDir,
  listFiles,
  loadManifest,
  readFrontmatterName,
  readJson,
  replaceDir,
} from './lib/skills.mjs';

const KIT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const FRAMEWORKS = ['angular', 'react', 'next', 'vue', 'svelte'];

/**
 * Frameworks the kit once listed and now has no skill set for. Asked for,
 * they fail with the reason; recorded by an older install, init drops them.
 */
export const DROPPED_FRAMEWORKS = {
  astro:
    'Astro is deferred (D30) and the kit has no skills for it; use the Astro docs MCP server',
};
const LOCK_FILE = 'skills-lock.json';

// Harnesses with subagents get a thin wrapper per role that points at the
// role's skill and carries the model for the role's tier.
const AGENT_TARGETS = {
  cursor: { dir: '.cursor/agents', ext: '.md', envPrefix: 'CURSOR' },
  claude: { dir: '.claude/agents', ext: '.md', envPrefix: 'CLAUDE' },
  github: { dir: '.github/agents', ext: '.agent.md', envPrefix: 'COPILOT' },
};

/** <HARNESS>_MODEL_<TIER>, then MODEL_<TIER>; null lets the harness choose. */
export function modelFor(env, envPrefix, tier) {
  const t = tier.toUpperCase();
  return (
    env[`${envPrefix}_MODEL_${t}`]?.trim() || env[`MODEL_${t}`]?.trim() || null
  );
}

export function agentWrapper(skill, harness, model) {
  const skillPath = `${HARNESS_DIRS[harness]}/${skill.name}/SKILL.md`;
  const front = [
    '---',
    `name: ${skill.name}`,
    `description: ${JSON.stringify(skill.agent.description)}`,
    ...(model ? [`model: ${JSON.stringify(model)}`] : []),
    '---',
  ];
  return (
    front.join('\n') +
    `\n\nYou are the ${skill.name} role (model tier: ${skill.agent.tier}).\n\n` +
    `Read \`${skillPath}\` and follow it exactly. The caller gives you file paths and ids only; ` +
    'read the files yourself and never ask for a summary. Your final message is the one the skill defines, ' +
    'and it names the model you ran on.\n\n' +
    'Installed by the graph-rag kit; regenerated on every install.\n'
  );
}

function splitList(value) {
  return value
    ? value
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean)
    : [];
}

/**
 * The frameworks a recorded install chose, from its sets, without the ones
 * the kit has since dropped (each named in `dropped` with its reason).
 */
export function recordedFrameworks(sets = []) {
  const all = sets
    .filter((s) => s.startsWith('framework-'))
    .map((s) => s.slice('framework-'.length));
  return {
    frameworks: all.filter((fw) => !Object.hasOwn(DROPPED_FRAMEWORKS, fw)),
    dropped: all
      .filter((fw) => Object.hasOwn(DROPPED_FRAMEWORKS, fw))
      .map((fw) => `${fw}: ${DROPPED_FRAMEWORKS[fw]}`),
  };
}

export function resolveSets(
  manifest,
  { sets, frameworks = [], design = false },
) {
  const chosen = sets?.length
    ? [...sets]
    : Object.entries(manifest.sets)
        .filter(([, def]) => def.default)
        .map(([name]) => name);
  for (const fw of frameworks) {
    if (Object.hasOwn(DROPPED_FRAMEWORKS, fw))
      throw new Error(`no skill set for "${fw}": ${DROPPED_FRAMEWORKS[fw]}`);
    if (!FRAMEWORKS.includes(fw)) {
      throw new Error(
        `unknown framework "${fw}"; expected one of ${FRAMEWORKS.join(', ')}`,
      );
    }
    chosen.push(`framework-${fw}`);
  }
  if (design) chosen.push('design');
  for (const set of chosen) {
    if (!manifest.sets[set]) throw new Error(`unknown skill set "${set}"`);
  }
  return [...new Set(chosen)].sort();
}

function readLock(target) {
  const path = join(target, LOCK_FILE);
  return existsSync(path) ? readJson(path) : null;
}

/** A view of the target repository as a plan reads it: from disk, or from an Nx tree. */
export function diskView(target) {
  return {
    exists: (rel) => existsSync(join(target, rel)),
    readText: (rel) =>
      existsSync(join(target, rel))
        ? readFileSync(join(target, rel), 'utf8')
        : null,
  };
}

/**
 * Everything an install changes, without changing anything: the folders to
 * remove, the files to write (skills in every harness folder, agent
 * wrappers, skills-lock.json) and the plan to report. Applying it is
 * applyPlan (disk) or the Nx init generator (a tree).
 */
export function planInstall({
  kitRoot = KIT_ROOT,
  view,
  sets,
  frameworks,
  design,
  harnesses = Object.keys(HARNESS_DIRS),
  force = false,
  env = process.env,
}) {
  for (const h of harnesses) {
    if (!HARNESS_DIRS[h]) {
      throw new Error(
        `unknown harness "${h}"; expected ${Object.keys(HARNESS_DIRS).join(', ')}`,
      );
    }
  }
  if (!harnesses.includes('agents')) harnesses = ['agents', ...harnesses];

  const manifest = loadManifest(kitRoot);
  const chosenSets = resolveSets(manifest, { sets, frameworks, design });
  const skills = manifest.skills.filter((s) => chosenSets.includes(s.set));
  const lockText = view.readText(LOCK_FILE);
  const previous = lockText ? JSON.parse(lockText) : null;
  const previouslyManaged = new Set(Object.keys(previous?.skills ?? {}));

  // Never overwrite a skill the target owns itself: in each harness folder,
  // only a skill the kit installed there before may be replaced.
  const previousHarnesses = new Set(previous?.harnesses ?? []);
  if (!force) {
    for (const s of skills) {
      for (const h of harnesses) {
        if (previouslyManaged.has(s.name) && previousHarnesses.has(h)) continue;
        if (view.exists(`${HARNESS_DIRS[h]}/${s.name}`)) {
          throw new Error(
            `${HARNESS_DIRS[h]}/${s.name} exists and was not installed by the kit; ` +
              'rename it or pass --force to replace it',
          );
        }
      }
    }
  }

  const plan = {
    sets: chosenSets,
    install: skills.map((s) => s.name),
    remove: [...previouslyManaged].filter(
      (n) => !skills.some((s) => s.name === n),
    ),
    harnesses,
  };
  const removeDirs = [];
  const removeFiles = [];
  const writes = [];

  // Stage every skill once, then copy the staged folder into each harness.
  const staging = mkdtempSync(join(tmpdir(), 'kit-install-'));
  try {
    for (const s of skills.filter((s) => s.mode !== 'upstream')) {
      replaceDir(kitSkillDir(kitRoot, s), join(staging, s.name));
    }
    const upstream = skills.filter((s) => s.mode === 'upstream');
    for (const group of groupBySource(upstream).values()) {
      fetchGroup(group, (s) => join(staging, s.name));
    }

    const lockSkills = {};
    for (const s of skills) {
      const staged = join(staging, s.name);
      const name = readFrontmatterName(staged);
      if (name !== s.name)
        throw new Error(`${s.name}: SKILL.md declares name "${name}"`);
      const files = listFiles(staged).map((rel) => ({
        rel,
        content: readFileSync(join(staged, rel)),
      }));
      for (const h of harnesses) {
        const dir = `${HARNESS_DIRS[h]}/${s.name}`;
        removeDirs.push(dir);
        for (const f of files)
          writes.push({ path: `${dir}/${f.rel}`, content: f.content });
      }
      lockSkills[s.name] = {
        set: s.set,
        mode: s.mode,
        ...(s.source && {
          source: {
            repo: s.source.repo,
            sha: s.source.sha,
            path: s.source.path,
            license: s.source.license,
          },
        }),
        hash: hashDir(staged),
      };
    }

    // Remove skills the kit installed before but that are no longer chosen,
    // from every harness folder the kit has ever written to.
    const allHarnesses = new Set([
      ...harnesses,
      ...(previous?.harnesses ?? []),
    ]);
    for (const name of plan.remove)
      for (const h of allHarnesses)
        removeDirs.push(`${HARNESS_DIRS[h]}/${name}`);
    // Same for harnesses dropped from the list.
    for (const h of previous?.harnesses ?? []) {
      if (harnesses.includes(h)) continue;
      for (const name of Object.keys(lockSkills))
        removeDirs.push(`${HARNESS_DIRS[h]}/${name}`);
    }

    // Agent wrappers for the roles, in harnesses that support subagents.
    const previousAgents = new Set(previous?.agents ?? []);
    const agents = [];
    for (const s of skills.filter((s) => s.agent)) {
      for (const h of harnesses.filter((h) => AGENT_TARGETS[h])) {
        const { dir, ext, envPrefix } = AGENT_TARGETS[h];
        const rel = `${dir}/${s.name}${ext}`;
        if (!force && !previousAgents.has(rel) && view.exists(rel)) {
          throw new Error(
            `${rel} exists and was not installed by the kit; rename it or pass --force`,
          );
        }
        writes.push({
          path: rel,
          content: Buffer.from(
            agentWrapper(s, h, modelFor(env, envPrefix, s.agent.tier)),
          ),
        });
        agents.push(rel);
      }
    }
    for (const rel of previousAgents)
      if (!agents.includes(rel)) removeFiles.push(rel);

    writes.push({
      path: LOCK_FILE,
      content: Buffer.from(
        JSON.stringify(
          {
            lockfileVersion: 1,
            sets: chosenSets,
            harnesses: [...harnesses].sort(),
            agents: agents.sort(),
            skills: Object.fromEntries(
              Object.entries(lockSkills).sort(([a], [b]) => a.localeCompare(b)),
            ),
          },
          null,
          2,
        ) + '\n',
      ),
    });
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  return { plan, removeDirs, removeFiles, writes };
}

/** Apply a planned install to a directory on disk. */
export function applyPlan(target, { removeDirs, removeFiles, writes }) {
  for (const dir of removeDirs)
    rmSync(join(target, dir), { recursive: true, force: true });
  for (const file of removeFiles) rmSync(join(target, file), { force: true });
  for (const w of writes) {
    mkdirSync(dirname(join(target, w.path)), { recursive: true });
    writeFileSync(join(target, w.path), w.content);
  }
}

export function install({
  kitRoot = KIT_ROOT,
  target,
  sets,
  frameworks,
  design,
  harnesses,
  force = false,
  dryRun = false,
  env = process.env,
}) {
  target = resolve(target);
  if (!isDir(target)) throw new Error(`target ${target} is not a directory`);
  const planned = planInstall({
    kitRoot,
    view: diskView(target),
    sets,
    frameworks,
    design,
    harnesses,
    force,
    env,
  });
  if (!dryRun) applyPlan(target, planned);
  return planned.plan;
}

/** Returns a list of problems; empty means every harness folder matches the lock. */
export function check({ target }) {
  target = resolve(target);
  const lock = readLock(target);
  if (!lock) return [`${LOCK_FILE} not found in ${target}`];
  const problems = [];
  for (const [name, entry] of Object.entries(lock.skills)) {
    for (const h of lock.harnesses) {
      const dir = join(target, HARNESS_DIRS[h], name);
      if (!isDir(dir)) problems.push(`${HARNESS_DIRS[h]}/${name}: missing`);
      else if (hashDir(dir) !== entry.hash)
        problems.push(`${HARNESS_DIRS[h]}/${name}: changed since install`);
    }
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: {
      target: { type: 'string' },
      sets: { type: 'string' },
      frameworks: { type: 'string' },
      design: { type: 'boolean' },
      harnesses: { type: 'string' },
      force: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      check: { type: 'boolean' },
    },
  });
  if (!values.target) {
    console.error(
      'usage: install-skills --target <repo> [--sets a,b] [--frameworks angular,react]',
    );
    console.error(
      '       [--design] [--harnesses agents,claude,cursor,github] [--force] [--dry-run]',
    );
    console.error('       install-skills --target <repo> --check');
    process.exit(2);
  }
  try {
    if (values.check) {
      const problems = check({ target: values.target });
      for (const p of problems) console.error(`skills-check: ${p}`);
      if (problems.length) process.exit(1);
      console.log('skills-check: ok');
    } else {
      const plan = install({
        target: values.target,
        sets: splitList(values.sets),
        frameworks: splitList(values.frameworks),
        design: values.design,
        harnesses: values.harnesses ? splitList(values.harnesses) : undefined,
        force: values.force,
        dryRun: values['dry-run'],
      });
      const verb = values['dry-run'] ? 'would install' : 'installed';
      console.log(`sets: ${plan.sets.join(', ')}`);
      console.log(`harnesses: ${plan.harnesses.join(', ')}`);
      console.log(
        `${verb} ${plan.install.length} skills: ${plan.install.join(', ')}`,
      );
      if (plan.remove.length) console.log(`removed: ${plan.remove.join(', ')}`);
    }
  } catch (err) {
    console.error(`install-skills: ${err.message}`);
    process.exit(1);
  }
}
