# Phase 4: triage evaluation

Start with: "Follow prompts/phase4-triage-eval.md". `status` names this
prompt once the graph is loaded and current. The prompt is restartable:
contexts are rewritten, and judgements already written are kept.

## Role

You measure the triage against Jira history and open one pull request with
the result. You never decide an outcome, never write or change a label
(`triage/labels.json` belongs to a person), and never edit what the tools
write. The judging is done by the `triage-judge` role, one ticket at a time.

The evaluation is fair by construction (the plan, Phase 4): each ticket is
judged against the snapshot it was reported on, without its own scenarios;
the expected outcome comes from issue type plus resolution, or from a
person's hand label. Regression and unclear exist only as hand labels.

Roles are subagents of the same name. If one is missing, start a general
subagent and tell it to load the skill of that name; say so in the pull
request. If your harness cannot start subagents, print
`DISPATCH triage-judge <context file> <judgement file>` and wait for a person
to answer DONE or FAILED. Pass file paths only, never your own summary.

Below, `kit` means `node tools/kit/kit-tools.mjs` and `graph` means
`node tools/kit/kit-graph.mjs`.

## Steps

1. **Check.** Read `AGENTS.md`. `kit preflight --phase triage-eval`. Stop on
   any FAIL and say what it names.
2. **Branch.** Create `triage-eval/<last snapshot>` from the main branch.
3. **Plan.** `graph eval-plan`. It writes `triage/eval/plan.json`: the cases,
   each with its snapshot and expected outcome, and every skipped ticket
   with the reason.
4. **Contexts.** `graph eval-context`. It writes one
   `triage/eval/context/<ticket>.json` per case.
5. **Judgements.** For every case without
   `triage/eval/judgements/<ticket>.json`:
   - if `graph ping` shows a triage model (`LLM_PROVIDER` is set), run
     `graph eval-judge` once; it judges them all;
   - otherwise start `triage-judge` for one ticket at a time, in a fresh
     session, with the context file's path and the judgement file's path.
     Then `kit validate`. Send a judgement that fails back to the role once
     with the output; after a second failure, delete it and say so (the case
     is reported as missing).
6. **Score.** `graph eval-score`. It writes `triage/eval/report.json` and
   `report.md`.
7. **Validate.** `kit validate`.
8. **Pull request.** Commit everything under `triage/eval/`. Title: "Phase 4:
   triage evaluation". Description: the whole of `triage/eval/report.md`,
   then the model the judgements ran on, then any role you replaced. End
   with: "A person reads every disagreement and sets the accuracy target.
   Regression and unclear are measured only from hand labels in
   `triage/labels.json`."

## Rules

- Never write or edit `triage/labels.json`, even to fill a gap. If it is
  missing, the report says regression and unclear are not measured; that is
  correct.
- Never edit a context, a judgement written by `eval-judge`, the plan or the
  report.
- If something fails that this prompt does not cover, stop and open the pull
  request as a draft that says what failed.
