// Phase 7's conversion check (D36, build step 5g): how it reads acceptance
// tests and where each framework's screen enters. The graph package's
// end-to-end test runs the whole check on the example.

import { describe, expect, it } from 'vitest';
import { acceptanceTests, screenEntry } from './lib/conversion.js';
import { decisionProblems, RESERVED_SCREEN_KEYS } from './lib/screens.js';
import type { ScreenInputs } from './lib/types.js';

describe('acceptance tests as check-conversion reads them', () => {
  it('finds each test with its body, and ignores commented-out ones', () => {
    const tests =
      acceptanceTests(`import { expect, test } from '@playwright/test';
// test('ignored: in a comment', () => {});
/* test('ignored: in a block', () => {}); */
test('a.b.c1: First', async ({ page }) => {
  await mockApi(page, []);
  await page.goto('/screen');
  expect(1).toBe(1);
});
test.describe('grouped', () => {
  test.skip("a.b.c2: It's second", async () => {});
});
test(\`a.b.c3: Third\`, async () => {});
`);
    expect(tests.map((t) => t.title)).toEqual([
      'a.b.c1: First',
      "a.b.c2: It's second",
      'a.b.c3: Third',
    ]);
    expect(tests[0]!.body).toContain('mockApi(page');
    expect(tests[0]!.body).not.toContain('c2');
    expect(tests[1]!.body.startsWith('test.skip(')).toBe(true);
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
    const inputs = {
      count: 3,
      jobs: ['api', 'ui', 'mock-api'].map((key) => ({ key })),
    } as unknown as ScreenInputs;
    const problems = decisionProblems(inputs, {
      screens: ['api', 'ui', 'mock-api'],
      by: 'person',
      date: '2026-12-02',
      note: null,
      evidence_hash: 'sha256:0',
    });
    for (const key of RESERVED_SCREEN_KEYS.keys())
      expect(problems.join('\n')).toContain(
        `the decision names "${key}", which is reserved`,
      );
  });
});
