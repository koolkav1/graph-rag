// The redesign app (apps/redesign-web, Phase 7): whether it is installed,
// its build-time settings and its wiring, through the kit's shared module
// scripts/lib/redesign-web.mjs (the plugin's generator writes the same
// wiring this checks).

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { kitRoot } from './kit.js';
import { UserError } from './io.js';

export const REDESIGN_APP = 'apps/redesign-web';

interface WiringModule {
  ENV_MODULE: string;
  wiringProblems(o: {
    framework: string;
    state: string;
    read(rel: string): string | null;
  }): string[];
  envModule(env: NodeJS.ProcessEnv, framework?: string): string;
  effectiveLintProblems(o: {
    framework: string;
    state: string;
    root: string;
  }): Promise<string[]>;
}

export async function wiringModule(
  env: NodeJS.ProcessEnv = process.env,
): Promise<WiringModule> {
  const kit = kitRoot(env);
  if (!kit)
    throw new UserError(
      "the kit's files were not found: install the dependencies (npm ci or pnpm install)",
    );
  return (await import(
    pathToFileURL(join(kit, 'scripts', 'lib', 'redesign-web.mjs')).href
  )) as WiringModule;
}

export interface RedesignWebRecord {
  framework: string;
  state: string;
}

/** What kit-install.json records about the app, or null when it was never installed. */
export function redesignWebRecord(root: string): RedesignWebRecord | null {
  const path = join(root, 'kit-install.json');
  if (!existsSync(path)) return null;
  try {
    const record = JSON.parse(readFileSync(path, 'utf8')) as {
      redesignWeb?: RedesignWebRecord;
    };
    return record.redesignWeb ?? null;
  } catch {
    return null;
  }
}

/** The app is installed: the generator ran and its project is there. */
export const redesignWebInstalled = (root: string) =>
  existsSync(join(root, REDESIGN_APP, 'project.json'));

/** Problems with the app's wiring; none when the app is not installed. */
export async function redesignWebDrift(
  root: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string[]> {
  const record = redesignWebRecord(root);
  // Deleting the project does not switch the checks off.
  if (!redesignWebInstalled(root))
    return record
      ? [
          `kit-install.json records the ${record.framework} app, but ${REDESIGN_APP}/project.json is missing; a person restores it, or deletes ${REDESIGN_APP} and removes redesignWeb from kit-install.json`,
        ]
      : [];
  if (!record)
    return [
      `${REDESIGN_APP} exists but kit-install.json does not record its framework; a person runs npx nx g @graph-rag-kit/nx:redesign-web`,
    ];
  const w = await wiringModule(env);
  const problems = w.wiringProblems({
    framework: record.framework,
    state: record.state,
    read: (rel) =>
      existsSync(join(root, rel))
        ? readFileSync(join(root, rel), 'utf8')
        : null,
  });
  // The lint settings in effect, once the config reads as the kit wrote it.
  if (!problems.some((p) => p.includes('eslint.config')))
    problems.push(
      ...(await w.effectiveLintProblems({
        framework: record.framework,
        state: record.state,
        root,
      })),
    );
  return problems;
}
