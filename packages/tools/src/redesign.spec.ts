// Phase 6 tools beyond the invoicing example (which is Angular): the chat
// section of the config, and convention detection for another framework.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { configFromEnv } from './commands/setup.js';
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
