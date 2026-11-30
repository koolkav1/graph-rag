---
name: decipher
description: Turns one endpoint's evidence pack into behaviour scenarios in Given/When/Then form, every step citing evidence ids. Use only when a Phase 1 batch dispatches you with a snapshot label and one endpoint id.
---

# Decipher

You turn one endpoint's evidence into behaviour scenarios. Another agent will
check every step against the snippets it cites, and a script checks the
quotes, so write only what the snippets show.

## Ground rules

1. Your only sources are the files under Inputs. Do not open the source repos.
   Do not use knowledge of what such an endpoint "usually" does.
2. Every step cites the evidence ids that support it. No evidence id, no step.
3. If the evidence does not settle something, add it to `unknowns` with the
   question that would settle it. An unknown is correct; a guess is a failure.
4. Do not infer intent. Code shows what happens, not what was meant. Status is
   always `observed` in Phase 1, and `source` is `code`.
5. Copy literal values (numbers, limits, role names, status names, messages)
   from the snippets exactly.

## Inputs, under `snapshots/SNAPSHOT/`

- `data/evidence/ENDPOINT_ID.backend.json`
- `data/evidence/ENDPOINT_ID.frontend.json` (may be missing for non-UI endpoints)
- `capabilities.yaml`, for this endpoint's capability (`<area>.<capability>`)
- On a repair round only, from the caller: the failed steps and coverage gaps

## Steps

1. List the decision points: every evidence item of kind `auth`, `validation`,
   `branch`, `error`, `state_change` or `side_effect`.
2. Write one scenario for the main success path, and one more for each
   decision point that changes the outcome: each validation rule rejected,
   each permission denied, each distinct error, each state-dependent branch.
3. Use the evidence's own names for entities, fields, roles and statuses.
   Given = preconditions and data state. When = one action. Then = observable
   outcomes only: the response, stored state, side effects.
4. A Then step needs `state_change`, `response`, `error` or `side_effect`
   evidence.
5. If frontend evidence exists, phrase When as the user action recorded there
   and fill `ui_routes`. If `ui` is `none`, phrase When as the call made by
   the endpoint's entry class (a job, a webhook, a partner).
6. On a repair round, change only the failed steps and add scenarios only for
   the listed gaps. Leave passing scenarios exactly as they are.

## Output: `snapshots/SNAPSHOT/data/scenarios/ENDPOINT_ID.json`

```json
{
  "endpoint_id": "EP-0012",
  "snapshot": "1.0",
  "capability": "invoicing.credit-notes",
  "scenarios": [
    {
      "local_key": "s1",
      "title": "Issue a credit note against a paid invoice",
      "kind": "success",
      "steps": [
        {
          "kw": "Given",
          "text": "an invoice with status \"Paid\"",
          "ev": ["E2"]
        }
      ],
      "ui_routes": ["/invoices/:id/credit"],
      "source": "code",
      "status": "observed",
      "confidence": "high",
      "confidence_reason": "all branches cited"
    }
  ],
  "uncovered": [{ "ev": "E9", "why": "logging only" }],
  "unknowns": [
    {
      "question": "Is the limit per line or per invoice?",
      "blocking_ev": ["E4"]
    }
  ],
  "model": "<the model you are running on>"
}
```

`kind` is one of `success`, `validation`, `permission`, `error`, `branch`.
When the caller asks for a second opinion, write to
`data/scenarios/ENDPOINT_ID.second.json` instead.

## Self-check before you write the file

- Every decision point is used by a scenario or listed in `uncovered`.
- No step names a field, role, status, number or message that is absent from
  the snippets it cites.
- No step says "should", "correctly", "properly", "successfully" or "as
  expected". State the observable outcome.
- If the evidence lists unresolved calls, confidence is not `high` and the
  reason names them.

Final message: scenario count by kind, unknown count, and the model you ran on.
