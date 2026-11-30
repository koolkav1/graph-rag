#!/usr/bin/env node
// Set up (or upgrade) a capabilities repo from this kit. Prompt 0.1 runs it.
//
//   node scripts/bootstrap.mjs --target ../capabilities [--env-file ../capabilities/.env]
//                              [--frameworks angular] [--design] [--harnesses agents,claude,cursor,github]
//
// Kit-owned files are replaced on every run; files a team may change
// (README.md, package.json, .gitignore, capabilities.config.yaml) are only
// written when missing. Needs the bundles: npm ci && npx nx run-many -t build -p tools graph

import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { install } from './install-skills.mjs';

const KIT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_BUNDLE = join(
  KIT_ROOT,
  'packages',
  'tools',
  'bundle',
  'kit-tools.mjs',
);

const DEFAULT_GRAPH_BUNDLE = join(
  KIT_ROOT,
  'packages',
  'graph',
  'bundle',
  'kit-graph.mjs',
);

/** Template files the kit replaces on every run. Everything else is written only when missing. */
export const KIT_OWNED = new Set([
  'AGENTS.md',
  'CLAUDE.md',
  '.github/workflows/checks.yml',
  '.github/workflows/agent-continue.yml',
]);

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

function replaceDir(src, dest) {
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(src, dest, { recursive: true });
}

export function bootstrap({
  kitRoot = KIT_ROOT,
  target,
  bundle = DEFAULT_BUNDLE,
  graphBundle = DEFAULT_GRAPH_BUNDLE,
  envFile,
  frameworks = [],
  design = false,
  harnesses,
  env = process.env,
  log = console.log,
}) {
  target = resolve(target);
  if (!existsSync(target) || !statSync(target).isDirectory())
    throw new Error(`target ${target} is not a directory`);
  if (!existsSync(bundle)) {
    throw new Error(
      `tools bundle not found at ${bundle}; run "npm ci && npx nx run-many -t build -p tools graph" in the kit first`,
    );
  }
  if (!existsSync(graphBundle)) {
    throw new Error(
      `graph bundle not found at ${graphBundle}; run "npm ci && npx nx run-many -t build -p tools graph" in the kit first`,
    );
  }
  if (envFile) {
    if (!existsSync(envFile)) throw new Error(`env file ${envFile} not found`);
    process.loadEnvFile(envFile);
    env = { ...env, ...process.env };
  }

  // 1. Template.
  const templateRoot = join(kitRoot, 'templates', 'capabilities-repo');
  const written = [];
  const kept = [];
  for (const file of walk(templateRoot)) {
    const rel = relative(templateRoot, file).split('\\').join('/');
    const dest = join(target, rel);
    if (KIT_OWNED.has(rel) || !existsSync(dest)) {
      mkdirSync(dirname(dest), { recursive: true });
      cpSync(file, dest);
      written.push(rel);
    } else kept.push(rel);
  }

  // 2. Kit-owned folders: prompts, schemas, tools bundles.
  replaceDir(join(kitRoot, 'prompts'), join(target, 'prompts'));
  replaceDir(join(dirname(bundle), 'schemas'), join(target, 'schemas'));
  mkdirSync(join(target, 'tools', 'kit'), { recursive: true });
  cpSync(bundle, join(target, 'tools', 'kit', 'kit-tools.mjs'));
  cpSync(graphBundle, join(target, 'tools', 'kit', 'kit-graph.mjs'));
  // The chat client Phase 6 copies into the frontend, unchanged.
  replaceDir(
    join(dirname(bundle), 'chat'),
    join(target, 'tools', 'kit', 'chat'),
  );

  // 3. Skills and agent wrappers.
  const plan = install({ kitRoot, target, frameworks, design, harnesses, env });

  // 4. Config, from the environment, only when there is none yet.
  let config = 'kept existing capabilities.config.yaml';
  if (!existsSync(join(target, 'capabilities.config.yaml'))) {
    if (env.SOURCE_REPO_1_URL) {
      const args = [
        join(target, 'tools', 'kit', 'kit-tools.mjs'),
        'config-from-env',
        '--root',
        target,
      ];
      if (envFile) args.push('--env-file', resolve(envFile));
      execFileSync(process.execPath, args, {
        env,
        stdio: ['ignore', 'pipe', 'inherit'],
      });
      config = 'wrote capabilities.config.yaml from the environment';
    } else {
      config =
        'no capabilities.config.yaml yet: set SOURCE_REPO_1_URL and the other settings, then run kit-tools config-from-env';
    }
  }

  log(
    `template: wrote ${written.length} files, kept ${kept.length} existing (${kept.join(', ') || 'none'})`,
  );
  log(
    'installed: prompts/, schemas/, tools/kit/kit-tools.mjs, tools/kit/kit-graph.mjs, tools/kit/chat/',
  );
  log(
    `skills: sets ${plan.sets.join(', ')}; ${plan.install.length} skills into ${plan.harnesses.join(', ')}`,
  );
  log(`config: ${config}`);
  log('next: node tools/kit/kit-tools.mjs status');
  return { written, kept, plan, config };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: {
      target: { type: 'string' },
      'env-file': { type: 'string' },
      frameworks: { type: 'string' },
      design: { type: 'boolean' },
      harnesses: { type: 'string' },
      bundle: { type: 'string' },
      'graph-bundle': { type: 'string' },
    },
  });
  if (!values.target) {
    console.error(
      'usage: bootstrap --target <capabilities repo> [--env-file <.env>] [--frameworks angular,...] [--design]',
    );
    console.error(
      '                 [--harnesses agents,claude,cursor,github] [--bundle <kit-tools.mjs>] [--graph-bundle <kit-graph.mjs>]',
    );
    process.exit(2);
  }
  const list = (v) =>
    v
      ? v
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;
  try {
    bootstrap({
      target: values.target,
      envFile: values['env-file'],
      frameworks: list(values.frameworks) ?? [],
      design: values.design,
      harnesses: list(values.harnesses),
      bundle: values.bundle ? resolve(values.bundle) : DEFAULT_BUNDLE,
      graphBundle: values['graph-bundle']
        ? resolve(values['graph-bundle'])
        : DEFAULT_GRAPH_BUNDLE,
    });
  } catch (err) {
    console.error(`bootstrap: ${err.message}`);
    process.exit(1);
  }
}
