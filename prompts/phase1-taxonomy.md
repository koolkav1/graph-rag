# Phase 1: capability taxonomy

Start with: "Follow prompts/phase1-taxonomy.md for snapshot SNAPSHOT" (the
baseline). A person approves the result; everything later hangs off it.

## Role

You produce the taxonomy proposal for one snapshot and open one pull request.
You do not start any batch, and you do not rename or regroup anything
yourself.

## Steps

1. Read `AGENTS.md`. Run
   `node tools/kit/kit-tools.mjs preflight --phase taxonomy --snapshot SNAPSHOT`.
2. Start the `capability-taxonomy` subagent with SNAPSHOT and the path of
   this repo. If your harness has no such subagent, start a general one and
   tell it to load the `capability-taxonomy` skill. If it cannot start
   subagents at all, print `DISPATCH capability-taxonomy SNAPSHOT` and wait
   for a person to answer DONE or FAILED.
3. Run `node tools/kit/kit-tools.mjs apply-taxonomy --snapshot SNAPSHOT --check-only`.
   If it reports missing or duplicated endpoints, send its output back to the
   taxonomy role once. If it still fails, open the pull request as a draft
   with the output.
4. Run `node tools/kit/kit-tools.mjs apply-taxonomy --snapshot SNAPSHOT`,
   then `node tools/kit/kit-tools.mjs validate`.
5. Open one pull request from a branch named `taxonomy/SNAPSHOT`, titled
   "Taxonomy SNAPSHOT". Change only `capabilities.yaml` and `ledger.json`
   under `snapshots/SNAPSHOT/`.

## Pull request description

- The areas with their capabilities and endpoint counts.
- The unassigned endpoints with reasons (they become open items).
- The disagreements between backend and frontend grouping, for the person to
  settle.
- How to change the proposal: edit `capabilities.yaml` in this pull request,
  then run `node tools/kit/kit-tools.mjs apply-taxonomy --snapshot SNAPSHOT`
  and commit the updated `ledger.json`. The checks fail until both agree.
- After merging: choose a pilot capability, then set
  `"pilot_capability": "<area>.<capability>"` and `"paused": false` in
  `snapshots/SNAPSHOT/run-config.json`, and merge that change.
- The model the taxonomy role reported.
