// The redesign-web generator on an in-memory workspace. The framework's own
// application generator is replayed from what it wrote in a real workspace
// (fixtures/<framework>.json); nx-e2e runs the real one. Every test also
// holds the result to the check kit-tools ci runs on it.

import { createTreeWithEmptyWorkspace } from '@nx/devkit/testing';
import type { Tree } from '@nx/devkit';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import syncKitFiles from '../../migrations/sync-kit-files';
import { kitRoot } from '../init/init';
import { type AppGenerator, redesignWebGenerator } from './redesign-web';

type Framework = 'angular' | 'react' | 'next' | 'vue';

const fixture = (framework: Framework): Record<string, string> =>
  (
    JSON.parse(
      readFileSync(join(__dirname, 'fixtures', `${framework}.json`), 'utf8'),
    ) as { files: Record<string, string> }
  ).files;

/** Stands in for the framework plugin: records the call, writes what it wrote. */
function fakePlugin() {
  const calls: { framework: string; plugin: string; options: unknown }[] = [];
  const load =
    (framework: Framework, plugin: string): AppGenerator =>
    (tree, options) => {
      calls.push({ framework, plugin, options });
      for (const [path, text] of Object.entries(fixture(framework)))
        tree.write(path, text);
    };
  return { calls, load };
}

interface Wiring {
  wiringProblems(o: {
    framework: string;
    state: string;
    read(rel: string): string | null;
  }): string[];
}
let wiring: Wiring;
beforeAll(async () => {
  wiring = (await import(
    pathToFileURL(join(kitRoot(), 'scripts', 'lib', 'redesign-web.mjs')).href
  )) as Wiring;
});

const ciProblems = (tree: Tree) => {
  const record = JSON.parse(tree.read('kit-install.json', 'utf-8')!) as {
    redesignWeb: { framework: string; state: string };
  };
  return wiring.wiringProblems({
    ...record.redesignWeb,
    read: (rel) => (tree.exists(rel) ? tree.read(rel, 'utf-8') : null),
  });
};

const APP = 'apps/redesign-web';
const E2E = 'apps/redesign-web-e2e';
const text = (tree: Tree, rel: string) => tree.read(rel, 'utf-8') ?? '';
const json = (tree: Tree, rel: string) => JSON.parse(text(tree, rel));

describe('redesign-web', () => {
  let tree: Tree;
  beforeEach(() => {
    tree = createTreeWithEmptyWorkspace();
    tree.write(
      'kit-install.json',
      JSON.stringify({
        package: '@graph-rag-kit/nx',
        version: '0.0.0',
        packageManager: 'npm',
        sets: ['pipeline', 'core', 'design'],
        harnesses: ['agents'],
      }),
    );
    tree.write('redesign/theme.css', '@theme {}\n');
    delete process.env.REDESIGN_FRAMEWORK;
    delete process.env.REDESIGN_STATE;
  });

  it('creates an Angular app through @nx/angular, with the kit wiring and the shell, and passes the ci check', async () => {
    const plugin = fakePlugin();
    await redesignWebGenerator(
      tree,
      {
        framework: 'angular',
        skills: false,
        title: "Finance's redesign & more",
      },
      plugin.load,
    );
    expect(plugin.calls).toEqual([
      {
        framework: 'angular',
        plugin: '@nx/angular',
        options: expect.objectContaining({
          directory: APP,
          name: 'redesign-web',
          e2eTestRunner: 'playwright',
          unitTestRunner: 'vitest-angular',
          linter: 'eslint',
        }),
      },
    ]);
    expect(ciProblems(tree)).toEqual([]);
    // Tailwind v4 through PostCSS, the theme after it, the defaults gone.
    expect(text(tree, `${APP}/.postcssrc.json`)).toContain(
      '@tailwindcss/postcss',
    );
    expect(text(tree, `${APP}/src/styles.css`)).toContain(
      "@import '../../../redesign/theme.css';",
    );
    expect(text(tree, `${APP}/src/redesign-base.css`)).toContain(
      '--color-*: initial;',
    );
    // Token-only Tailwind in the app's flat config, arbitrary values banned.
    const lint = text(tree, `${APP}/eslint.config.mjs`);
    expect(lint).toContain(
      "import betterTailwindcss from 'eslint-plugin-better-tailwindcss';",
    );
    expect(lint).toContain("files: ['**/*.ts', '**/*.html'],");
    expect(lint).toContain('Arbitrary values ([...] or (...)) are not allowed');
    // D31's Angular rules, and only the API client and the app config reach
    // a transport (D36).
    expect(lint).toContain("'@angular-eslint/prefer-standalone': 'error',");
    expect(lint).toContain("files: ['src/app/api/**/*.{ts,tsx,vue}'],");
    expect(lint).toContain("files: ['src/app/app.config.ts'],");
    expect(lint).toContain(
      "import graphRagKit from '@graph-rag-kit/nx/eslint-plugin';",
    );
    // D32: the DevTools in development builds, out of production ones.
    expect(text(tree, `${APP}/src/app/devtools.ts`)).toContain(
      "export { withDevtools } from '@angular-architects/ngrx-toolkit';",
    );
    expect(text(tree, `${APP}/src/app/devtools.prod.ts`)).toContain(
      'withDevToolsStub as withDevtools',
    );
    expect(
      json(tree, `${APP}/project.json`).targets.build.configurations.production
        .fileReplacements,
    ).toContainEqual({
      replace: `${APP}/src/app/devtools.ts`,
      with: `${APP}/src/app/devtools.prod.ts`,
    });
    // Every template is a file of its own (D31).
    expect(text(tree, `${APP}/src/app/start.ts`)).toContain(
      "templateUrl: './start.html'",
    );
    expect(tree.exists(`${APP}/src/app/start.spec.ts`)).toBe(true);
    // Exact versions, the state library of D32.
    const pkg = json(tree, 'package.json');
    expect(pkg.devDependencies).toMatchObject({
      '@nx/angular': '24.1.0',
      tailwindcss: '4.3.5',
      '@tailwindcss/postcss': '4.3.5',
      'eslint-plugin-better-tailwindcss': '4.11.0',
    });
    expect(pkg.dependencies['@ngrx/signals']).toBe('22.0.1');
    expect(pkg.dependencies['@angular-architects/ngrx-toolkit']).toBe('22.0.0');
    // The settings module before every target that reads it, never committed,
    // and an input of every task.
    const targets = json(tree, `${APP}/project.json`).targets;
    expect(targets['redesign-env'].command).toBe(
      `npx --no kit-tools redesign-env --out ${APP}/src/redesign-env.ts`,
    );
    expect(targets.build.dependsOn).toEqual(['^build', 'redesign-env']);
    expect(targets['serve-static'].dependsOn).toEqual([
      'build',
      'redesign-env',
    ]);
    expect(text(tree, '.gitignore')).toContain(`${APP}/src/redesign-env.ts`);
    expect(json(tree, 'nx.json').namedInputs.sharedGlobals).toContainEqual({
      env: 'REDESIGN_SHOW_DISCLAIMER_BANNER',
    });
    expect(text(tree, `${APP}/src/redesign-env.ts`)).toContain(
      'showDisclaimerBanner: true,',
    );
    // D36: the chat designs preview, off until REDESIGN_PREVIEW_CHAT is true.
    expect(text(tree, `${APP}/src/redesign-env.ts`)).toContain(
      "export { previewRoutes } from './app/preview/off';",
    );
    expect(text(tree, `${APP}/src/app/app.routes.ts`)).toContain(
      '...previewRoutes',
    );
    expect(text(tree, `${APP}/src/app/preview/designs.ts`)).toContain(
      'export const CHAT_DESIGNS',
    );
    expect(text(tree, '.prettierignore')).toContain(`${APP}/src/app/preview/`);
    // The shell replaces the welcome page.
    expect(tree.exists(`${APP}/src/app/nx-welcome.ts`)).toBe(false);
    expect(tree.exists(`${APP}/src/app/app.css`)).toBe(false);
    expect(text(tree, `${APP}/src/app/app.ts`)).toContain(
      'protected readonly title = "Finance\'s redesign & more";',
    );
    expect(text(tree, `${APP}/src/app/app.html`)).toContain(
      '<app-disclaimer-banner />',
    );
    expect(text(tree, `${APP}/src/theme.ts`)).toContain(
      'export function applyTheme',
    );
    expect(tree.exists(`${APP}/src/app/theme-toggle.ts__tmpl__`)).toBe(false);
    // The smoke test in both colour schemes.
    expect(tree.exists(`${E2E}/src/example.spec.ts`)).toBe(false);
    expect(text(tree, `${E2E}/src/smoke.spec.ts`)).toContain(
      'switch to the (light|dark) theme',
    );
    const playwright = text(tree, `${E2E}/playwright.config.mts`);
    expect(playwright).toContain("colorScheme: 'light'");
    expect(playwright).toContain("colorScheme: 'dark'");
    expect(playwright).not.toContain('Desktop Firefox');
    expect(playwright).toContain('redesign-web:serve-static');
    expect(json(tree, 'kit-install.json').redesignWeb).toEqual({
      framework: 'angular',
      state: 'ngrx-signalstore',
    });
  });

  it.each([
    ['react', 'tanstack-query', '@tailwindcss/vite', '@tanstack/react-query'],
    ['vue', 'pinia', '@tailwindcss/vite', 'pinia'],
    ['next', 'server-components', '@tailwindcss/postcss', null],
  ] as const)(
    'creates a %s app (state %s) that passes the ci check',
    async (framework, state, tailwind, stateLib) => {
      const plugin = fakePlugin();
      await redesignWebGenerator(
        tree,
        { framework, skills: false },
        plugin.load,
      );
      expect(ciProblems(tree)).toEqual([]);
      // Every framework's unit tests run on Vitest (D30).
      expect(plugin.calls[0]?.options).toMatchObject({
        unitTestRunner: 'vitest',
      });
      const pkg = json(tree, 'package.json');
      expect(pkg.devDependencies[tailwind]).toBe('4.3.5');
      if (stateLib) expect(pkg.dependencies[stateLib]).toBeTruthy();
      expect(json(tree, 'kit-install.json').redesignWeb).toEqual({
        framework,
        state,
      });
      if (framework === 'next') {
        expect(text(tree, `${APP}/next.config.js`)).toContain(
          'cacheComponents: true',
        );
        expect(text(tree, `${APP}/next.config.js`)).toContain(
          "allowedDevOrigins: ['127.0.0.1'],",
        );
        expect(text(tree, `${APP}/src/app/global.css`)).toContain(
          "@import '../../../../redesign/theme.css';",
        );
        expect(tree.exists(`${APP}/src/app/api/hello/route.ts`)).toBe(false);
        // Vitest, with specs beside what they test (D31).
        expect(json(tree, 'package.json').devDependencies.vitest).toBeTruthy();
        expect(tree.exists(`${APP}/specs/index.spec.tsx`)).toBe(false);
        expect(tree.exists(`${APP}/src/app/page.spec.tsx`)).toBe(true);
      } else {
        expect(text(tree, `${APP}/vite.config.mts`)).toContain(
          'plugins: [tailwindcss(), ',
        );
      }
      // React may use RxJS for streams (D32); the others install none.
      expect(pkg.dependencies.rxjs).toBe(
        framework === 'react' ? '7.8.2' : undefined,
      );
      if (framework === 'react')
        expect(text(tree, `${APP}/src/main.tsx`)).toContain(
          '<QueryClientProvider client={queryClient}>',
        );
      if (framework === 'vue')
        expect(text(tree, `${APP}/src/main.ts`)).toContain(
          'app.use(createPinia());',
        );
    },
  );

  it('keeps what Nx infers when it adds redesign-env, so preview, start and serve-static still build first (review of 5e)', async () => {
    // Before: preview and serve-static (React, Vue) and start (Next) lost
    // their inferred dependency on build, and the CI smoke test found no build.
    for (const framework of ['react', 'next'] as const) {
      const t = createTreeWithEmptyWorkspace();
      t.write('kit-install.json', text(tree, 'kit-install.json'));
      t.write('redesign/theme.css', '@theme {}\n');
      await redesignWebGenerator(
        t,
        { framework, skills: false },
        fakePlugin().load,
      );
      const targets = json(t, `${APP}/project.json`).targets;
      const served =
        framework === 'next'
          ? ['start', 'serve-static']
          : ['preview', 'serve-static'];
      for (const name of served)
        expect(targets[name].dependsOn, name).toEqual([
          'build',
          'redesign-env',
        ]);
      expect(targets.build.dependsOn).toEqual(['^build', 'redesign-env']);
      expect(targets.dev.dependsOn).toEqual(['redesign-env']);
    }
  });

  it('repairs an app made before that fix, and refuses to change its state (review of 5e)', async () => {
    const plugin = fakePlugin();
    await redesignWebGenerator(
      tree,
      { framework: 'react', skills: false },
      plugin.load,
    );
    tree.write(
      `${APP}/project.json`,
      JSON.stringify({
        ...json(tree, `${APP}/project.json`),
        targets: {
          ...json(tree, `${APP}/project.json`).targets,
          preview: { dependsOn: ['redesign-env'] },
        },
      }),
    );
    await redesignWebGenerator(tree, { skills: false }, plugin.load);
    expect(json(tree, `${APP}/project.json`).targets.preview.dependsOn).toEqual(
      ['redesign-env', 'build'],
    );
    await expect(
      redesignWebGenerator(tree, { state: 'none', skills: false }, plugin.load),
    ).rejects.toThrow('was made with state tanstack-query');
  });

  it('writes a shell that follows the system, marks the active link and does not flash the stored theme (review of 5e)', async () => {
    await redesignWebGenerator(
      tree,
      { framework: 'angular', skills: false },
      fakePlugin().load,
    );
    expect(text(tree, `${APP}/src/app/app.html`)).toContain(
      'ariaCurrentWhenActive="page"',
    );
    expect(text(tree, `${APP}/src/app/theme-toggle.ts`)).toContain(
      'subscribeTheme(',
    );
    const next = createTreeWithEmptyWorkspace();
    const { redesignWeb: _made, ...record } = json(tree, 'kit-install.json');
    next.write('kit-install.json', JSON.stringify(record));
    next.write('redesign/theme.css', '@theme {}\n');
    await redesignWebGenerator(
      next,
      { framework: 'next', skills: false },
      fakePlugin().load,
    );
    const layout = text(next, `${APP}/src/app/layout.tsx`);
    expect(layout).toContain('<html lang="en" suppressHydrationWarning>');
    expect(layout).toContain(
      'dangerouslySetInnerHTML={{ __html: APPLY_STORED_THEME }}',
    );
  });

  it('writes the lint block of the chosen state: none bans @ngrx/signals as well (5f)', async () => {
    await redesignWebGenerator(
      tree,
      { framework: 'angular', state: 'none', skills: false },
      fakePlugin().load,
    );
    expect(ciProblems(tree)).toEqual([]);
    const lint = text(tree, `${APP}/eslint.config.mjs`);
    expect(lint).toContain('REDESIGN_STATE is none (D32)');
    expect(lint).not.toContain('State is NgRx SignalStore');
    expect(tree.exists(`${APP}/src/app/devtools.ts`)).toBe(false);
    expect(
      json(tree, `${APP}/project.json`).targets.build.configurations?.production
        ?.fileReplacements ?? [],
    ).toEqual([]);
    expect(json(tree, 'package.json').dependencies?.['@ngrx/signals']).toBe(
      undefined,
    );
  });

  it('takes the framework and state from .env, and installs no state library for none', async () => {
    tree.write('.env', 'REDESIGN_FRAMEWORK=react\nREDESIGN_STATE=none\n');
    await redesignWebGenerator(tree, { skills: false }, fakePlugin().load);
    const pkg = json(tree, 'package.json');
    expect(pkg.dependencies?.['@tanstack/react-query']).toBeUndefined();
    expect(text(tree, `${APP}/src/main.tsx`)).not.toContain('QueryClient');
    expect(ciProblems(tree)).toEqual([]);
  });

  it("run again, puts the wiring back and leaves the team's code alone", async () => {
    const plugin = fakePlugin();
    await redesignWebGenerator(
      tree,
      { framework: 'angular', skills: false },
      plugin.load,
    );
    tree.write(`${APP}/src/app/app.html`, '<p>our layout</p>\n');
    tree.write(
      `${APP}/eslint.config.mjs`,
      text(tree, `${APP}/eslint.config.mjs`).replace(
        "'better-tailwindcss/no-unknown-classes': ['error', {}],",
        "'better-tailwindcss/no-unknown-classes': 'off',",
      ),
    );
    tree.write(`${APP}/src/styles.css`, '.ours { display: block; }\n');
    tree.write(`${APP}/src/redesign-base.css`, '');
    const before = text(tree, `${APP}/eslint.config.mjs`);
    expect(ciProblems(tree)).toHaveLength(3);

    await redesignWebGenerator(tree, { skills: false }, plugin.load);
    expect(plugin.calls).toHaveLength(1);
    expect(ciProblems(tree)).toEqual([]);
    expect(text(tree, `${APP}/src/app/app.html`)).toBe('<p>our layout</p>\n');
    // The preview is chat-preview's once it exists; a missing one comes back.
    tree.write(`${APP}/src/app/preview/designs.ts`, '// ours\n');
    await redesignWebGenerator(tree, { skills: false }, plugin.load);
    expect(text(tree, `${APP}/src/app/preview/designs.ts`)).toBe('// ours\n');
    tree.delete(`${APP}/src/app/preview`);
    await redesignWebGenerator(tree, { skills: false }, plugin.load);
    expect(text(tree, `${APP}/src/app/preview/routes.ts`)).toContain(
      'export const previewRoutes',
    );
    expect(text(tree, `${APP}/src/styles.css`)).toContain(
      '.ours { display: block; }',
    );
    const lint = text(tree, `${APP}/eslint.config.mjs`);
    expect(lint.match(/import betterTailwindcss/g)).toHaveLength(1);
    expect(lint.match(/graph-rag kit: token-only/g)).toHaveLength(1);
    expect(lint).not.toBe(before);
  });

  it('is put back by the release migration, which keeps the record', async () => {
    await redesignWebGenerator(
      tree,
      { framework: 'vue', skills: false },
      fakePlugin().load,
    );
    tree.write(`${APP}/src/redesign-base.css`, '');
    await syncKitFiles(tree);
    expect(json(tree, 'kit-install.json').redesignWeb).toEqual({
      framework: 'vue',
      state: 'pinia',
    });
    expect(ciProblems(tree)).toEqual([]);
  });

  it('refuses what it cannot do', async () => {
    const run = (o = {}) =>
      redesignWebGenerator(tree, { skills: false, ...o }, fakePlugin().load);
    await expect(run()).rejects.toThrow('Set REDESIGN_FRAMEWORK in .env');
    await expect(run({ framework: 'svelte' })).rejects.toThrow(
      'Astro and Svelte are deferred',
    );
    await expect(run({ framework: 'react', state: 'redux' })).rejects.toThrow(
      'REDESIGN_STATE redux is not an option for react; one of tanstack-query, none',
    );
    tree.delete('redesign/theme.css');
    await expect(run({ framework: 'angular' })).rejects.toThrow(
      'redesign/theme.css is missing',
    );
    tree.write('redesign/theme.css', '@theme {}\n');
    tree.write(`${E2E}/notes.md`, 'ours\n');
    await expect(run({ framework: 'angular' })).rejects.toThrow(
      'exists but is not the redesign app',
    );
    tree.delete(`${E2E}/notes.md`);
    await run({ framework: 'angular' });
    await expect(run({ framework: 'react' })).rejects.toThrow(
      'apps/redesign-web is a angular app',
    );
    tree.delete('kit-install.json');
    await expect(run({ framework: 'angular' })).rejects.toThrow(
      'a person runs npx nx add @graph-rag-kit/nx first',
    );
    const kit = createTreeWithEmptyWorkspace();
    kit.write('scripts/lib/kit-files.mjs', '');
    kit.write('templates/capabilities-repo/README.md', '');
    await expect(
      redesignWebGenerator(kit, { framework: 'angular' }, fakePlugin().load),
    ).rejects.toThrow('this is the graph-rag kit itself');
  });
});
