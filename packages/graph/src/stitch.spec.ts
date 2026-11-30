// The Stitch runner's edges, beyond the e2e: giving up, fatal errors and the
// prompt it sends. Route matching for "what does this screen do?".

import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { Paths } from '@graph-rag-kit/tools/lib';
import { routeFits } from './retrieve.js';
import {
  classify,
  MAY_STILL_APPEAR,
  runStitch,
  type StitchApi,
  stitchPrompt,
} from './stitch.js';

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

/** A brief with two client-free screens, a and b. */
function twoScreens(): Paths {
  const paths = repoWithBrief();
  const file = join(paths.root, 'redesign', 'chat', 'brief.json');
  const brief = JSON.parse(readFileSync(file, 'utf8'));
  const [one] = brief.screens;
  brief.screens = ['a', 'b'].map((key) => ({
    ...one,
    key,
    title: key,
    prompt: `Screen ${key}: a chat panel docked to the right, open and empty.`,
  }));
  writeFileSync(file, JSON.stringify(brief));
  return paths;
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
  it('classifies errors: stop on sign-in, fail on what the server refused, back off on rate limits, poll on drops', () => {
    expect(classify({ code: 'AUTH_FAILED' })).toBe('auth');
    expect(classify({ code: 'PERMISSION_DENIED' })).toBe('auth');
    expect(classify({ code: 'VALIDATION_ERROR' })).toBe('fatal');
    expect(
      classify({
        code: 'UNKNOWN_ERROR',
        message: 'Tool Call Failed: bad model',
      }),
    ).toBe('fatal');
    expect(
      classify({ code: 'UNKNOWN_ERROR', message: 'HTTP 503: unavailable' }),
    ).toBe('dropped');
    expect(classify({ code: 'RATE_LIMITED' })).toBe('rate');
    expect(classify({ code: 'NETWORK_ERROR' })).toBe('dropped');
    expect(classify(new Error('socket hang up'))).toBe('dropped');
  });

  it('gives up when a dropped screen never appears within the wait, and says so', async () => {
    const paths = repoWithBrief();
    const r = await runStitch(paths, api({}), options);
    expect(r.failed).toEqual(['chat-open']);
    const record = JSON.parse(
      readFileSync(paths.stitchProject('chat'), 'utf8'),
    );
    expect(record.screens['chat-open']).toMatchObject({
      status: 'failed',
      error: MAY_STILL_APPEAR,
    });
    expect(r.stopped).toContain('may still be generating');
  });

  it('stops the run after a timeout, so a late screen is never taken for the next one', async () => {
    const paths = twoScreens();
    let generated = 0;
    const r = await runStitch(
      paths,
      api({
        generate: async () => {
          generated++;
          throw Object.assign(new Error('dropped'), { code: 'NETWORK_ERROR' });
        },
      }),
      options,
    );
    expect(generated).toBe(1);
    expect(r.failed).toEqual(['a']);
    expect(r.stopped).toContain('a may still be generating');
    // Until the wait is over, a rerun refuses to start.
    await expect(
      runStitch(paths, api({}), { ...options, maxWaitMs: 3_600_000 }),
    ).rejects.toThrow('a timed out and may still be generating');
  });

  it('stops the whole run on a sign-in error, and fails only the screen the server refused', async () => {
    const auth = twoScreens();
    let calls = 0;
    const r = await runStitch(
      auth,
      api({
        generate: async () => {
          calls++;
          throw Object.assign(new Error('bad key'), { code: 'AUTH_FAILED' });
        },
      }),
      options,
    );
    expect(calls).toBe(1);
    expect(r.stopped).toBe('Stitch refused the sign-in');
    const refused = twoScreens();
    const r2 = await runStitch(
      refused,
      api({
        generate: async (_p, prompt) => {
          if (prompt.startsWith('Screen a'))
            throw Object.assign(new Error('Tool Call Failed: bad model'), {
              code: 'UNKNOWN_ERROR',
            });
          return { screenId: 'b-1', htmlUrl: 'u', imageUrl: null };
        },
      }),
      { ...options, maxWaitMs: 3_600_000 },
    );
    expect(r2.failed).toEqual(['a']);
    expect(r2.done).toEqual(['b']);
  });

  it('keeps a generated screen whose download failed, and fetches it on the rerun instead of generating it again', async () => {
    const paths = twoScreens();
    let generated = 0;
    let downloads = 0;
    const flaky = api({
      generate: async (_p, prompt) => {
        generated++;
        return {
          screenId: prompt.startsWith('Screen a') ? 'a-1' : 'b-1',
          htmlUrl: 'u',
          imageUrl: null,
        };
      },
      download: async () => {
        downloads++;
        if (downloads <= 3) throw new Error('download answered 503');
        return Buffer.from('<html></html>');
      },
    });
    const r = await runStitch(paths, flaky, options);
    expect(r.failed).toEqual(['a']);
    expect(r.done).toEqual(['b']);
    const r2 = await runStitch(paths, flaky, options);
    expect(r2.done).toEqual(['a']);
    expect(generated).toBe(2);
  });

  it('skips a screen a person exported from Claude Design, and sends no provisional DESIGN.md', async () => {
    const paths = twoScreens();
    mkdirSync(join(paths.root, 'redesign', 'inputs', 'claude-design', 'a'), {
      recursive: true,
    });
    writeFileSync(
      join(
        paths.root,
        'redesign',
        'inputs',
        'claude-design',
        'a',
        'index.html',
      ),
      '<html></html>',
    );
    writeFileSync(join(paths.root, 'redesign', 'DESIGN.md'), '# provisional');
    const prompts: string[] = [];
    const r = await runStitch(
      paths,
      api({
        generate: async (_p, prompt) => {
          prompts.push(prompt);
          return { screenId: 'b-1', htmlUrl: 'u', imageUrl: null };
        },
      }),
      options,
    );
    expect(r.skipped).toEqual(['a']);
    expect(r.done).toEqual(['b']);
    expect(prompts).toEqual([
      'Screen b: a chat panel docked to the right, open and empty.',
    ]);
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
