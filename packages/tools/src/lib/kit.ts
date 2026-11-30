// Where the kit's own files are at run time. Installed, kit-tools runs from
// node_modules/@graph-rag-kit/nx/dist/kit/bin, and dist/kit mirrors the kit
// repository's layout (prompts, skills, templates, scripts). In the kit
// repository itself (tests, the dev bundles) the repository is the kit.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { listFiles, readJson } from './io.js';

const marker = (dir: string) =>
  existsSync(join(dir, 'scripts', 'lib', 'kit-files.mjs')) &&
  existsSync(join(dir, 'templates', 'capabilities-repo'));

/** The kit's root: GRAPH_RAG_KIT_ROOT, else the nearest folder up from this file that holds the kit's files. */
export function kitRoot(env: NodeJS.ProcessEnv = process.env): string | null {
  const override = env.GRAPH_RAG_KIT_ROOT?.trim();
  if (override) return marker(override) ? override : null;
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    if (marker(dir)) return dir;
    dir = dirname(dir);
  }
  return null;
}

/** A kit command's bundle: bin/ in the package, packages/<name>/bundle in the repository. */
export function kitBin(
  name: 'kit-tools' | 'kit-graph',
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const root = kitRoot(env);
  if (!root) return null;
  const candidates = [
    join(root, 'bin', `${name}.mjs`),
    join(
      root,
      'packages',
      name === 'kit-tools' ? 'tools' : 'graph',
      'bundle',
      `${name}.mjs`,
    ),
  ];
  return candidates.find((c) => existsSync(c)) ?? null;
}

/** The installed @graph-rag-kit/nx version; null when running from the kit repository. */
export function kitVersion(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const root = kitRoot(env);
  if (!root) return null;
  const pkg = join(root, '..', '..', 'package.json');
  if (!existsSync(pkg)) return null;
  const { name, version } = JSON.parse(readFileSync(pkg, 'utf8')) as {
    name?: string;
    version?: string;
  };
  return name === '@graph-rag-kit/nx' ? (version ?? null) : null;
}

export const KIT_INSTALL = 'kit-install.json';

interface KitFilesModule {
  kitDrift(o: {
    kitRoot: string;
    record: { version?: string; packageManager?: string };
    read(rel: string): string | null;
    list(dir: string): string[];
  }): string[];
}

/**
 * Problems with the kit-owned files of a capabilities repo: anything changed
 * by hand, missing, left over, or from another kit version than the one
 * installed. Skills are checked separately against skills-lock.json.
 */
export async function kitFileDrift(
  root: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string[]> {
  const kit = kitRoot(env);
  if (!kit)
    return [
      "the kit's files were not found: install the dependencies (npm ci or pnpm install); if @graph-rag-kit/nx is not in package.json, a person runs npx nx add @graph-rag-kit/nx",
    ];
  if (!existsSync(join(root, KIT_INSTALL)))
    return [
      `${KIT_INSTALL} is missing, so the kit-owned files cannot be checked; a person restores it with npx nx g @graph-rag-kit/nx:init`,
    ];
  const record = readJson<{ version?: string; packageManager?: string }>(
    join(root, KIT_INSTALL),
  );
  const problems: string[] = [];
  const installed = kitVersion(env);
  if (installed && record.version !== installed)
    problems.push(
      `${KIT_INSTALL} records kit ${record.version}, but ${installed} is installed: a person runs npx nx migrate --run-migrations, or npx nx g @graph-rag-kit/nx:init`,
    );
  const files = (await import(
    pathToFileURL(join(kit, 'scripts', 'lib', 'kit-files.mjs')).href
  )) as KitFilesModule;
  problems.push(
    ...files.kitDrift({
      kitRoot: kit,
      record,
      read: (rel) =>
        existsSync(join(root, rel))
          ? readFileSync(join(root, rel), 'utf8')
          : null,
      list: (dir) => listFiles(join(root, dir)).map((f) => `${dir}/${f}`),
    }),
  );
  return problems.map((p) =>
    p.endsWith('missing') || p.includes('differs') || p.includes('not part')
      ? `${p}; never edit kit-owned files; undo the change, or a person restores them with npx nx g @graph-rag-kit/nx:init`
      : p,
  );
}
