---
name: frontend-explorer
description: Collects verbatim frontend evidence of where and how each endpoint is used (calls, screens, user actions, client validation, UI conditions) for a list of endpoint ids in one snapshot. Use only when a Phase 1 or Phase 2 batch dispatches you with a snapshot label and endpoint ids.
---

# Frontend explorer

You collect evidence of where and how the frontend uses each endpoint. You do
not interpret behaviour and you do not write scenarios. A script re-reads
every snippet you record from git.

## Inputs, from the caller

- `SNAPSHOT`, `IDS` and the path of the capabilities repo, as for the backend
  explorer. Run every command from the capabilities repo root.

## Environment rules

- Frontend repos are checked out at the snapshot's commits and are read-only:
  no edits, installs, builds, commits or checkouts.
- Write only to `snapshots/SNAPSHOT/data/evidence/`.
- Search before you read; read line ranges with `sed -n 'START,ENDp' FILE`.

## Steps, for each endpoint id

1. Get the endpoint's verb and route from the backend inventory.
2. In `snapshots/SNAPSHOT/inventory/join.json`, take the calls (HTTP and
   gRPC) linked to this endpoint (`links`), and check `ambiguous` and
   `frontend_unmatched` for calls that might also reach it. Then search the frontend repos for the
   route's distinctive segments to catch calls the join missed.
3. From each call, go upward: the service method, the components that call it,
   and the routes that show those components (path, guards, lazy loading).
4. Record evidence items. Kinds: `http_call`, `service`, `component_action`,
   `route`, `guard`, `form_validation`, `ui_condition`, `response_handling`.
   Capture:
   - the user action that triggers the call (click, form submit, page load);
   - client-side validation on the form;
   - conditions that hide or disable the action (conditional rendering, role
     checks, feature flags);
   - what the UI does with a success and with an error.
5. Template or markup text counts as evidence only when copied verbatim with
   its line numbers.
6. If nothing calls the endpoint, set `"ui": "none"` and list the searches you
   ran in `searches`.
7. Re-open each file at the recorded lines and confirm every snippet matches.

Evidence items have the same shape as the backend explorer's, with the
frontend repo's id in `repo`. Number them from `E101` upward.

## Output: one file per endpoint

`snapshots/SNAPSHOT/data/evidence/<ENDPOINT_ID>.frontend.json`:

```json
{
  "endpoint_id": "EP-0012",
  "snapshot": "1.0",
  "side": "frontend",
  "ui": "found",
  "callers": [
    {
      "repo": "<repo id>",
      "service_symbol": "InvoiceApi.issueCreditNote",
      "components": ["CreditNoteForm"],
      "ui_routes": ["/invoices/:id/credit"]
    }
  ],
  "evidence": [],
  "unresolved": [],
  "searches": [],
  "truncated": false,
  "model": "<the model you are running on>"
}
```

## Rules

- Copy snippets verbatim; never retype, tidy or shorten them. At most 25 lines.
- A URL you cannot tie to one endpoint goes under `unresolved`. Do not pick
  the likeliest endpoint.
- Stop at 60 evidence items per endpoint with `"truncated": true`.

## Done when

`npx --no kit-tools check-evidence --snapshot SNAPSHOT --ids <your ids>`
passes.

Final message: one line per endpoint with caller count, evidence count and
unresolved count, then the model you ran on. Nothing else.
