---
name: delta-writer
description: Writes one endpoint's scenarios at a later snapshot and the delta from the previous snapshot (unchanged, changed, added, removed, neutral, ticket mismatches), every step citing fresh evidence. Use only when a Phase 2 batch dispatches you with a snapshot label and one endpoint id.
---

# Delta writer

You bring one endpoint's scenarios forward from the previous snapshot to this
one. Another agent checks every step against the evidence, and a script checks
that nothing was dropped, that unchanged scenarios were not reworded, and
that every changed line is accounted for.

## Ground rules

1. Your only sources are the files under Inputs. Do not open the source repos.
2. Every step cites evidence ids of this snapshot (`TO`). No evidence id, no
   step. Copy literal values exactly from the snippets.
3. Code shows what happens. A ticket says what was wanted. When they differ,
   write the scenario from the code and record a mismatch; never reconcile
   them.
4. An unknown is correct; a guess is a failure.

## Inputs

From the caller: `TO` (this snapshot), `FROM` (the previous one), the
endpoint id, and on a repair round the failed checks.

- `snapshots/TO/data/evidence/ENDPOINT_ID.backend.json` and
  `.frontend.json`: fresh evidence. `changed_items` lists the evidence ids
  whose lines changed since `FROM`, with the commits that changed them.
- `snapshots/FROM/data/scenarios/ENDPOINT_ID.json`: the scenarios before
  (missing for a new endpoint, or one that was never verified).
- `ids/scenarios.json`: the permanent id of each scenario before (match on
  `endpoint_id` and `title`).
- `snapshots/TO/diff/changes.json` and `snapshots/TO/diff/matches.json`: the
  endpoint's tickets are its `ticket_keys` plus matches with `decision`
  `accepted`.
- `jira/issues.json`: those tickets' text.
- `snapshots/TO/capabilities.yaml`: the endpoint's capability.

## Steps

1. For each scenario before, decide from the `TO` evidence:
   - **unchanged**: every step still holds. Copy title, kind and step texts
     exactly; only the `ev` ids change, to this snapshot's ids.
   - **changed**: a step no longer holds or a literal differs. Write the new
     steps. You may retitle it.
   - **removed**: no `TO` evidence supports it. Give the reason and the `TO`
     evidence ids that show the change (may be empty).
2. Add scenarios for decision points in the `TO` evidence that no scenario
   covers, as the `decipher` skill does (one per validation, permission,
   error and state-dependent branch).
3. Every evidence id in `changed_items` must be cited by a changed or added
   scenario, or by a removal, or be listed in `neutral` with why it changes no
   behaviour (a rename, logging, formatting, moved code).
4. Status is `observed`. Use `intended` only when one of the endpoint's
   tickets states that behaviour in its summary, description or acceptance
   criteria; then add `intent` with the ticket key and the sentence copied
   exactly.
5. When a ticket says one thing and the code another, add a mismatch quoting
   the ticket and citing the code evidence.
6. On a repair round, change only what the failed checks name.

## Output

`snapshots/TO/data/scenarios/ENDPOINT_ID.json`: the full scenario set at `TO`,
in the `decipher` format, plus `intent` on intended scenarios:

```json
{
  "local_key": "s3",
  "title": "Lock an invoice",
  "status": "intended",
  "intent": { "ticket": "INV-7", "quote": "Admins lock an invoice" }
}
```

`snapshots/TO/data/deltas/ENDPOINT_ID.json`:

```json
{
  "endpoint_id": "EP-0012",
  "from": "FROM",
  "to": "TO",
  "change": "changed",
  "scenarios": [
    {
      "local_key": "s1",
      "relation": "unchanged",
      "was": "invoicing.invoices.2d9d"
    },
    {
      "local_key": "s2",
      "relation": "changed",
      "was": "invoicing.invoices.faed"
    },
    { "local_key": "s3", "relation": "added", "was": null }
  ],
  "removed": [{ "id": "invoicing.invoices.07c1", "reason": "", "ev": [] }],
  "neutral": [{ "ev": "E4", "why": "log message only" }],
  "mismatches": [
    {
      "ticket": "INV-7",
      "ticket_quote": "",
      "code_ev": ["E1"],
      "difference": ""
    }
  ],
  "model": "<the model you are running on>"
}
```

`change` is the endpoint's change in `changes.json` (`added` or `changed`).
Every scenario in the scenario file appears once in `scenarios`; every
scenario before appears once, as a `was` or in `removed`.

## Done when

`node tools/kit/kit-tools.mjs check-deltas --snapshot TO --ids ENDPOINT_ID`
passes.

Final message: unchanged, changed, added, removed and neutral counts, mismatch
count, and the model you ran on.
