// The files the kit puts into a capabilities repo, rendered from the kit's own
// folders. One source for the Nx init generator, the migration that re-syncs
// them on every release, and the drift check in `kit-tools ci`.
//
// kitRoot is the kit repository, or the `kit/` folder of the published
// @graph-rag-kit/nx package, which mirrors the repository's layout.
// Plain Node (>= 24) with no dependencies.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/** What init recorded: the kit version, package manager and skill choices. */
export const KIT_INSTALL = 'kit-install.json';

/** Folders the kit replaces whole on every install. */
export const OWNED_DIRS = ['prompts', 'schemas'];

/** Template files the kit replaces on every install. */
export const OWNED_FILES = [
  'AGENTS.md',
  'CLAUDE.md',
  '.github/workflows/capabilities-checks.yml',
  '.github/workflows/capabilities-agent-continue.yml',
];

/** Tested package managers; yarn and bun are a best effort. */
export const PACKAGE_MANAGERS = ['npm', 'pnpm'];

/** Where things are, in the kit repository or in the published package. */
export function kitLayout(kitRoot) {
  const packaged = existsSync(join(kitRoot, 'bin', 'kit-tools.mjs'));
  return {
    packaged,
    prompts: join(kitRoot, 'prompts'),
    template: join(kitRoot, 'templates', 'capabilities-repo'),
    // The bundle's schemas are copies of the tools package's *.schema.json.
    schemas: packaged
      ? join(kitRoot, 'bin', 'schemas')
      : join(kitRoot, 'packages', 'tools', 'src', 'schemas'),
  };
}

function walk(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out.sort();
}

const STEPS = {
  npm: { setup: [], install: ['      - run: npm ci'] },
  pnpm: {
    setup: ['      - uses: pnpm/action-setup@v4'],
    install: ['      - run: pnpm install --frozen-lockfile'],
  },
  // Untested: offered as a best effort.
  yarn: {
    setup: [],
    install: ['      - run: corepack enable && yarn install --immutable'],
  },
  bun: {
    setup: ['      - uses: oven-sh/setup-bun@v2'],
    install: ['      - run: bun install --frozen-lockfile'],
  },
};

/** A workflow with the package manager's setup and install steps in place of the markers. */
export function renderWorkflow(text, packageManager) {
  const steps = STEPS[packageManager];
  if (!steps)
    throw new Error(
      `package manager "${packageManager}" is not supported; use ${Object.keys(STEPS).join(', ')}`,
    );
  return text
    .split('\n')
    .flatMap((line) =>
      line.trim() === '# kit:setup'
        ? steps.setup
        : line.trim() === '# kit:install'
          ? steps.install
          : [line],
    )
    .join('\n');
}

/**
 * Every file the kit installs, besides skills.
 *
 * - owned: replaced on every install and checked by `kit-tools ci`.
 * - added: written only when missing; the team may change them.
 * - gitignore: lines .gitignore must contain.
 */
export function kitFiles({ kitRoot, packageManager }) {
  const layout = kitLayout(kitRoot);
  const owned = [];
  const added = [];
  let gitignore = [];
  for (const file of walk(layout.template)) {
    // A .template suffix is dropped on install. It keeps project.json from
    // meaning something in the kit's own workspace, and .gitignore from
    // being left out of the npm package (npm pack drops .gitignore files).
    const rel = relative(layout.template, file)
      .split('\\')
      .join('/')
      .replace(/\.template$/, '');
    const text = readFileSync(file, 'utf8');
    if (rel === '.gitignore') {
      gitignore = text
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#'));
      continue;
    }
    if (OWNED_FILES.includes(rel))
      owned.push({
        path: rel,
        content: rel.startsWith('.github/workflows/')
          ? renderWorkflow(text, packageManager)
          : text,
      });
    else added.push({ path: rel, content: text });
  }
  // The settings template: the kit's .env.example (env.example in the
  // package, where a dotfile could be left out). The team fills in a copy.
  const envExample = [
    join(kitRoot, '.env.example'),
    join(kitRoot, 'env.example'),
  ].find((p) => existsSync(p));
  if (envExample)
    added.push({
      path: '.env.example',
      content: readFileSync(envExample, 'utf8'),
    });
  const dirs = { prompts: layout.prompts, schemas: layout.schemas };
  for (const [name, dir] of Object.entries(dirs)) {
    if (!existsSync(dir) || !statSync(dir).isDirectory())
      throw new Error(
        `the kit has no ${name} at ${dir}; build the kit first (npx nx run-many -t build)`,
      );
    for (const file of walk(dir))
      owned.push({
        path: `${name}/${relative(dir, file).split('\\').join('/')}`,
        content: readFileSync(file, 'utf8'),
      });
  }
  return { owned, added, gitignore };
}

/** The kit-install.json record. */
export function kitInstallRecord({ version, packageManager, plan }) {
  return {
    package: '@graph-rag-kit/nx',
    version,
    packageManager,
    sets: plan.sets,
    harnesses: [...plan.harnesses].sort(),
  };
}

/** The options a recorded install was made with, to make it again. */
export function optionsFromRecord(record) {
  const sets = record.sets ?? [];
  return {
    packageManager: record.packageManager ?? 'npm',
    harnesses: record.harnesses,
    design: sets.includes('design'),
    frameworks: sets
      .filter((s) => s.startsWith('framework-'))
      .map((s) => s.slice('framework-'.length)),
  };
}

/**
 * Problems with the kit-owned files in a repo: anything changed, missing or
 * left over since the install. `read(rel)` returns a file's text or null;
 * `list(dir)` lists the files under a folder, relative to the repo.
 */
export function kitDrift({ kitRoot, record, read, list }) {
  const problems = [];
  const { owned } = kitFiles({
    kitRoot,
    packageManager: record.packageManager ?? 'npm',
  });
  const expected = new Map(owned.map((f) => [f.path, f.content]));
  // Line endings are not a change: a Windows checkout (core.autocrlf) turns
  // every LF into CRLF.
  const lf = (text) => text.replace(/\r\n/g, '\n');
  for (const [path, content] of expected) {
    const actual = read(path);
    if (actual === null) problems.push(`${path}: missing`);
    else if (lf(actual) !== lf(content))
      problems.push(`${path}: differs from the kit's copy`);
  }
  for (const dir of OWNED_DIRS)
    for (const path of list(dir))
      if (!expected.has(path))
        problems.push(`${path}: not part of the kit's ${dir}/`);
  return problems;
}
