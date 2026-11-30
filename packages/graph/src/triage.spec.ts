import type {
  TriageCandidate,
  TriageContext,
  TriageJudgement,
} from '@graph-rag-kit/tools/lib';
import { classify, quoted } from './triage.js';

const cand = (
  version: string,
  over: Partial<TriageCandidate> = {},
): TriageCandidate => ({
  version,
  scenario_id: version.split('#')[0],
  capability: 'invoicing.locking',
  status: 'intended',
  title: 'Lock an invoice',
  steps: [
    'Given a user with the "Finance.Admin" role',
    'When the user locks an invoice by id',
    'Then the invoice status is set to "Locked"',
  ],
  snapshots: ['1.1'],
  current: true,
  score: 0.03,
  endpoint: 'POST api/invoices/{id}/lock',
  intent_ticket: 'INV-7',
  history: [],
  ...over,
});

const ctx = (
  report: string,
  candidates: TriageCandidate[],
  weak = false,
): TriageContext => ({
  report,
  snapshot: '1.1',
  audience: 'internal',
  exclude_ticket: null,
  candidates,
  similar_tickets: [],
  weak,
});

const judge = (
  kind: TriageJudgement['report_kind'],
  kindQuote: string,
  relations: TriageJudgement['relations'],
): TriageJudgement => ({
  report_kind: kind,
  kind_quote: kindQuote,
  relations,
  question: null,
  model: 'test',
});

const LOCK = 'a.lock.0001#aaa';

describe('triage rules', () => {
  it('bug: what happened contradicts an intended scenario', () => {
    const c = ctx(
      'Locking an invoice leaves its status Open. It should be Locked.',
      [cand(LOCK)],
    );
    const r = classify(
      c,
      judge('problem', 'leaves its status Open', [
        {
          version: LOCK,
          observed: 'contradicts',
          expected: 'agrees',
          report_quote: 'leaves its status Open',
          scenario_quote: 'status is set to "Locked"',
        },
      ]),
    );
    expect(r.outcome).toBe('bug');
    expect(r.scenarios.map((s) => s.version)).toEqual([LOCK]);
    expect(r.question).toBeNull();
  });

  it('works as designed: what happened is what was specified', () => {
    const c = ctx(
      'I locked an invoice mid-month and it locked. I expected locking only after month end.',
      [cand(LOCK)],
    );
    const r = classify(
      c,
      judge('problem', 'I expected locking only after month end', [
        {
          version: LOCK,
          observed: 'agrees',
          expected: 'contradicts',
          report_quote: 'it locked',
          scenario_quote: 'the user locks an invoice',
        },
      ]),
    );
    expect(r.outcome).toBe('works_as_designed');
  });

  it('regression: an earlier version did what was expected', () => {
    const now = cand('a.inv.0002#new', {
      status: 'observed',
      title: 'Look up a missing invoice',
      steps: ['Then the request fails with "No invoice with that id"'],
      history: [
        { snapshot: '1.0', change: 'introduced', tickets: [], untracked: [] },
        {
          snapshot: '1.1',
          change: 'changed',
          tickets: [],
          untracked: ['EP-0001'],
        },
      ],
    });
    const before = cand('a.inv.0002#old', {
      status: 'observed',
      title: 'Look up an invoice that does not exist',
      steps: ['Then the request fails with "Invoice not found"'],
      current: false,
      score: null,
      snapshots: ['1.0'],
    });
    const c = ctx(
      'A missing invoice now says "No invoice with that id". It used to say "Invoice not found".',
      [now, before],
    );
    const r = classify(
      c,
      judge('problem', 'It used to say', [
        {
          version: now.version,
          observed: 'agrees',
          expected: 'contradicts',
          report_quote: 'No invoice with that id',
          scenario_quote: 'No invoice with that id',
        },
        {
          version: before.version,
          observed: 'contradicts',
          expected: 'agrees',
          report_quote: 'Invoice not found',
          scenario_quote: 'Invoice not found',
        },
      ]),
    );
    expect(r.outcome).toBe('regression');
    expect(r.scenarios.map((s) => s.version)).toEqual([
      now.version,
      before.version,
    ]);
    expect(r.changes).toEqual([
      {
        snapshot: '1.1',
        change: 'changed',
        tickets: [],
        untracked: ['EP-0001'],
      },
    ]);
  });

  it('unclear: only scenarios read from the code apply, with a question back', () => {
    const v = cand('a.cn.0003#x', {
      status: 'observed',
      title: 'Reject a credit note above the invoice total',
      steps: [
        'Then the request is rejected with "Credit note exceeds invoice total"',
      ],
    });
    const c = ctx('A credit note larger than the invoice total was accepted.', [
      v,
    ]);
    const r = classify(
      c,
      judge('problem', 'was accepted', [
        {
          version: v.version,
          observed: 'contradicts',
          expected: 'agrees',
          report_quote: 'larger than the invoice total',
          scenario_quote: 'exceeds invoice total',
        },
      ]),
    );
    expect(r.outcome).toBe('unclear');
    expect(r.reason).toContain('only scenarios read from the code');
    expect(r.question).toMatch(/What did you do/);
  });

  it('feature request: a request nothing covers; works as designed when it exists already', () => {
    const c = ctx('Please let us export invoices to CSV.', [cand(LOCK)], true);
    expect(
      classify(c, judge('request', 'Please let us export', [])).outcome,
    ).toBe('feature_request');
    const exists = classify(
      ctx('Can admins lock an invoice by id?', [cand(LOCK)]),
      judge('request', 'Can admins lock', [
        {
          version: LOCK,
          observed: 'none',
          expected: 'agrees',
          report_quote: 'lock an invoice by id',
          scenario_quote: 'locks an invoice by id',
        },
      ]),
    );
    expect(exists.outcome).toBe('works_as_designed');
  });

  it('drops relations whose quotes are not in the report or the scenario, and never trusts an unknown version', () => {
    const c = ctx('Locking an invoice leaves its status Open.', [cand(LOCK)]);
    const r = classify(
      c,
      judge('problem', 'leaves its status Open', [
        {
          version: LOCK,
          observed: 'contradicts',
          expected: 'agrees',
          report_quote: 'the invoice was deleted',
          scenario_quote: 'status is set to "Locked"',
        },
        {
          version: 'made.up#1',
          observed: 'contradicts',
          expected: 'agrees',
          report_quote: 'leaves its status Open',
          scenario_quote: 'anything',
        },
      ]),
    );
    expect(r.outcome).toBe('unclear');
    expect(r.dropped).toEqual([
      `relation ${LOCK}: report_quote "the invoice was deleted" is not in the report`,
      'relation made.up#1: not a candidate in the context',
    ]);
  });

  it('is unclear when the judgement is malformed or misreads the report', () => {
    const c = ctx('Locking fails.', [cand(LOCK)]);
    expect(
      classify(c, { report_kind: 'problem' } as unknown as TriageJudgement)
        .outcome,
    ).toBe('unclear');
    const r = classify(c, judge('problem', 'invented words', []));
    expect(r.outcome).toBe('unclear');
    expect(r.dropped[0]).toContain('kind_quote');
  });

  it('matches quotes ignoring case and spacing, never shorter than 4 characters', () => {
    expect(quoted('No  Invoice\nwith', 'no invoice with that id')).toBe(true);
    expect(quoted('no', 'no invoice')).toBe(false);
  });
});
