import type { TriageEvalReport } from '@graph-rag-kit/tools/lib';
import { evalMarkdown, jiraLabel } from './eval.js';

describe('labels from Jira', () => {
  it('maps issue type plus resolution, and skips what says nothing', () => {
    expect(jiraLabel({ type: 'Bug', resolution: 'Fixed' })).toEqual({
      label: 'bug',
    });
    expect(jiraLabel({ type: 'Story', resolution: 'Done' })).toEqual({
      label: 'feature_request',
    });
    expect(jiraLabel({ type: 'Bug', resolution: 'Not a Bug' })).toEqual({
      label: 'works_as_designed',
    });
    expect(
      jiraLabel({ type: 'Bug', resolution: 'Working as Intended' }),
    ).toEqual({
      label: 'works_as_designed',
    });
    expect(jiraLabel({ type: 'Bug', resolution: 'Duplicate' })).toEqual({
      skip: 'a Bug resolved "Duplicate" names no outcome',
    });
    expect(jiraLabel({ type: 'Task', resolution: 'Done' })).toEqual({
      skip: 'issue type "Task" names no outcome',
    });
    expect(jiraLabel({ type: 'Bug', resolution: null })).toEqual({
      skip: 'not resolved',
    });
  });
});

describe('the evaluation report', () => {
  it('lists every disagreement with what was dropped', () => {
    const outcome = {
      expected: 0,
      predicted: 0,
      correct: 0,
      precision: null,
      recall: null,
    };
    const report: TriageEvalReport = {
      cases: 2,
      scored: 1,
      accuracy: 0,
      labels: {
        bug: { ...outcome, expected: 1 },
        regression: outcome,
        feature_request: outcome,
        works_as_designed: outcome,
        unclear: { ...outcome, predicted: 1 },
      },
      confusion: Object.fromEntries(
        [
          'bug',
          'regression',
          'feature_request',
          'works_as_designed',
          'unclear',
        ].map((o) => [
          o,
          {
            bug: 0,
            regression: 0,
            feature_request: 0,
            works_as_designed: 0,
            unclear: o === 'bug' ? 1 : 0,
          },
        ]),
      ),
      results: [
        {
          ticket: 'INV-99',
          snapshot: '1.1',
          label: 'bug',
          label_source: 'jira',
          outcome: 'unclear',
          agree: false,
          reason: 'only scenarios read from the code apply',
          dropped: ['relation x: report_quote "y" is not in the report'],
          model: 'm',
        },
      ],
      missing: [{ ticket: 'INV-98', reason: 'no judgement yet' }],
      unmeasured: [
        'regression',
        'feature_request',
        'works_as_designed',
        'unclear',
      ],
    };
    const md = evalMarkdown(
      { cases: [], skipped: [{ ticket: 'INV-1', reason: 'not resolved' }] },
      report,
    );
    expect(md).toContain('1 of 2 cases scored; accuracy 0%');
    expect(md).toContain(
      '- **INV-99** (1.1): expected bug (jira), got unclear: only scenarios read from the code apply. Dropped: relation x: report_quote "y" is not in the report',
    );
    expect(md).toContain('| bug | 0 | 0 | 0 | 0 | 1 |');
    expect(md).toContain('- INV-98: no judgement yet');
    expect(md).toContain('- INV-1: not resolved');
  });
});
