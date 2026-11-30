// Triage evaluation against Jira history (Phase 4). Fair by construction:
//  - each ticket is judged against the snapshot it was reported on (its
//    Affects Version), with its own scenarios and later tickets left out;
//  - the expected outcome comes from issue type plus resolution, or from a
//    person's label in triage/labels.json (the only source for regression and
//    unclear, which Jira cannot express);
//  - tickets with no snapshot or no clear label are skipped, with the reason.
// A story with no Affects Version is judged against the snapshot before its
// fix version: the product as it was when the feature was asked for.

import { join } from 'node:path';
import {
  type Config,
  exists,
  fixVersionsOf,
  type Issue,
  loadableSnapshots,
  loadChecked,
  loadOptional,
  Paths,
  TRIAGE_OUTCOMES,
  type TriageContext,
  type TriageEvalPlan,
  type TriageEvalReport,
  type TriageJudgement,
  type TriageLabels,
  type TriageOutcome,
  UserError,
  writeJson,
  writeText,
} from '@graph-rag-kit/tools/lib';
import { judgeWithModel } from './judge.js';
import type { ChatModel } from './providers.js';
import type { Retriever } from './retrieve.js';
import { classify } from './triage.js';

export const evalPaths = (p: Paths) => {
  const dir = join(p.root, 'triage', 'eval');
  return {
    labels: join(p.root, 'triage', 'labels.json'),
    plan: join(dir, 'plan.json'),
    report: join(dir, 'report.json'),
    reportMd: join(dir, 'report.md'),
    context: (t: string) => join(dir, 'context', `${t}.json`),
    judgement: (t: string) => join(dir, 'judgements', `${t}.json`),
  };
};

export const DONE = /^(done|fixed|resolved|complete|completed|implemented)$/i;
export const AS_DESIGNED =
  /(works as designed|working as (designed|intended)|as designed|by design|not a bug)/i;
export const BUG = /^(bug|defect|incident|problem)$/i;
export const FEATURE =
  /^(story|user story|improvement|new feature|feature|feature request|enhancement|epic)$/i;

/** The outcome Jira records for a ticket, or why it records none. */
export function jiraLabel(
  i: Pick<Issue, 'type' | 'resolution'>,
): { label: TriageOutcome } | { skip: string } {
  if (!i.resolution) return { skip: 'not resolved' };
  if (AS_DESIGNED.test(i.resolution)) return { label: 'works_as_designed' };
  if (BUG.test(i.type))
    return DONE.test(i.resolution)
      ? { label: 'bug' }
      : { skip: `a ${i.type} resolved "${i.resolution}" names no outcome` };
  if (FEATURE.test(i.type))
    return DONE.test(i.resolution)
      ? { label: 'feature_request' }
      : { skip: `a ${i.type} resolved "${i.resolution}" names no outcome` };
  return { skip: `issue type "${i.type}" names no outcome` };
}

const byKey = (a: string, b: string) =>
  a.localeCompare(b, 'en', { numeric: true });

export function evalPlan(paths: Paths, config: Config): TriageEvalPlan {
  const issues =
    loadOptional<{ issues: Issue[] }>(paths.issues, 'issues')?.issues ?? [];
  if (!issues.length)
    throw new UserError('jira/issues.json has no issues to evaluate against');
  const labels = new Map(
    (
      loadOptional<TriageLabels>(evalPaths(paths).labels, 'triage-labels')
        ?.labels ?? []
    ).map((l) => [l.ticket, l]),
  );
  const loadable = loadableSnapshots(paths, config);
  const order = config.snapshots.map((s) => s.label);
  const mapped = (versions: string[]) =>
    order.filter((l) =>
      fixVersionsOf(config, l).some((v) => versions.includes(v)),
    );
  const plan: TriageEvalPlan = { cases: [], skipped: [] };
  for (const i of [...issues].sort((a, b) => byKey(a.key, b.key))) {
    const hand = labels.get(i.key);
    const fromJira = jiraLabel(i);
    const label = hand?.label ?? ('label' in fromJira ? fromJira.label : null);
    if (!label) {
      plan.skipped.push({
        ticket: i.key,
        reason: 'skip' in fromJira ? fromJira.skip : 'no label',
      });
      continue;
    }
    let snapshot = hand?.snapshot ?? mapped(i.affects_versions)[0] ?? null;
    let why = hand
      ? `hand label${hand.note ? `: ${hand.note}` : ''}`
      : `${i.type} resolved ${i.resolution}`;
    if (!snapshot && label === 'feature_request') {
      const fixed = mapped(i.fix_versions)[0];
      const before = fixed ? order[order.indexOf(fixed) - 1] : undefined;
      if (before) {
        snapshot = before;
        why += `; judged against ${before}, before its fix version ${fixed}`;
      }
    }
    if (!snapshot) {
      plan.skipped.push({
        ticket: i.key,
        reason: 'no Affects Version names a snapshot',
      });
      continue;
    }
    if (!loadable.includes(snapshot)) {
      plan.skipped.push({
        ticket: i.key,
        reason: `snapshot ${snapshot} is not loaded`,
      });
      continue;
    }
    plan.cases.push({
      ticket: i.key,
      snapshot,
      label,
      label_source: hand ? 'hand' : 'jira',
      why,
      report: [i.summary, i.description].filter((s) => s.trim()).join('\n\n'),
      created: i.created,
    });
  }
  writeJson(evalPaths(paths).plan, plan);
  return plan;
}

const loadPlan = (paths: Paths) =>
  loadChecked<TriageEvalPlan>(evalPaths(paths).plan, 'triage-eval-plan');

/** The context of every case, as the judge will read it. */
export async function evalContexts(
  paths: Paths,
  retriever: Retriever,
): Promise<number> {
  const plan = loadPlan(paths);
  for (const c of plan.cases) {
    const context = await retriever.triageContext(c.report, {
      snapshot: c.snapshot,
      excludeTicket: c.ticket,
      before: c.created,
    });
    writeJson(evalPaths(paths).context(c.ticket), context);
  }
  return plan.cases.length;
}

/** Judgements by the configured model, for cases that have none yet. */
export async function evalJudge(
  paths: Paths,
  chat: ChatModel,
  skill: string,
  o: { force?: boolean; log?: (s: string) => void } = {},
): Promise<number> {
  const plan = loadPlan(paths);
  let n = 0;
  for (const c of plan.cases) {
    const out = evalPaths(paths).judgement(c.ticket);
    if (exists(out) && !o.force) continue;
    const context = loadChecked<TriageContext>(
      evalPaths(paths).context(c.ticket),
      'triage-context',
    );
    writeJson(out, await judgeWithModel(chat, skill, context));
    o.log?.(`${c.ticket}: judged`);
    n++;
  }
  return n;
}

const ratio = (a: number, b: number) =>
  b ? Math.round((a / b) * 1000) / 1000 : null;

export function evalScore(paths: Paths): TriageEvalReport {
  const plan = loadPlan(paths);
  const report: TriageEvalReport = {
    cases: plan.cases.length,
    scored: 0,
    accuracy: null,
    labels: {},
    confusion: {},
    results: [],
    missing: [],
    unmeasured: [],
  };
  for (const c of plan.cases) {
    const p = evalPaths(paths);
    if (!exists(p.context(c.ticket))) {
      report.missing.push({
        ticket: c.ticket,
        reason: 'no context; run eval-context',
      });
      continue;
    }
    if (!exists(p.judgement(c.ticket))) {
      report.missing.push({ ticket: c.ticket, reason: 'no judgement yet' });
      continue;
    }
    const context = loadChecked<TriageContext>(
      p.context(c.ticket),
      'triage-context',
    );
    const judgement = loadChecked<TriageJudgement>(
      p.judgement(c.ticket),
      'triage-judgement',
    );
    const r = classify(context, judgement);
    report.results.push({
      ticket: c.ticket,
      snapshot: c.snapshot,
      label: c.label,
      label_source: c.label_source,
      outcome: r.outcome,
      agree: r.outcome === c.label,
      reason: r.reason,
      dropped: r.dropped,
      model: r.model,
    });
  }
  report.scored = report.results.length;
  const correct = report.results.filter((r) => r.agree).length;
  report.accuracy = ratio(correct, report.scored);
  for (const o of TRIAGE_OUTCOMES) {
    const expected = report.results.filter((r) => r.label === o);
    const predicted = report.results.filter((r) => r.outcome === o);
    const right = expected.filter((r) => r.agree).length;
    report.labels[o] = {
      expected: expected.length,
      predicted: predicted.length,
      correct: right,
      precision: ratio(right, predicted.length),
      recall: ratio(right, expected.length),
    };
    if (!expected.length) report.unmeasured.push(o);
    report.confusion[o] = Object.fromEntries(
      TRIAGE_OUTCOMES.map((p) => [
        p,
        expected.filter((r) => r.outcome === p).length,
      ]),
    );
  }
  writeJson(evalPaths(paths).report, report);
  writeText(evalPaths(paths).reportMd, evalMarkdown(plan, report));
  return report;
}

const pct = (x: number | null) =>
  x == null ? 'n/a' : `${Math.round(x * 100)}%`;
const name = (o: string) => o.replaceAll('_', ' ');

export function evalMarkdown(
  plan: TriageEvalPlan,
  r: TriageEvalReport,
): string {
  const lines = [
    '# Triage evaluation',
    '',
    '<!-- Written by kit-graph eval-score. Do not edit: change the labels or judgements and score again. -->',
    '',
    `${r.scored} of ${r.cases} cases scored; accuracy ${pct(r.accuracy)}. ` +
      `${plan.skipped.length} tickets skipped, ${r.missing.length} cases missing a judgement.`,
    '',
    'The accuracy target is set after this first run (plan, Phase 4). Read every disagreement below: some will be Jira mislabels.',
    '',
    '| Outcome | Expected | Predicted | Correct | Precision | Recall |',
    '| --- | --- | --- | --- | --- | --- |',
    ...TRIAGE_OUTCOMES.map((o) => {
      const l = r.labels[o];
      return `| ${name(o)} | ${l.expected} | ${l.predicted} | ${l.correct} | ${pct(l.precision)} | ${pct(l.recall)} |`;
    }),
    '',
  ];
  if (r.unmeasured.length)
    lines.push(
      `Not measured (no case has this label): ${r.unmeasured.map(name).join(', ')}. ` +
        'Regression and unclear come only from hand labels in triage/labels.json.',
      '',
    );
  lines.push(
    '## Confusion matrix',
    '',
    `| Expected \\ predicted | ${TRIAGE_OUTCOMES.map(name).join(' | ')} |`,
    `| --- | ${TRIAGE_OUTCOMES.map(() => '---').join(' | ')} |`,
    ...TRIAGE_OUTCOMES.map(
      (o) =>
        `| ${name(o)} | ${TRIAGE_OUTCOMES.map((p) => r.confusion[o][p]).join(' | ')} |`,
    ),
    '',
  );
  const disagree = r.results.filter((x) => !x.agree);
  lines.push('## Disagreements', '');
  if (!disagree.length) lines.push('None.', '');
  for (const d of disagree) {
    lines.push(
      `- **${d.ticket}** (${d.snapshot}): expected ${name(d.label)} (${d.label_source}), got ${name(d.outcome)}: ${d.reason}` +
        (d.dropped.length ? `. Dropped: ${d.dropped.join('; ')}` : ''),
    );
  }
  if (disagree.length) lines.push('');
  if (r.missing.length) {
    lines.push('## Missing', '');
    for (const m of r.missing) lines.push(`- ${m.ticket}: ${m.reason}`);
    lines.push('');
  }
  if (plan.skipped.length) {
    lines.push('## Skipped tickets', '');
    for (const s of plan.skipped) lines.push(`- ${s.ticket}: ${s.reason}`);
    lines.push('');
  }
  return lines.join('\n');
}
