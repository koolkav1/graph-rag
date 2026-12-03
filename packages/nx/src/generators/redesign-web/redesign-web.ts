// A person runs this once the Phase 7 screen designs are normalized:
//   npx nx g @graph-rag-kit/nx:redesign-web [--framework=angular]
// It creates apps/redesign-web with the framework's official Nx plugin (D30),
// so Nx manages its dependencies and migrations, then writes what the kit
// owns: the Tailwind v4 setup with the redesign theme, the lint block
// (token-only Tailwind; D31's code rules and the API
// client seam), the pinned versions and the target that writes the build-time
// settings. Then the app shell: navigation, the light/dark toggle (D36), the
// disclaimer banner (D37), a start page and a Playwright smoke test in both
// themes. Run on an app that exists, it only puts the wiring back.

import {
  ensurePackage,
  generateFiles,
  type GeneratorCallback,
  installPackagesTask,
  logger,
  readJson,
  runTasksInSerial,
  type Tree,
  updateJson,
} from '@nx/devkit';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { initGenerator, type InstallModule, kitRoot, load } from '../init/init';
import type { RedesignWebGeneratorSchema } from './schema';

type Framework = 'angular' | 'react' | 'next' | 'vue';

/** scripts/lib/redesign-web.mjs, shared with kit-tools ci. */
export interface WiringModule {
  APP: string;
  E2E: string;
  PROJECT: string;
  FRAMEWORKS: Framework[];
  NX_PLUGIN: Record<Framework, string>;
  ENV_MODULE: string;
  ENV_TARGETS: Record<Framework, string[]>;
  inferredDependsOn(target: string): string[];
  ENV_TARGET: { command: string; cache: boolean };
  stateFor(framework: string, asked?: string): string;
  packages(
    framework: string,
    state: string,
  ): {
    devDependencies: Record<string, string>;
    dependencies: Record<string, string>;
  };
  styleEntry(framework: string): string;
  styleHeader(framework: string): string;
  ownedFiles(
    framework: string,
    state: string,
  ): { path: string; content: string }[];
  withDevtoolsReplacement<T>(project: T, framework: string, state: string): T;
  withLintBlock(text: string, framework: string, state: string): string;
  withVitePlugin(text: string): string;
  withStyleHeader(text: string, framework: string): string;
  envModule(env: NodeJS.ProcessEnv, framework?: string): string;
  withEnvInputs<T>(nxJson: T): T;
  withPrettierIgnore(text: string): string;
}

/** scripts/lib/chat-preview.mjs, shared with kit-tools chat-preview. */
export interface PreviewModule {
  PREVIEW_DIR: string;
  previewDesigns(read: (rel: string) => string | null): unknown[];
  chatPreviewFiles(framework: string, designs: unknown[]): Map<string, string>;
}

/** The framework plugin's application generator. */
export type AppGenerator = (
  tree: Tree,
  options: Record<string, unknown>,
) => Promise<GeneratorCallback | void> | GeneratorCallback | void;

/** Loads the framework plugin at the workspace's Nx version, installing it if needed. */
export function loadAppGenerator(
  framework: Framework,
  plugin: string,
  nxVersion: string,
  workspaceRoot: string,
): AppGenerator {
  ensurePackage(plugin, nxVersion);
  // @nx/angular keeps its generators in a sub-path. The workspace's copy
  // first; else wherever ensurePackage put it.
  const id = framework === 'angular' ? `${plugin}/generators` : plugin;
  let path: string = id;
  try {
    path = require.resolve(id, { paths: [workspaceRoot] });
  } catch {
    // not in the workspace's node_modules
  }
  return (require(path) as { applicationGenerator: AppGenerator })
    .applicationGenerator;
}

/** The options for each framework's application generator. */
function appOptions(
  framework: Framework,
  w: WiringModule,
): Record<string, unknown> {
  const common = {
    directory: w.APP,
    name: w.PROJECT,
    e2eTestRunner: 'playwright',
    linter: 'eslint',
    style: 'css',
    skipFormat: true,
  };
  switch (framework) {
    case 'angular':
      return {
        ...common,
        unitTestRunner: 'vitest-angular',
        routing: true,
        standalone: true,
        strict: true,
      };
    case 'react':
      return {
        ...common,
        bundler: 'vite',
        unitTestRunner: 'vitest',
        routing: true,
      };
    case 'vue':
      return { ...common, unitTestRunner: 'vitest', routing: true };
    case 'next':
      return { ...common, unitTestRunner: 'vitest' };
  }
}

/** Files of the framework's welcome page and example test that the shell replaces. */
const REPLACED: Record<Framework, string[]> = {
  angular: ['src/app/nx-welcome.ts', 'src/app/app.css'],
  react: ['src/app/nx-welcome.tsx', 'src/app/app.module.css'],
  vue: [
    'src/app/NxWelcome.vue',
    'src/views/HomeView.vue',
    'src/views/AboutView.vue',
  ],
  next: [
    'src/app/page.module.css',
    'src/app/api/hello/route.ts',
    // Specs sit beside what they test (D31).
    'specs/index.spec.tsx',
  ],
};

interface KitInstallRecord {
  sets?: string[];
  redesignWeb?: { framework: Framework; state: string };
}

export async function redesignWebGenerator(
  tree: Tree,
  options: RedesignWebGeneratorSchema = {},
  load_: typeof loadAppGenerator = loadAppGenerator,
): Promise<GeneratorCallback> {
  const root = kitRoot();
  if (
    tree.exists('scripts/lib/kit-files.mjs') &&
    tree.exists('templates/capabilities-repo')
  )
    throw new Error(
      'this is the graph-rag kit itself, not a capabilities repo; run redesign-web in the capabilities workspace',
    );
  if (!tree.exists('kit-install.json'))
    throw new Error(
      'the graph-rag kit is not installed in this workspace: a person runs npx nx add @graph-rag-kit/nx first',
    );
  const w = await load<WiringModule>(root, 'scripts/lib/redesign-web.mjs');
  const env: NodeJS.ProcessEnv = {
    ...(tree.exists('.env') ? parseEnv(tree.read('.env', 'utf-8')!) : {}),
    ...process.env,
  };
  const record = readJson<KitInstallRecord>(tree, 'kit-install.json');
  const recorded = record.redesignWeb;
  const framework = (options.framework ??
    recorded?.framework ??
    env.REDESIGN_FRAMEWORK?.trim()) as Framework | undefined;
  if (!framework)
    throw new Error(
      'which framework? Set REDESIGN_FRAMEWORK in .env (angular, react, next or vue), or pass --framework',
    );
  if (!w.FRAMEWORKS.includes(framework))
    throw new Error(
      `REDESIGN_FRAMEWORK ${framework} is not supported; one of ${w.FRAMEWORKS.join(', ')} (Astro and Svelte are deferred, D30)`,
    );
  if (recorded && recorded.framework !== framework)
    throw new Error(
      `${w.APP} is a ${recorded.framework} app; to change framework, a person deletes ${w.APP} and ${w.E2E}, removes redesignWeb from kit-install.json and runs this again`,
    );
  if (recorded && options.state && options.state !== recorded.state)
    throw new Error(
      `${w.APP} was made with state ${recorded.state}, and its code depends on it; to change the state management, a person deletes ${w.APP} and ${w.E2E}, removes redesignWeb from kit-install.json and runs this again`,
    );
  if (
    recorded &&
    ((env.REDESIGN_FRAMEWORK?.trim() &&
      env.REDESIGN_FRAMEWORK.trim() !== recorded.framework) ||
      (env.REDESIGN_STATE?.trim() &&
        env.REDESIGN_STATE.trim() !== recorded.state))
  )
    logger.warn(
      `graph-rag kit: REDESIGN_FRAMEWORK and REDESIGN_STATE are read when the app is first made; ${w.APP} keeps ${recorded.framework} with state ${recorded.state} (kit-install.json)`,
    );
  const state = w.stateFor(
    framework,
    options.state ?? recorded?.state ?? env.REDESIGN_STATE,
  );
  const tasks: GeneratorCallback[] = [];

  const installed = tree.exists(`${w.APP}/project.json`);
  if (!installed) {
    if (!tree.exists('redesign/theme.css'))
      throw new Error(
        'redesign/theme.css is missing: the app is installed once the screen designs are normalized (npx --no kit-tools status says where the pipeline is)',
      );
    if (tree.exists(w.APP) || tree.exists(w.E2E))
      throw new Error(
        `${w.APP} or ${w.E2E} exists but is not the redesign app; move it away first`,
      );
    const nxVersion = workspaceNxVersion(tree);
    const plugin = w.NX_PLUGIN[framework];
    const generate = load_(framework, plugin, nxVersion, tree.root);
    const task = await generate(tree, appOptions(framework, w));
    if (task) tasks.push(task);
    // The framework plugin at exactly the workspace's Nx version.
    updateJson(
      tree,
      'package.json',
      (pkg: { devDependencies?: Record<string, string> }) => {
        pkg.devDependencies = { ...pkg.devDependencies, [plugin]: nxVersion };
        return pkg;
      },
    );
    writeShell(tree, root, w, framework, state, options.title);
  }
  writeWiring(tree, w, framework, state, env);
  // D36: the chat designs preview, which the shell's routes import. Later
  // runs of kit-tools chat-preview keep it in step with the designs.
  const preview = await load<PreviewModule>(
    root,
    'scripts/lib/chat-preview.mjs',
  );
  if (!installed || !tree.exists(`${w.APP}/${preview.PREVIEW_DIR}`))
    writePreview(tree, w, preview, framework);

  updateJson(tree, 'kit-install.json', (json: KitInstallRecord) => ({
    ...json,
    redesignWeb: { framework, state },
  }));
  if (options.skills !== false) {
    const installer = await load<InstallModule>(
      root,
      'scripts/install-skills.mjs',
    );
    const recorded = installer.recordedFrameworks(record.sets ?? []);
    for (const d of recorded.dropped)
      logger.warn(`graph-rag kit: no longer installing framework ${d}`);
    const frameworks = [...new Set([...recorded.frameworks, framework])];
    await initGenerator(tree, { frameworks: frameworks.join(',') });
  }
  tasks.push(() => installPackagesTask(tree));
  logger.info(
    installed
      ? `graph-rag kit: ${w.APP} (${framework}) wiring put back`
      : `graph-rag kit: ${w.APP} created (${framework}, state ${state})`,
  );
  return runTasksInSerial(...tasks, () => {
    if (!installed)
      logger.info(
        `Next: commit, push, then run npx --no kit-tools status. Check the app with npx nx run-many -t build lint test -p ${w.PROJECT} and npx nx run ${w.PROJECT}-e2e:e2e (once: npx playwright install chromium).`,
      );
  });
}

/** The workspace's Nx version, which the framework plugin must match. */
function workspaceNxVersion(tree: Tree): string {
  const pkg = readJson<{
    devDependencies?: Record<string, string>;
    dependencies?: Record<string, string>;
  }>(tree, 'package.json');
  const declared = pkg.devDependencies?.nx ?? pkg.dependencies?.nx;
  if (declared && /^\d+\.\d+\.\d+/.test(declared)) return declared;
  return (require('nx/package.json') as { version: string }).version;
}

/** The kit's wiring: written whole, or merged into the files the team owns. */
export function writeWiring(
  tree: Tree,
  w: WiringModule,
  framework: Framework,
  state: string,
  env: NodeJS.ProcessEnv,
): void {
  const at = (rel: string) => `${w.APP}/${rel}`;
  for (const f of w.ownedFiles(framework, state))
    tree.write(at(f.path), f.content);
  const style = at(w.styleEntry(framework));
  tree.write(
    style,
    w.withStyleHeader(
      tree.exists(style) ? tree.read(style, 'utf-8')! : '',
      framework,
    ),
  );
  const lint = at('eslint.config.mjs');
  if (!tree.exists(lint))
    throw new Error(`${lint} is missing; the app has no ESLint flat config`);
  tree.write(
    lint,
    w.withLintBlock(tree.read(lint, 'utf-8')!, framework, state),
  );
  if (framework === 'react' || framework === 'vue') {
    const vite = [at('vite.config.mts'), at('vite.config.ts')].find((p) =>
      tree.exists(p),
    );
    if (!vite) throw new Error(`${at('vite.config.mts')} is missing`);
    tree.write(vite, w.withVitePlugin(tree.read(vite, 'utf-8')!));
  }

  // Exact versions: the kit pins them, and ci compares.
  const want = w.packages(framework, state);
  updateJson(
    tree,
    'package.json',
    (pkg: {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    }) => {
      pkg.dependencies = { ...pkg.dependencies, ...want.dependencies };
      pkg.devDependencies = { ...pkg.devDependencies, ...want.devDependencies };
      for (const name of Object.keys(want.devDependencies))
        delete pkg.dependencies[name];
      for (const name of Object.keys(want.dependencies))
        delete pkg.devDependencies[name];
      return pkg;
    },
  );

  // The settings module is written before every target that reads it, from
  // the environment as Nx loads it (.env included). It is never committed.
  updateJson(
    tree,
    at('project.json'),
    (project: {
      targets?: Record<string, { dependsOn?: unknown[]; [k: string]: unknown }>;
    }) => {
      const targets = (project.targets ??= {});
      targets['redesign-env'] = { ...w.ENV_TARGET };
      // Setting dependsOn replaces what Nx infers, so the inferred list is
      // kept (preview, start and serve-static need the build).
      for (const name of w.ENV_TARGETS[framework]) {
        const target = (targets[name] ??= {});
        target.dependsOn = [
          ...new Set([
            ...((target.dependsOn as string[] | undefined) ?? []),
            ...w.inferredDependsOn(name),
            'redesign-env',
          ]),
        ];
      }
      // D32: the production build leaves the DevTools out.
      return w.withDevtoolsReplacement(project, framework, state);
    },
  );
  updateJson(tree, 'nx.json', (nxJson) => w.withEnvInputs(nxJson));
  const ignored = `${w.APP}/${w.ENV_MODULE}`;
  const ignore = tree.exists('.gitignore')
    ? tree.read('.gitignore', 'utf-8')!
    : '';
  if (!ignore.split('\n').some((l) => l.trim() === ignored))
    tree.write(
      '.gitignore',
      `${ignore.trimEnd()}${ignore ? '\n\n' : ''}# graph-rag kit: the redesign app's build-time settings\n${ignored}\n`,
    );
  // D36: formatters leave the generated API client alone, since ci compares
  // it byte for byte.
  const prettierIgnore = tree.exists('.prettierignore')
    ? tree.read('.prettierignore', 'utf-8')!
    : '';
  const withClient = w.withPrettierIgnore(prettierIgnore);
  if (withClient !== prettierIgnore) tree.write('.prettierignore', withClient);
  if (!tree.exists(at(w.ENV_MODULE)))
    tree.write(at(w.ENV_MODULE), w.envModule(env, framework));
}

/** The chat designs preview, from the normalized chat designs in the workspace. */
export function writePreview(
  tree: Tree,
  w: WiringModule,
  preview: PreviewModule,
  framework: Framework,
): void {
  const designs = preview.previewDesigns((rel) =>
    tree.exists(rel) && tree.isFile(rel) ? tree.read(rel, 'utf-8') : null,
  );
  for (const [rel, text] of preview.chatPreviewFiles(framework, designs))
    tree.write(`${w.APP}/${preview.PREVIEW_DIR}/${rel}`, text);
}

/** The app shell, over what the framework's generator wrote. */
function writeShell(
  tree: Tree,
  root: string,
  w: WiringModule,
  framework: Framework,
  state: string,
  title = 'Redesign sample',
): void {
  const templates = join(root, 'templates', 'redesign-web');
  // A string literal for the templates' code, written raw (<%- %>).
  const vars = { tmpl: '', titleLiteral: JSON.stringify(title), state };
  generateFiles(tree, join(templates, 'common', 'app'), w.APP, vars);
  generateFiles(tree, join(templates, framework, 'app'), w.APP, vars);
  generateFiles(tree, join(templates, 'common', 'e2e'), w.E2E, vars);
  for (const rel of REPLACED[framework])
    if (tree.exists(`${w.APP}/${rel}`)) tree.delete(`${w.APP}/${rel}`);
  if (tree.exists(`${w.E2E}/src/example.spec.ts`))
    tree.delete(`${w.E2E}/src/example.spec.ts`);
  // The framework's welcome styles go; the kit's imports are written next.
  tree.write(`${w.APP}/${w.styleEntry(framework)}`, '');
  if (framework === 'next') {
    const config = `${w.APP}/next.config.js`;
    if (tree.exists(config)) {
      const text = tree.read(config, 'utf-8')!;
      if (!text.includes('cacheComponents'))
        tree.write(
          config,
          text.replace(
            /const nextConfig = \{/,
            'const nextConfig = {\n  // D32: Server Components with "use cache".\n  cacheComponents: true,\n  // The smoke test reaches the dev server as 127.0.0.1, which Next.js\n  // otherwise refuses its scripts, so the page never hydrates.\n  allowedDevOrigins: [\'127.0.0.1\'],',
          ),
        );
    }
  }
  const playwright = [
    `${w.E2E}/playwright.config.mts`,
    `${w.E2E}/playwright.config.ts`,
  ].find((p) => tree.exists(p));
  if (!playwright) throw new Error(`${w.E2E} has no playwright.config.mts`);
  tree.write(playwright, bothThemes(tree.read(playwright, 'utf-8')!));
}

/** The Playwright config with one Chromium project per colour scheme. */
export function bothThemes(text: string): string {
  const start = text.search(/^\s*projects:\s*\[/m);
  const end = text.lastIndexOf('});');
  if (start === -1 || end === -1 || end < start)
    throw new Error(
      "the generated playwright.config has no projects list to replace; the framework plugin's output changed",
    );
  return `${text.slice(0, start)}
  // D36: the smoke test runs with the browser set to light and to dark.
  projects: [
    {
      name: 'light',
      use: { ...devices['Desktop Chrome'], colorScheme: 'light' },
    },
    {
      name: 'dark',
      use: { ...devices['Desktop Chrome'], colorScheme: 'dark' },
    },
  ],
${text.slice(end)}`;
}

export default redesignWebGenerator;
