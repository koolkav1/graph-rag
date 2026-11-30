// Optional (KIT_FRAMEWORK_TEST=1): the invented Angular frontend with the
// recorded chat panel and the kit's chat client, built for real with the
// Angular CLI under its strict settings. It installs packages from npm, so CI
// skips it, as it skips the real-Neo4j run (D38).

import { execFileSync } from 'node:child_process';
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { EXAMPLE } from './testing.js';

const enabled = process.env.KIT_FRAMEWORK_TEST === '1';
const dir = mkdtempSync(join(tmpdir(), 'kit-ng-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe.skipIf(!enabled)('the chat panel in a real Angular build', () => {
  it('builds with strict templates and strict TypeScript', () => {
    cpSync(join(EXAMPLE, 'repos', 'frontend', '1.1'), dir, { recursive: true });
    cpSync(join(EXAMPLE, 'recorded', 'redesign', 'chat', 'panel'), dir, {
      recursive: true,
    });
    cpSync(
      join(import.meta.dirname, 'chat', 'chat-client.ts'),
      join(dir, 'src', 'app', 'chat', 'chat-client.ts'),
    );
    // What `ng new` would also have written; the fixture leaves them out.
    writeFileSync(
      join(dir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          noImplicitOverride: true,
          noPropertyAccessFromIndexSignature: true,
          noImplicitReturns: true,
          noFallthroughCasesInSwitch: true,
          skipLibCheck: true,
          isolatedModules: true,
          target: 'ES2022',
          module: 'preserve',
        },
        angularCompilerOptions: {
          strictInjectionParameters: true,
          strictInputAccessModifiers: true,
          strictTemplates: true,
        },
      }),
    );
    writeFileSync(
      join(dir, 'tsconfig.app.json'),
      JSON.stringify({
        extends: './tsconfig.json',
        compilerOptions: { outDir: './out-tsc/app', types: [] },
        include: ['src/**/*.ts'],
      }),
    );
    writeFileSync(
      join(dir, 'src', 'index.html'),
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Invoicing</title><base href="/"></head><body><app-root></app-root></body></html>\n',
    );
    const angular = JSON.parse(readFileSync(join(dir, 'angular.json'), 'utf8'));
    angular.projects['invoicing-frontend'].architect.build.options.index =
      'src/index.html';
    writeFileSync(join(dir, 'angular.json'), JSON.stringify(angular));
    const run = (cmd: string, args: string[]) =>
      execFileSync(cmd, args, {
        cwd: dir,
        env: { ...process.env, NG_CLI_ANALYTICS: 'false' },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    run('npm', ['install', '--no-audit', '--no-fund', '--loglevel=error']);
    expect(run('npx', ['ng', 'build'])).toContain(
      'Application bundle generation complete',
    );
  }, 600_000);
});
