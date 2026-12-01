// `nx add @graph-rag-kit/nx` runs this. It installs the kit into the
// workspace: the files the kit owns (AGENTS.md, CLAUDE.md, prompts/, schemas/,
// the CI workflows), the skills for each agent harness, the capabilities:ci
// target, and kit-install.json, which records what was chosen. Files the team
// may change are written only when missing. Running it again, as the
// sync-kit-files migration does on every release, replaces the kit-owned
// files with the installed version's.

import { detectPackageManager, logger, type Tree } from '@nx/devkit';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';
import type { InitGeneratorSchema } from './schema';

/** The kit's files: dist/kit in the published package, else the kit repository. */
export function kitRoot(): string {
  const override = process.env.GRAPH_RAG_KIT_ROOT?.trim();
  const candidates = [
    ...(override ? [override] : []),
    join(__dirname, '..', '..', 'kit'),
    join(__dirname, '..', '..', '..', '..', '..'),
  ];
  const found = candidates.find((c) =>
    existsSync(join(c, 'scripts', 'lib', 'kit-files.mjs')),
  );
  if (!found)
    throw new Error(
      `the kit's files were not found (looked in ${candidates.join(', ')}); reinstall @graph-rag-kit/nx`,
    );
  return found;
}

/** The installed package's version. */
export function kitVersion(): string {
  const pkg = JSON.parse(
    readFileSync(join(__dirname, '..', '..', '..', 'package.json'), 'utf8'),
  ) as { name: string; version: string };
  return pkg.version;
}

// The kit's plain-Node modules, shared with its scripts and kit-tools.
interface KitFilesModule {
  KIT_INSTALL: string;
  OWNED_DIRS: string[];
  kitFiles(o: { kitRoot: string; packageManager: string }): {
    owned: { path: string; content: string }[];
    added: { path: string; content: string }[];
    gitignore: string[];
  };
  kitInstallRecord(o: {
    version: string;
    packageManager: string;
    plan: { sets: string[]; harnesses: string[] };
  }): Record<string, unknown>;
}
export interface InstallModule {
  recordedFrameworks(sets?: string[]): {
    frameworks: string[];
    dropped: string[];
  };
  planInstall(o: {
    kitRoot: string;
    view: {
      exists(rel: string): boolean;
      readText(rel: string): string | null;
    };
    frameworks?: string[];
    design?: boolean;
    harnesses?: string[];
    force?: boolean;
    env?: NodeJS.ProcessEnv;
  }): {
    plan: { sets: string[]; install: string[]; harnesses: string[] };
    removeDirs: string[];
    removeFiles: string[];
    writes: { path: string; content: Buffer }[];
  };
}

/**
 * Load one of the kit's ES modules. Compiled, the generator is CommonJS and
 * Node 24 can require an ES module; a transpiler (Nx running a local plugin
 * from source) may turn import() into require(), which cannot take a URL.
 */
export const load = <T>(root: string, rel: string): Promise<T> => {
  const file = join(root, rel);
  return typeof require === 'function'
    ? Promise.resolve(require(file) as T)
    : (import(pathToFileURL(file).href) as Promise<T>);
};

const list = (value: string | undefined) =>
  value === undefined
    ? undefined
    : value
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean);

interface KitInstall {
  packageManager?: string;
  sets?: string[];
  harnesses?: string[];
  /** Written by the redesign-web generator; init keeps it. */
  redesignWeb?: unknown;
}

/** A file the kit wrote, as opposed to one the workspace had before. */
const KIT_MARK = 'installed by the graph-rag kit';
const isKitFile = (path: string, text: string) =>
  path === 'CLAUDE.md'
    ? text.trim() === '@AGENTS.md'
    : text.toLowerCase().includes(KIT_MARK);

export async function initGenerator(
  tree: Tree,
  options: InitGeneratorSchema = {},
) {
  const root = kitRoot();
  if (
    tree.exists('scripts/lib/kit-files.mjs') &&
    tree.exists('templates/capabilities-repo')
  )
    throw new Error(
      'this is the graph-rag kit itself, not a capabilities repo; run init in the capabilities workspace',
    );
  const files = await load<KitFilesModule>(root, 'scripts/lib/kit-files.mjs');
  const skills = await load<InstallModule>(root, 'scripts/install-skills.mjs');
  const record: KitInstall | null = tree.exists(files.KIT_INSTALL)
    ? (JSON.parse(tree.read(files.KIT_INSTALL, 'utf-8')!) as KitInstall)
    : null;
  const recordedSets = record?.sets ?? [];
  const packageManager =
    options.packageManager ??
    (record?.packageManager as InitGeneratorSchema['packageManager']) ??
    detectPackageManager(tree.root);
  if (packageManager !== 'npm' && packageManager !== 'pnpm')
    logger.warn(
      `graph-rag kit: ${packageManager} is untested; the CI workflows install with it as best they can`,
    );

  // 1. Files the kit owns. An AGENTS.md or CLAUDE.md the workspace had
  // before (create-nx-workspace writes its own) moves to AGENTS.local.md,
  // which the kit's AGENTS.md points agents to.
  const { owned, added, gitignore } = files.kitFiles({
    kitRoot: root,
    packageManager,
  });
  const local: string[] = [];
  for (const path of ['AGENTS.md', 'CLAUDE.md']) {
    const text = tree.exists(path) ? tree.read(path, 'utf-8')! : null;
    if (text !== null && !isKitFile(path, text))
      local.push(
        `<!-- moved from ${path} by the graph-rag kit -->\n\n${text.trim()}\n`,
      );
  }
  if (local.length) {
    const before = tree.exists('AGENTS.local.md')
      ? `${tree.read('AGENTS.local.md', 'utf-8')!.trimEnd()}\n\n`
      : '';
    tree.write('AGENTS.local.md', `${before}${local.join('\n')}`);
  }
  // prompts/ and schemas/ are the kit's: a re-sync removes what the kit no
  // longer ships. On the first install, files already there are the team's,
  // so init stops rather than delete them.
  const ownedPaths = new Set(owned.map((f) => f.path));
  const strangers = files.OWNED_DIRS.flatMap((dir) =>
    filesUnder(tree, dir).filter((path) => !ownedPaths.has(path)),
  );
  if (!record && strangers.length && !options.force)
    throw new Error(
      `${strangers.join(', ')}: not the kit's, but the kit owns ${files.OWNED_DIRS.map((d) => `${d}/`).join(' and ')}; move them, or pass --force to replace them`,
    );
  for (const path of strangers) tree.delete(path);
  for (const f of owned) tree.write(f.path, f.content);

  // 2. Files the team may change, written on the first install only, and
  // only when missing: a later sync never brings back a file the team
  // deleted. The kit's README goes to CAPABILITIES.md when the workspace
  // already has a README.
  if (!record)
    for (const f of added) {
      const path =
        f.path === 'README.md' && tree.exists('README.md')
          ? 'CAPABILITIES.md'
          : f.path;
      if (!tree.exists(path)) tree.write(path, f.content);
    }
  const ignore = tree.exists('.gitignore')
    ? tree.read('.gitignore', 'utf-8')!
    : '';
  const have = new Set(ignore.split('\n').map((l) => l.trim()));
  const missing = gitignore.filter((l) => !have.has(l));
  if (missing.length)
    tree.write(
      '.gitignore',
      `${ignore.trimEnd()}${ignore ? '\n\n' : ''}# graph-rag kit\n${missing.join('\n')}\n`,
    );

  // 3. Skills for every harness, and the agent wrappers for the roles.
  // A framework set an older release installed and this one dropped is
  // left out, so the sync migration still runs.
  const recorded = skills.recordedFrameworks(recordedSets);
  if (!options.frameworks)
    for (const d of recorded.dropped)
      logger.warn(`graph-rag kit: no longer installing framework ${d}`);
  const planned = skills.planInstall({
    kitRoot: root,
    view: {
      exists: (rel) => tree.exists(rel),
      readText: (rel) => (tree.exists(rel) ? tree.read(rel, 'utf-8') : null),
    },
    harnesses: list(options.harnesses) ?? record?.harnesses,
    frameworks: list(options.frameworks) ?? recorded.frameworks,
    design: options.design ?? recordedSets.includes('design'),
    force: options.force ?? false,
    // The role wrappers' models (MODEL_*): the environment, then .env.
    env: {
      ...(tree.exists('.env') ? parseEnv(tree.read('.env', 'utf-8')!) : {}),
      ...process.env,
    },
  });
  // Deleting a folder and then writing into it would bring back every old
  // file in it (Nx's tree cancels the delete), so delete file by file what
  // the install does not write again.
  const written = new Set(planned.writes.map((w) => w.path));
  for (const dir of planned.removeDirs)
    for (const path of filesUnder(tree, dir))
      if (!written.has(path)) tree.delete(path);
  for (const file of planned.removeFiles)
    if (tree.exists(file)) tree.delete(file);
  for (const w of planned.writes) tree.write(w.path, w.content);

  // 4. What was installed, for the migration and the drift check.
  tree.write(
    files.KIT_INSTALL,
    `${JSON.stringify(
      {
        ...files.kitInstallRecord({
          version: kitVersion(),
          packageManager,
          plan: planned.plan,
        }),
        ...(record?.redesignWeb ? { redesignWeb: record.redesignWeb } : {}),
      },
      null,
      2,
    )}\n`,
  );

  logger.info(
    `graph-rag kit ${kitVersion()}: ${owned.length} kit files, ${planned.plan.install.length} skills for ${planned.plan.harnesses.join(', ')}`,
  );
  return () => {
    logger.info(
      'Next: commit, push, then have an agent "Follow prompts/0.1-bootstrap.md" (or run npx --no kit-tools status).',
    );
  };
}

function filesUnder(tree: Tree, dir: string): string[] {
  if (!tree.exists(dir)) return [];
  if (tree.isFile(dir)) return [dir];
  return tree
    .children(dir)
    .flatMap((child) => filesUnder(tree, `${dir}/${child}`));
}

export default initGenerator;
