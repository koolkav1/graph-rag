// Phase 6 tools beyond the invoicing example (which is Angular): the chat
// section of the config, and convention detection for another framework.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { configFromEnv } from './commands/setup.js';
import { stripComments } from './lib/chat.js';
import { detectConventions } from './lib/conventions.js';
import { toYaml } from './lib/io.js';
import { Paths } from './lib/paths.js';

const dirs: string[] = [];
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), 'kit-redesign-'));
  dirs.push(d);
  return d;
};
afterAll(() =>
  dirs.forEach((d) => rmSync(d, { recursive: true, force: true })),
);

const env = {
  SOURCE_REPO_1_URL: 'https://github.com/example-org/invoicing-api',
  SOURCE_REPO_1_ROLE: 'backend',
  SOURCE_REPO_2_URL: 'https://github.com/example-org/invoicing-web',
  SOURCE_REPO_2_ROLE: 'frontend',
  SNAPSHOTS: '1.0=main',
};

describe('config-from-env: the chat section (D28)', () => {
  it('points the chat at the frontend repo and the branch named in CHAT_TARGET_BRANCH', () => {
    expect(configFromEnv(env).chat).toBeUndefined();
    expect(
      configFromEnv({ ...env, CHAT_TARGET_BRANCH: 'develop' }).chat,
    ).toEqual({
      repo: 'invoicing-web',
      targetBranch: 'develop',
    });
    expect(() =>
      configFromEnv({
        ...env,
        CHAT_TARGET_BRANCH: 'develop',
        CHAT_FRONTEND_REPO: 'nope',
      }),
    ).toThrow(/CHAT_FRONTEND_REPO "nope" is not a repo id/);
  });
});

describe('detect-conventions on a React app', () => {
  it('reads the framework, version, state, styling and layout from package.json and the tree', () => {
    const repo = temp();
    const git = (...args: string[]) =>
      execFileSync('git', args, {
        cwd: repo,
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 'Dev',
          GIT_AUTHOR_EMAIL: 'dev@example.com',
          GIT_COMMITTER_NAME: 'Dev',
          GIT_COMMITTER_EMAIL: 'dev@example.com',
        },
      })
        .toString()
        .trim();
    git('init', '-q', '-b', 'main');
    writeFileSync(
      join(repo, 'package.json'),
      JSON.stringify(
        {
          dependencies: {
            react: '^19.1.0',
            '@tanstack/react-query': '^5.0.0',
          },
          devDependencies: { tailwindcss: '^4.1.0', vitest: '^4.0.0' },
        },
        null,
        2,
      ),
    );
    mkdirSync(join(repo, 'src'));
    writeFileSync(join(repo, 'src', 'App.tsx'), 'export function App() {}\n');
    writeFileSync(join(repo, 'src', 'index.css'), '@import "tailwindcss";\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'init');
    const commit = git('rev-parse', 'HEAD');

    const caps = temp();
    const config = configFromEnv(env);
    config.repos[1].checkout = repo;
    writeFileSync(join(caps, 'capabilities.config.yaml'), toYaml(config));
    mkdirSync(join(caps, 'snapshots', '1.0'), { recursive: true });
    writeFileSync(
      join(caps, 'snapshots', '1.0', 'manifest.json'),
      JSON.stringify({
        snapshot: '1.0',
        repos: {
          'invoicing-web': {
            url: env.SOURCE_REPO_2_URL,
            role: 'frontend',
            ref: 'main',
            commit,
          },
        },
        kit: { commit: null, tag: null },
      }),
    );
    const c = detectConventions(new Paths(caps), 'invoicing-web', '1.0');
    expect(c.framework).toMatchObject({ name: 'react', version: '19' });
    expect(c.packages.state).toEqual(['@tanstack/react-query']);
    expect(c.packages.styling).toEqual(['tailwindcss']);
    expect(c.packages.tests).toEqual(['vitest']);
    expect(c.styling).toEqual({ language: 'css', tailwind: '^4.1.0' });
    expect(c.language).toBe('typescript');
    expect(c.rules).toEqual([]);
    expect(c.layout).toMatchObject({
      app_dir: 'src',
      chat_dir: 'src/chat',
      mount: 'src/App.tsx',
    });
    expect(c.notes[0]).toMatch(/counted for Angular only so far/);
  });
});

/** Commit files into a new frontend repo and detect its conventions. */
function detectIn(files: Record<string, string>) {
  const repo = temp();
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: repo,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'Dev',
        GIT_AUTHOR_EMAIL: 'dev@example.com',
        GIT_COMMITTER_NAME: 'Dev',
        GIT_COMMITTER_EMAIL: 'dev@example.com',
      },
    })
      .toString()
      .trim();
  git('init', '-q', '-b', 'main');
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(repo, path, '..'), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
  git('add', '-A');
  git('commit', '-q', '-m', 'init');
  const commit = git('rev-parse', 'HEAD');
  const caps = temp();
  const config = configFromEnv(env);
  config.repos[1].checkout = repo;
  writeFileSync(join(caps, 'capabilities.config.yaml'), toYaml(config));
  mkdirSync(join(caps, 'snapshots', '1.0'), { recursive: true });
  writeFileSync(
    join(caps, 'snapshots', '1.0', 'manifest.json'),
    JSON.stringify({
      snapshot: '1.0',
      repos: {
        'invoicing-web': {
          url: env.SOURCE_REPO_2_URL,
          role: 'frontend',
          ref: 'main',
          commit,
        },
      },
      kit: { commit: null, tag: null },
    }),
  );
  return detectConventions(new Paths(caps), 'invoicing-web', '1.0');
}

const angularPkg = JSON.stringify({
  dependencies: { '@angular/core': '^21.0.0' },
});
const root = (selector = 'app-root', extra = '') =>
  `import { Component } from '@angular/core';\n@Component({ selector: '${selector}', ${extra}template: '' })\nexport class AppComponent {}\n`;

describe('detect-conventions on Angular layouts (review of build step 5b)', () => {
  it('keeps a sibling app out: apps/web never matches apps/web-admin', () => {
    const c = detectIn({
      'apps/web/package.json': angularPkg,
      'apps/web/src/app/app.component.ts': root(),
      'apps/web/src/environments/environment.ts':
        'export const environment = {};\n',
      'apps/web-admin/src/app/app.component.ts': root(),
      'apps/web-admin/src/environments/environment.ts':
        'export const environment = {};\n',
    });
    expect(c.layout.mount).toBe('apps/web/src/app/app.component.ts');
    expect(c.layout.environments).toEqual([
      'apps/web/src/environments/environment.ts',
    ]);
  });

  it("finds the app through angular.json's sourceRoot, and says which of several it chose", () => {
    const c = detectIn({
      'package.json': angularPkg,
      'angular.json': JSON.stringify({
        defaultProject: 'web',
        projects: {
          admin: {
            projectType: 'application',
            sourceRoot: 'projects/admin/src',
          },
          web: { projectType: 'application', sourceRoot: 'projects/web/src' },
          ui: { projectType: 'library', sourceRoot: 'projects/ui/src' },
        },
      }),
      'projects/admin/src/app/app.component.ts': root(),
      'projects/web/src/app/app.component.ts': root(),
    });
    expect(c.layout).toMatchObject({
      app_dir: 'projects/web/src/app',
      chat_dir: 'projects/web/src/app/chat',
      mount: 'projects/web/src/app/app.component.ts',
    });
    expect(c.notes.join('\n')).toContain(
      'angular.json has 2 applications (admin, web); the panel goes into web',
    );
  });

  it('lets an NgModule app wire the panel in through its root module', () => {
    const c = detectIn({
      'package.json': angularPkg,
      'src/app/app.component.ts': root(
        'app-root',
        "templateUrl: './app.component.html', ",
      ),
      'src/app/app.component.html': '<main></main>\n',
      'src/app/app.module.ts': 'export class AppModule {}\n',
    });
    expect(c.layout.config).toBe('src/app/app.module.ts');
  });
});

describe('check-chat reading code (review of build step 5b)', () => {
  it('blanks comments only, so code that shares a line with one, or starts with *, is still read', () => {
    expect(
      stripComments(
        [
          '<div',
          '  *ngIf="open()"',
          '<!-- a note --> <p *ngFor="let x of xs"></p>',
        ],
        'src/app/chat/chat.component.html',
      ),
    ).toEqual(['<div', '  *ngIf="open()"', '  <p *ngFor="let x of xs"></p>']);
    expect(
      stripComments(
        [
          "/* x */ import { marked } from 'marked';",
          "const url = 'https://example.com'; // a link",
          ' * a doc line',
          '/** start',
          ' * any: any',
          ' */ const y: any = 1;',
        ],
        'src/app/chat/chat.component.ts',
      ),
    ).toEqual([
      "  import { marked } from 'marked';",
      "const url = 'https://example.com'; ",
      ' * a doc line',
      '',
      '',
      '  const y: any = 1;',
    ]);
  });
});
