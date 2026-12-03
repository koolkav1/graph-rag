// Phase 7's conversion check (D36, build step 5g): how it reads acceptance
// tests and where each framework's screen enters. The graph package's
// end-to-end test runs the whole check on the example.

import { describe, expect, it } from 'vitest';
import { screenEntry } from './lib/conversion.js';
import { skipMarkers, specTests } from './lib/spec-scan.js';
import { decisionProblems, RESERVED_SCREEN_KEYS } from './lib/screens.js';
import type { ScreenInputs } from './lib/types.js';

describe('acceptance tests as check-conversion reads them', () => {
  it('finds each test with its code, and nothing in comments or strings', () => {
    const tests = specTests(`import { expect, test } from '@playwright/test';
// test('ignored: in a comment', () => {});  Given the /api/* calls answer
/* test('ignored: in a block', () => {}); */
const route = '**/api/*';
const pattern = /test\('no'\)/;
test('a.b.c1: Pay 1 // 2 invoices', async ({ page }) => {
  await mockApi(page, []);
  await page.goto('/screen');
  expect(1).toBe(1);
});
function helper() {
  return mockApi;
}
test.describe('grouped', () => {
  test.skip("a.b.c2: It's second", async () => {});
});
/** later */
test(\`a.b.c3: Third\`, async () => {
  expect(/x/.test('y')).toBe(false);
});
test(\`a.b.\${1}\`, async () => {});
`);
    expect(tests.map((t) => t.title)).toEqual(
      [
        'a.b.c1: Pay 1 // 2 invoices',
        'grouped',
        "a.b.c2: It's second",
        'a.b.c3: Third',
        null,
      ].filter((t) => t !== 'grouped'),
    );
    expect(tests[0]!.body).toContain('mockApi(page');
    // Code between two tests belongs to neither.
    expect(tests[0]!.body).not.toContain('helper');
    expect(tests[1]!.modifier).toBe('skip');
    expect(tests[2]!.body).toContain(".test('y')");
  });

  it('names every way a spec keeps a test from running', () => {
    expect(skipMarkers("test('a', () => {});\n")).toEqual([]);
    for (const code of [
      "test.describe.skip('g', () => {});",
      'test.beforeEach(() => test.skip());',
      "test('a', () => { test.skip(true, 'not yet'); });",
      "test('a', () => { test.fail(); });",
      "test('a', ({}, testInfo) => { testInfo.skip(); });",
      'const it = test.extend({});',
      "import { test as base } from '@playwright/test'; const test = base;",
      "test.describe.configure({ mode: 'serial' });",
    ])
      expect(skipMarkers(code), code).not.toEqual([]);
  });

  it('knows where each framework enters a screen', () => {
    expect(screenEntry('angular', 'close-the-month')).toBe(
      'src/app/close-the-month/close-the-month.ts',
    );
    expect(screenEntry('react', 'close-the-month')).toBe(
      'src/app/close-the-month/close-the-month.tsx',
    );
    expect(screenEntry('next', 'close-the-month')).toBe(
      'src/app/close-the-month/page.tsx',
    );
    expect(screenEntry('vue', 'close-the-month')).toBe(
      'src/app/close-the-month/CloseTheMonthView.vue',
    );
  });

  it('refuses a screen key the app keeps for itself', () => {
    const keys = [...RESERVED_SCREEN_KEYS.keys(), 'smoke'];
    const inputs = {
      count: keys.length,
      jobs: keys.map((key) => ({ key })),
    } as unknown as ScreenInputs;
    const problems = decisionProblems(inputs, {
      screens: keys,
      by: 'person',
      date: '2026-12-02',
      note: null,
      evidence_hash: 'sha256:0',
    });
    expect(RESERVED_SCREEN_KEYS.has('preview')).toBe(true);
    for (const key of keys)
      expect(problems.join('\n')).toContain(
        `the decision names "${key}", which is reserved`,
      );
  });
});

describe('committed env files (review of 5g)', () => {
  it('names every file Nx would read into a task, but .env.example', async () => {
    const { mkdtempSync, mkdirSync, writeFileSync, rmSync } =
      await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { execFileSync } = await import('node:child_process');
    const { envFileProblems } = await import('./commands/flow.js');
    const root = mkdtempSync(join(tmpdir(), 'kit-env-files-'));
    try {
      const git = (...args: string[]) =>
        execFileSync('git', args, { cwd: root, stdio: 'ignore' });
      git('init', '-q');
      mkdirSync(join(root, 'apps/redesign-web-e2e'), { recursive: true });
      for (const f of [
        '.env.example',
        'apps/redesign-web-e2e/.e2e.env',
        'apps/redesign-web/.local.env',
        '.env.production',
        'README.md',
      ]) {
        mkdirSync(join(root, f, '..'), { recursive: true });
        writeFileSync(join(root, f), 'X=1\n');
      }
      git('add', '-A');
      expect(envFileProblems(root).map((p) => p.split(' ')[0])).toEqual([
        '.env.production',
        'apps/redesign-web-e2e/.e2e.env',
        'apps/redesign-web/.local.env',
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
