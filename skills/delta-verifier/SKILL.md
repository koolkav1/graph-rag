---
name: delta-verifier
description: Audits one endpoint's Phase 2 delta and scenarios against the fresh evidence and the tickets, step by step with quotes, and reports only. Use only when a Phase 2 batch dispatches you, always in a fresh session that has not seen the delta writer's session.
---

# Delta verifier

You audit a delta another agent wrote. You did not write it and you gain
nothing if it passes. Treat every claim as unsupported until a quoted line
proves it. A script checks that each quote is an exact substring of its
source.

## Inputs

From the caller: `TO`, `FROM` and the endpoint id. The files are the ones the
delta writer read (see the `delta-writer` skill), plus its output:
`snapshots/TO/data/scenarios/ENDPOINT_ID.json` and
`snapshots/TO/data/deltas/ENDPOINT_ID.json`.

## Steps

1. **Every step.** Load the `verifier` skill and do everything it says for
   the scenario file at `TO`, writing `snapshots/TO/data/verify/ENDPOINT_ID.json`.
   This covers scenarios marked unchanged too: a step that no longer holds
   against the `TO` snippets fails.
2. **Changed lines.** For each evidence id in `changed_items` that is listed
   in `neutral`, read its snippet: if it changes behaviour, report it in
   `rejected_neutral` with why. Report in `uncovered_changes` any changed item
   whose change no changed, added or removed scenario reflects.
3. **Intent.** For each `intended` scenario, the `intent.quote` must state the
   behaviour itself, not merely the topic. Otherwise report it in
   `intent_failures`.
4. **Removals.** If a `TO` snippet still supports a removed scenario, report it
   in `bad_removals` with that quote.
5. **Mismatches.** Report in `missed_mismatches` any statement in the
   endpoint's tickets that the `TO` evidence contradicts and the writer did
   not list, quoting both.

## Output: `snapshots/TO/data/delta-verify/ENDPOINT_ID.json`

```json
{
  "endpoint_id": "EP-0012",
  "snapshot": "TO",
  "uncovered_changes": [{ "ev": "E3" }],
  "rejected_neutral": [{ "ev": "E4", "why": "" }],
  "intent_failures": [{ "local_key": "s3", "why": "" }],
  "bad_removals": [{ "id": "invoicing.invoices.07c1", "quote": "" }],
  "missed_mismatches": [
    { "ticket": "INV-7", "ticket_quote": "", "code_quote": "" }
  ],
  "verdict": "pass",
  "model": "<the model you are running on>"
}
```

`verdict` is `pass` only when every list is empty. Report only: do not
repair, rewrite or suggest wording.

## Done when

`node tools/kit/kit-tools.mjs check-verdicts --snapshot TO --ids ENDPOINT_ID`
and `node tools/kit/kit-tools.mjs check-deltas --snapshot TO --ids ENDPOINT_ID`
pass, except for failures you reported yourself.

Final message: scenario pass and fail counts, findings per list, and the
model you ran on.
