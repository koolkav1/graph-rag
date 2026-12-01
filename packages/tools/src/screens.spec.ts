// Phase 7's deterministic parts: the ranking rule, the approval and its pull
// request rule, and one provisional theme across both design subjects.

import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { deciderRules } from './commands/checks.js';
import { normalizeSubject } from './lib/design.js';
import { Paths } from './lib/paths.js';
import {
  checkScreenDecisionPr,
  decisionProblems,
  rankingProblems,
  screenEvidenceHash,
} from './lib/screens.js';
import type { ScreenDecision, ScreenInputs } from './lib/types.js';
import { EXAMPLE } from './testing.js';

const RECORDED = join(EXAMPLE, 'recorded', 'redesign');

function job(
  key: string,
  [tickets, clients, entry_points]: [number, number, number],
): ScreenInputs['jobs'][number] {
  return {
    key,
    title: key,
    role: 'any',
    goal: `Do ${key}.`,
    capabilities: ['area.cap'],
    use_cases: [],
    tickets: Array.from({ length: tickets }, (_, i) => `INV-${i + 1}`),
    clients: Array.from({ length: clients }, (_, i) => `Client ${i + 1}`),
    entry_points: [],
    measures: { tickets, clients, entry_points },
  };
}

function inputsOf(jobs: ScreenInputs['jobs'], count = 2): ScreenInputs {
  const body = { snapshot: '1.1', count, jobs };
  return { ...body, evidence_hash: screenEvidenceHash(body) };
}

const ranking = (...jobs: [string, string?][]) => ({
  snapshot: '1.1',
  ranking: jobs.map(([j, reason]) => ({
    job: j,
    reason: reason ?? 'Ranked here on the numbers alone.',
  })),
  model: 'test',
});

describe('the screen ranking (D36)', () => {
  const inputs = inputsOf([
    job('big', [5, 2, 2]),
    job('small', [1, 1, 1]),
    job('tie', [1, 1, 1]),
  ]);

  it('accepts a ranking that follows the numbers, ties in any order', () => {
    expect(
      rankingProblems(inputs, ranking(['big'], ['tie'], ['small'])),
    ).toEqual([]);
  });

  it('lets a job go above one that beats it on every measure only when its reason names that job', () => {
    expect(
      rankingProblems(inputs, ranking(['small'], ['big'], ['tie'])),
    ).toEqual([
      '"small" (1 tickets, 1 clients, 1 entry points) is ranked above "big" (5 tickets, 2 clients, 2 entry points), which has as many or more of each; its reason must name big and say why',
    ]);
    expect(
      rankingProblems(
        inputs,
        ranking(
          ['small', 'Above big on purpose: every user reaches it.'],
          ['big'],
          ['tie'],
        ),
      ),
    ).toEqual([]);
  });

  it('counts a key as named only as a word of its own (review of build step 5d)', () => {
    const near = inputsOf([job('big', [5, 2, 2]), job('small', [1, 1, 1])]);
    expect(
      rankingProblems(
        near,
        ranking(['small', 'Above big-picture work on purpose.'], ['big']),
      ),
    ).toHaveLength(1);
    expect(
      rankingProblems(
        near,
        ranking(['small', 'Above big, on purpose.'], ['big']),
      ),
    ).toEqual([]);
  });

  it('ranks every job once, and only jobs in the inputs', () => {
    expect(
      rankingProblems(inputs, {
        ...ranking(['big'], ['big'], ['ghost']),
        snapshot: '1.0',
      }),
    ).toEqual([
      'the ranking is for 1.0, but the inputs are for 1.1',
      '"big" is ranked twice',
      'ranking names "ghost", which is not a job in the inputs',
      'job "small" is not ranked',
      'job "tie" is not ranked',
    ]);
  });

  it('binds the evidence hash to the facts, so a change in any job changes it', () => {
    const changed = inputsOf([
      job('big', [6, 2, 2]),
      job('small', [1, 1, 1]),
      job('tie', [1, 1, 1]),
    ]);
    expect(changed.evidence_hash).not.toBe(inputs.evidence_hash);
    expect(inputsOf(inputs.jobs).evidence_hash).toBe(inputs.evidence_hash);
  });

  it('refuses the screen key api, the API client folder of the redesign app (review of 5f)', () => {
    const withApi = inputsOf([job('api', [6, 2, 2]), job('small', [1, 1, 1])]);
    expect(
      decisionProblems(withApi, {
        screens: ['api', 'small'],
        by: 'pat-doe',
        date: '2026-04-06',
        note: null,
        evidence_hash: withApi.evidence_hash,
      }),
    ).toEqual([
      expect.stringContaining('the decision names "api", which is reserved'),
    ]);
  });

  it('takes a decision of exactly as many screens as the inputs ask, all of them jobs', () => {
    const d: ScreenDecision = {
      screens: ['big', 'ghost', 'tie'],
      by: 'pat-doe',
      date: '2026-04-06',
      note: null,
      evidence_hash: inputs.evidence_hash,
    };
    expect(decisionProblems(inputs, d)).toEqual([
      'the decision names "ghost", which is not a job in the inputs',
      'the decision names 3 screens; Phase 7 designs 2 (D36)',
    ]);
  });
});

describe('the approval pull request rule (D36)', () => {
  const FILE = 'redesign/screens/decision.json';
  function repo(decision: Partial<ScreenDecision> | null) {
    const root = mkdtempSync(join(tmpdir(), 'kit-screens-'));
    mkdirSync(join(root, 'redesign', 'screens'), { recursive: true });
    const inputs = inputsOf([job('a', [2, 1, 1]), job('b', [1, 1, 1])]);
    writeFileSync(
      join(root, 'redesign', 'screens', 'inputs.json'),
      JSON.stringify(inputs),
    );
    if (decision)
      writeFileSync(
        join(root, FILE),
        JSON.stringify({
          screens: ['b', 'a'],
          by: 'pat-doe',
          date: '2026-04-06',
          note: null,
          evidence_hash: inputs.evidence_hash,
          ...decision,
        }),
      );
    return root;
  }

  it('says nothing when the decision is not touched', () => {
    expect(
      checkScreenDecisionPr(repo(null), ['redesign/jobs/jobs.json']),
    ).toEqual([]);
  });

  it('accepts a decision on the evidence, signed by the pull request author', () => {
    expect(
      checkScreenDecisionPr(repo({}), [FILE], {
        author: 'pat-doe',
        deciders: ['pat-doe'],
      }),
    ).toEqual([]);
  });

  it('refuses a deletion, other changes beside it, other evidence and another signer', () => {
    expect(checkScreenDecisionPr(repo(null), [FILE])).toEqual([
      `${FILE} was deleted; the approval is a person's record, so a person changes it instead`,
    ]);
    const problems = checkScreenDecisionPr(
      repo({ evidence_hash: `sha256:${'1'.repeat(64)}` }),
      [FILE, 'redesign/jobs/jobs.json', 'snapshots/1.1/ledger.json'],
      { author: 'agent-bot', deciders: ['pat-doe'] },
    );
    expect(problems).toHaveLength(4);
    expect(problems[0]).toContain(
      'also changes redesign/jobs/jobs.json; a person approves',
    );
    expect(problems[1]).toContain(`names evidence sha256:${'1'.repeat(64)}`);
    expect(problems[2]).toContain(
      'is signed "pat-doe" but the pull request is by agent-bot',
    );
    expect(problems[3]).toContain(
      'agent-bot is not one of the screen deciders',
    );
  });

  it('reports an unreadable inputs.json instead of crashing (review of build step 5d)', () => {
    const root = repo({});
    writeFileSync(join(root, 'redesign', 'screens', 'inputs.json'), '{');
    const problems = checkScreenDecisionPr(root, [FILE]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(
      'redesign/screens/inputs.json is not valid JSON',
    );
  });

  it('checks a decision on the evidence names real jobs', () => {
    expect(checkScreenDecisionPr(repo({ screens: ['a'] }), [FILE])).toEqual([
      `${FILE}: the decision names 1 screens; Phase 7 designs 2 (D36)`,
    ]);
  });

  it('takes the screen deciders from SCREEN_DECIDERS, else ROADMAP_DECIDERS', () => {
    const opts = { author: 'pat-doe' };
    expect(
      deciderRules({ opts, env: { ROADMAP_DECIDERS: 'a, b' } }).screenDeciders,
    ).toEqual(['a', 'b']);
    expect(
      deciderRules({
        opts,
        env: { ROADMAP_DECIDERS: 'a', SCREEN_DECIDERS: 'c' },
      }),
    ).toEqual({ author: 'pat-doe', deciders: ['a'], screenDeciders: ['c'] });
  });
});

describe('one provisional theme for every design subject', () => {
  it('takes the provisional tokens from the chat and the screens alike, whichever is normalized', () => {
    const root = mkdtempSync(join(tmpdir(), 'kit-subjects-'));
    const paths = new Paths(root);
    for (const subject of ['chat', 'screens']) {
      mkdirSync(paths.subjectDir(subject), { recursive: true });
      cpSync(join(RECORDED, subject, 'brief.json'), paths.brief(subject));
    }
    const chatKey = 'chat-closed';
    mkdirSync(paths.designDir('chat', chatKey), { recursive: true });
    cpSync(
      join(RECORDED, 'chat', 'stitch', chatKey, 'source.html'),
      join(paths.designDir('chat', chatKey), 'source.html'),
    );
    // A screen with a colour the chat designs never use.
    const screen = readFileSync(
      join(RECORDED, 'screens', 'stitch', 'check-an-invoice', 'source.html'),
      'utf8',
    ).replace('text-red-700', 'text-emerald-600');
    mkdirSync(paths.designDir('screens', 'check-an-invoice'), {
      recursive: true,
    });
    writeFileSync(
      join(paths.designDir('screens', 'check-an-invoice'), 'source.html'),
      screen,
    );
    const of = (subject: string, keys: string[]) =>
      normalizeSubject(paths, {}, subject, keys, { write: false })
        .provisionalText;
    const chat = of('chat', [chatKey]);
    const screens = of('screens', ['check-an-invoice']);
    expect(chat).toBe(screens);
    expect(chat).toContain('#059669');
  });
});
