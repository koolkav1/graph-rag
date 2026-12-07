#!/usr/bin/env node
// Assemble the published package after the TypeScript build: dist/kit gets
// the kit's own folders in the repository's layout (prompts, skills,
// templates, the skill, kit-file and redesign-app scripts) and bin/ with the kit-tools and
// kit-graph bundles, their schemas and the chat client. dist/migrations.json
// is migrations.json with the sync migration stamped with this version, so
// every release re-syncs the kit-owned files.

import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkgDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(pkgDir, '..', '..');
const dist = join(pkgDir, 'dist');
const kit = join(dist, 'kit');

const need = (path, hint) => {
  if (!existsSync(path)) throw new Error(`${path} is missing; ${hint}`);
  return path;
};
const copy = (from, to) => {
  mkdirSync(dirname(to), { recursive: true });
  cpSync(from, to, { recursive: true });
};

rmSync(kit, { recursive: true, force: true });
for (const dir of [
  'prompts',
  'skills',
  join('templates', 'capabilities-repo'),
  join('templates', 'redesign-web'),
])
  copy(join(repo, dir), join(kit, dir));
copy(join(repo, '.env.example'), join(kit, 'env.example'));
for (const file of [
  'install-skills.mjs',
  join('lib', 'skills.mjs'),
  join('lib', 'kit-files.mjs'),
  join('lib', 'redesign-web.mjs'),
  join('lib', 'chat-preview.mjs'),
  join('lib', 'eslint-plugin.mjs'),
])
  copy(join(repo, 'scripts', file), join(kit, 'scripts', file));

const tools = need(
  join(repo, 'packages', 'tools', 'bundle'),
  'run nx run tools:build',
);
const graph = need(
  join(repo, 'packages', 'graph', 'bundle'),
  'run nx run graph:build',
);
copy(
  need(join(tools, 'kit-tools.mjs'), 'run nx run tools:build'),
  join(kit, 'bin', 'kit-tools.mjs'),
);
copy(join(tools, 'schemas'), join(kit, 'bin', 'schemas'));
copy(join(tools, 'chat'), join(kit, 'bin', 'chat'));
// Third-party files the bundles carry, with their licences (D39).
copy(join(tools, 'vendor'), join(kit, 'bin', 'vendor'));
copy(
  need(join(graph, 'kit-graph.mjs'), 'run nx run graph:build'),
  join(kit, 'bin', 'kit-graph.mjs'),
);

const { version } = JSON.parse(
  readFileSync(join(pkgDir, 'package.json'), 'utf8'),
);
const migrations = JSON.parse(
  readFileSync(join(pkgDir, 'migrations.json'), 'utf8'),
);
delete migrations.$schema;
for (const m of Object.values(migrations.generators ?? {}))
  if (m.version === 'release') m.version = version;
writeFileSync(
  join(dist, 'migrations.json'),
  `${JSON.stringify(migrations, null, 2)}\n`,
);
console.log(`assembled @graph-rag-kit/nx ${version}`);
