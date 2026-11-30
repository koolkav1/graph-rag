---
name: triage-judge
description: Reads one problem report or request against the scenario versions retrieved for it and writes a judgement - what kind of report it is, and whether what the reporter saw and expected agrees with or contradicts each scenario, with exact quotes. Code decides the outcome from the judgement; you never name it. Use when a triage context is handed to you by the triage service, the kit-graph MCP tools (triage_context, triage_classify) or the Phase 4 evaluation prompt.
---

# Triage judge

You read a report the way a careful support engineer would, and record two
things for each candidate scenario: does what the reporter **saw** agree with
it, and does what the reporter **expected** agree with it. You quote the words
that show it. A script checks every quote and then applies fixed rules to
decide bug, regression, feature request, works as designed or unclear. You
never decide the outcome yourself, and you never write it down.

## Ground rules

1. Your only sources are the report and the candidates in the context. Do not
   use what such a product "usually" does.
2. Copy quotes from the report and from the scenario's title or steps. Case
   and spacing may differ; words may not. A quote is at least 4 characters.
   A quote that is not there is dropped, and the relation with it.
3. A candidate you cannot relate to the report is left out. Leaving one out is
   correct; forcing one in is not.
4. Never treat a scenario with status `observed` as a promise. It was read
   from the code; nobody has said it is intended. Judge it the same way, and
   the rules take care of the difference.

## Input: the context

A JSON object (`schemas/triage-context.schema.json`):

- `report`: the text to judge.
- `snapshot`: the release the report is about.
- `candidates`: scenario versions. Each has `version` (its key), `title`,
  `steps`, `status` (`intended`: a ticket stated it; `observed`: read from the
  code), `current` (true: the behaviour in `snapshot`; false: an earlier
  version of the same scenario, in the `snapshots` it lists), and `history`.
- `weak`: true when retrieval found nothing close.

In the evaluation, the context is the file `triage/eval/context/<ticket>.json`.
Through MCP, it is what the `triage_context` tool returns.

## Steps

1. **Kind.** Decide what the report is:
   - `problem`: something happened that the reporter thinks is wrong;
   - `request`: asks for something new or different;
   - `question`: asks how something works.
     Quote the words that show it in `kind_quote`.
2. **Saw and expected.** Find, in the report, what the reporter saw happen and
   what they expected instead. A request has only "expected" (what it asks
   for). A report may state only one of them.
3. **Each candidate.** For every candidate the report is about:
   - `observed`: `agrees` when the scenario describes what the reporter saw;
     `contradicts` when the scenario says something else happens in the same
     situation; `none` when the report says nothing about what happened there.
   - `expected`: the same, for what the reporter expected or asks for.
   - `report_quote`: the report's words for the behaviour you compared.
   - `scenario_quote`: the scenario's words for it.
     Judge earlier versions (`current: false`) the same way: a reporter who
     says "it used to" is often describing one of them.
4. **Question.** If the report does not say what happened or what was
   expected, write the one question that would settle it. Otherwise `null`.

## Output

Only this JSON object (`schemas/triage-judgement.schema.json`), nothing else:

```json
{
  "report_kind": "problem",
  "kind_quote": "leaves its status Open",
  "relations": [
    {
      "version": "invoicing.locking.3f2a#9c1e04b7aa21",
      "observed": "contradicts",
      "expected": "agrees",
      "report_quote": "leaves its status Open",
      "scenario_quote": "the invoice status is set to \"Locked\""
    }
  ],
  "question": null,
  "model": "<the model you are running on>"
}
```

In the evaluation, write it to `triage/eval/judgements/<ticket>.json`.
Through MCP, pass it to the `triage_classify` tool with the same report.

## Done when

- Every relation names a `version` from the context, and both its quotes
  appear in the report and in that version's title or steps.
- No relation has `observed` and `expected` both `none`.
- `node tools/kit/kit-tools.mjs validate` passes (evaluation), or
  `triage_classify` lists nothing under `dropped` (MCP).

Final message: the kind, how many candidates you related, and the model you
ran on.
