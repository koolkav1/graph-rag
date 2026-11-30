// The Stitch runner's edges, beyond the e2e: giving up, fatal errors and the
// prompt it sends. Route matching for "what does this screen do?".

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { Paths } from '@graph-rag-kit/tools/lib';
import { routeFits } from './retrieve.js';
import { classify, runStitch, type StitchApi, stitchPrompt } from './stitch.js';

const dirs: string[] = [];
afterAll(() =>
  dirs.forEach((d) => rmSync(d, { recursive: true, force: true })),
);

function repoWithBrief(): Paths {
  const root = mkdtempSync(join(tmpdir(), 'kit-stitch-'));
  dirs.push(root);
  mkdirSync(join(root, 'redesign', 'chat'), { recursive: true });
  writeFileSync(
    join(root, 'redesign', 'chat', 'brief.json'),
    JSON.stringify({
      subject: 'chat',
      snapshot: '1.0',
      repo: 'web',
      audiences: ['internal'],
      screens: [
        {
          key: 'chat-open',
          title: 'Open',
          state: 'open',
          audience: 'internal',
          outcome: null,
          device: 'DESKTOP',
          prompt:
            'A chat panel docked to the right of the page, open and empty.',
          shows: [],
          examples: [],
        },
      ],
      model: 'm',
    }),
  );
  return new Paths(root);
}

const api = (over: Partial<StitchApi>): StitchApi => ({
  createProject: async () => 'p',
  createDesignSystem: async () => 'd',
  generate: async () => {
    throw Object.assign(new Error('dropped'), { code: 'NETWORK_ERROR' });
  },
  screenIds: async () => [],
  screen: async (_p, id) => ({ screenId: id, htmlUrl: 'u', imageUrl: null }),
  download: async () => Buffer.from('<html></html>'),
  close: async () => undefined,
  ...over,
});

const options = {
  subject: 'chat',
  maxWaitMs: 0,
  callTimeoutMs: 1000,
  pollMs: 0,
  retries: 3,
  backoffMs: 0,
  sleep: async () => undefined,
};

describe('the Stitch runner', () => {
  it('classifies errors: stop on sign-in and validation, back off on rate limits, poll otherwise', () => {
    expect(classify({ code: 'AUTH_FAILED' })).toBe('fatal');
    expect(classify({ code: 'VALIDATION_ERROR' })).toBe('fatal');
    expect(classify({ code: 'RATE_LIMITED' })).toBe('rate');
    expect(classify({ code: 'NETWORK_ERROR' })).toBe('dropped');
    expect(classify(new Error('socket hang up'))).toBe('dropped');
  });

  it('gives up when a dropped screen never appears within the wait, and says so', async () => {
    const paths = repoWithBrief();
    const r = await runStitch(paths, api({}), options);
    expect(r.failed).toEqual(['chat-open']);
    const { readFileSync } = await import('node:fs');
    const record = JSON.parse(
      readFileSync(paths.stitchProject('chat'), 'utf8'),
    );
    expect(record.screens['chat-open']).toMatchObject({
      status: 'failed',
      error: 'dropped',
    });
  });

  it('treats a hung call as dropped and finds the screen by polling', async () => {
    const paths = repoWithBrief();
    let ids: string[] = [];
    const r = await runStitch(
      paths,
      api({
        generate: () => {
          ids = ['s-1'];
          return new Promise(() => undefined);
        },
        screenIds: async () => ids,
      }),
      { ...options, callTimeoutMs: 5, maxWaitMs: 60_000 },
    );
    expect(r.done).toEqual(['chat-open']);
  });

  it('sends DESIGN.md after the prompt when there is one', () => {
    expect(stitchPrompt(' Draw it. ', null)).toBe('Draw it.');
    expect(stitchPrompt('Draw it.', '# Design System')).toBe(
      'Draw it.\n\nFollow this design system exactly:\n\n# Design System',
    );
  });
});

describe('route matching for "what does this screen do?"', () => {
  const fits = (route: string, path: string) =>
    routeFits(route.split('/'), path.split('/'));
  it('fits concrete paths to parameters, and patterns to themselves', () => {
    expect(fits('invoices/:id/credit', 'invoices/42/credit')).toBe(true);
    expect(fits('invoices/:id/credit', 'invoices/:id/credit')).toBe(true);
    expect(fits('invoices/:id/credit', 'invoices/42')).toBe(false);
    expect(fits('invoices/:id', 'invoices/42/credit')).toBe(false);
    expect(fits('admin/**', 'admin/users/7')).toBe(true);
    expect(fits('invoices', 'payments')).toBe(false);
  });
});
