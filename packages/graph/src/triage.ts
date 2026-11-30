// Triage: the model only reads (the triage-judge skill writes a judgement:
// what the reporter saw and expected, against each candidate scenario, with
// exact quotes). This file decides. Quotes are checked against the report and
// the scenario text; a relation whose quote is not there is dropped. Then
// fixed rules give one of five outcomes, with the evidence for it.

import {
  type TriageCandidate,
  type TriageContext,
  type TriageJudgement,
  type TriageOutcome,
  validate,
} from '@graph-rag-kit/tools/lib';

export interface TriageResult {
  outcome: TriageOutcome;
  reason: string;
  /** What to ask the reporter (always set for unclear). */
  question: string | null;
  snapshot: string;
  /** The scenario versions the outcome rests on, newest first. */
  scenarios: {
    version: string;
    scenario_id: string;
    title: string;
    status: string;
    current: boolean;
    snapshots: string[];
    observed: string;
    expected: string;
  }[];
  /** How the scenarios behind a regression changed: tickets and untracked changes per snapshot. */
  changes: TriageCandidate['history'];
  similar_tickets: TriageContext['similar_tickets'];
  /** Judgement parts that failed a check and were ignored. */
  dropped: string[];
  model: string;
}

const MIN_QUOTE = 4;
const squash = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** A quote counts when it appears, ignoring case and runs of whitespace. */
export function quoted(quote: string, text: string): boolean {
  const q = squash(quote);
  return q.length >= MIN_QUOTE && squash(text).includes(q);
}

const scenarioText = (c: TriageCandidate) => [c.title, ...c.steps].join('\n');

const DEFAULT_QUESTION =
  'What did you do, what happened, and what did you expect to happen instead?';

/** Every check the judgement must pass; the problems are reported, never repaired. */
export function checkJudgement(
  context: TriageContext,
  judgement: TriageJudgement,
): { kept: TriageJudgement['relations']; dropped: string[]; kindOk: boolean } {
  const dropped: string[] = [];
  const byVersion = new Map(context.candidates.map((c) => [c.version, c]));
  const kindOk = quoted(judgement.kind_quote, context.report);
  if (!kindOk)
    dropped.push(`kind_quote "${judgement.kind_quote}" is not in the report`);
  const kept: TriageJudgement['relations'] = [];
  const seen = new Set<string>();
  for (const r of judgement.relations) {
    const c = byVersion.get(r.version);
    const where = `relation ${r.version}`;
    if (!c) dropped.push(`${where}: not a candidate in the context`);
    else if (seen.has(r.version)) dropped.push(`${where}: listed twice`);
    else if (r.observed === 'none' && r.expected === 'none') continue;
    else if (!quoted(r.report_quote, context.report))
      dropped.push(
        `${where}: report_quote "${r.report_quote}" is not in the report`,
      );
    else if (!quoted(r.scenario_quote, scenarioText(c)))
      dropped.push(
        `${where}: scenario_quote "${r.scenario_quote}" is not in the scenario`,
      );
    else kept.push(r);
    seen.add(r.version);
  }
  return { kept, dropped, kindOk };
}

/**
 * The outcome, by fixed rules, in this order:
 *  1. bug: an intended scenario says what the reporter expected, and what they saw contradicts it
 *  2. regression: the current version says what they saw, it contradicts what they expected,
 *     and an earlier version of the same scenario said what they expected
 *  3. works as designed: an intended scenario says what they saw (or, for a request or
 *     question, already does what is asked)
 *  4. feature request: a request no scenario covers, or one that asks to change an intended scenario
 *  5. unclear: only observed (code-derived) scenarios apply, nothing related was found, or the
 *     judgement did not check out
 */
export function classify(
  context: TriageContext,
  judgement: TriageJudgement,
): TriageResult {
  const problems = validate('triage-judgement', judgement);
  const base = {
    snapshot: context.snapshot,
    changes: [] as TriageResult['changes'],
    similar_tickets: context.similar_tickets,
    model: judgement?.model ?? 'unknown',
  };
  if (problems.length)
    return {
      ...base,
      outcome: 'unclear',
      reason: 'the judgement does not match its schema',
      question: DEFAULT_QUESTION,
      scenarios: [],
      dropped: problems,
    };
  const { kept, dropped, kindOk } = checkJudgement(context, judgement);
  const byVersion = new Map(context.candidates.map((c) => [c.version, c]));
  const rel = kept.map((r) => ({ r, c: byVersion.get(r.version)! }));
  const view = (xs: typeof rel) =>
    xs.map(({ r, c }) => ({
      version: c.version,
      scenario_id: c.scenario_id,
      title: c.title,
      status: c.status,
      current: c.current,
      snapshots: c.snapshots,
      observed: r.observed,
      expected: r.expected,
    }));
  const done = (
    outcome: TriageOutcome,
    reason: string,
    on: typeof rel,
    extra: Partial<TriageResult> = {},
  ): TriageResult => ({
    ...base,
    outcome,
    reason,
    question:
      outcome === 'unclear' ? judgement.question || DEFAULT_QUESTION : null,
    scenarios: view(on),
    dropped,
    ...extra,
  });

  if (!kindOk)
    return done(
      'unclear',
      "the judge's reading of the report did not check out",
      [],
    );

  const current = rel.filter((x) => x.c.current);
  const intended = current.filter((x) => x.c.status === 'intended');
  const kind = judgement.report_kind;

  if (kind === 'request') {
    const has = current.filter((x) => x.r.expected === 'agrees');
    if (has.length)
      return done(
        'works_as_designed',
        'the product already does what is asked',
        has,
      );
    const against = intended.filter((x) => x.r.expected === 'contradicts');
    if (against.length)
      return done(
        'feature_request',
        'asks to change behaviour a ticket specified',
        against,
      );
    return done(
      'feature_request',
      context.weak
        ? 'no scenario covers what is asked; nothing close was found'
        : 'no scenario covers what is asked',
      [],
    );
  }

  // Problems and questions.
  const bug = intended.filter(
    (x) => x.r.observed === 'contradicts' && x.r.expected !== 'contradicts',
  );
  if (bug.length)
    return done(
      'bug',
      'what happened contradicts a scenario a ticket specified',
      bug,
    );

  for (const now of current) {
    if (now.r.observed !== 'agrees' || now.r.expected !== 'contradicts')
      continue;
    const before = rel.filter(
      (x) =>
        !x.c.current &&
        x.c.scenario_id === now.c.scenario_id &&
        x.r.expected === 'agrees',
    );
    if (before.length)
      return done(
        'regression',
        'an earlier version did what the reporter expected; a later change altered it',
        [now, ...before],
        { changes: now.c.history.filter((h) => h.change !== 'introduced') },
      );
  }

  const designed = intended.filter(
    (x) =>
      (x.r.observed === 'agrees' && x.r.expected === 'contradicts') ||
      (kind === 'question' &&
        (x.r.observed === 'agrees' || x.r.expected === 'agrees')),
  );
  if (designed.length)
    return done(
      'works_as_designed',
      kind === 'question'
        ? 'a scenario a ticket specified answers the question'
        : 'what happened is what a ticket specified; the reporter expected otherwise',
      designed,
    );

  const observedOnly = current.filter((x) => x.c.status === 'observed');
  if (observedOnly.length)
    return done(
      'unclear',
      'only scenarios read from the code apply; nobody has stated whether this behaviour is intended',
      observedOnly,
    );
  return done(
    'unclear',
    context.weak
      ? 'no scenario is close to what is reported'
      : 'no retrieved scenario relates to what is reported',
    [],
  );
}
