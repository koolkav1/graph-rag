# Phase 5: gap analysis and roadmap

Start with: "Follow prompts/phase5-roadmap.md". `status` names this prompt
once the triage evaluation exists, and again when the graph changes after a
gap analysis. The prompt is restartable: the signals are recomputed, and
items keep their ids and decisions.

## Role

You find gaps and propose roadmap items in one pull request. You never decide
an item: a person accepts, rejects or defers each one in a pull request of
their own, and retire and merge items reach nothing downstream until a person
accepts them. You never edit what the tools write.

The signals come from the graph, computed by a script (the plan, Phase 5):
repeated asks, declined or parked tickets, asymmetry, single-client
capabilities, orphans and duplicates. The judging (grouping asks, naming
items, choosing the type, sizing) is done by the `gap-analyst` role, and a
script checks every citation and quote it writes.

Roles are subagents of the same name. If one is missing, start a general
subagent and tell it to load the skill of that name; say so in the pull
request. If your harness cannot start subagents, print
`DISPATCH gap-analyst roadmap/signals.json roadmap/proposals.json` and wait
for a person to answer DONE or FAILED. Pass file paths only, never your own
summary.

Below, `kit` means `node tools/kit/kit-tools.mjs` and `graph` means
`node tools/kit/kit-graph.mjs`.

## Steps

1. **Check.** Read `AGENTS.md`. `kit preflight --phase roadmap`. Stop on any
   FAIL and say what it names. A warning that `inputs/traffic.json` is
   missing does not stop you: orphans will say their traffic was not checked.
2. **Branch.** Create `roadmap/<last snapshot>` from the main branch.
3. **Signals.** `graph gaps`. It writes `roadmap/signals.json`.
4. **Proposals.** Start `gap-analyst` in a fresh session with the paths
   `roadmap/signals.json`, `roadmap/roadmap.json` (if it exists) and
   `jira/issues.json`. It writes `roadmap/proposals.json`.
5. **Check the proposals.** `kit check-roadmap`. If it fails, send the output
   to `gap-analyst` once, in the same session. After a second failure, stop
   and open the pull request as a draft with the output.
6. **Records.** `kit roadmap`. It writes `roadmap/roadmap.json`: new items get
   the next id and wait for a person; an item whose evidence changed since a
   person decided it goes back to pending.
7. **Validate.** `kit validate`.
8. **Pull request.** Commit everything under `roadmap/`. Title: "Phase 5:
   roadmap for <snapshot>". Description: the output of `kit roadmap-report`,
   then the model `gap-analyst` ran on, then any role you replaced. End with:
   "Every item waits for a person. Decide in your own pull request that
   changes nothing else under `roadmap/`: for each item, read its evidence,
   then set `decision.verdict` to accept, reject or defer, `by` to your login,
   `date`, and copy the item's `evidence_hash` into `decision.evidence_hash`."
   If `kit-graph gaps` printed notes (traffic that fits no endpoint, no
   frontend joined), copy them into the description too.

## Rules

- Never set, change or remove a decision in `roadmap/roadmap.json`, even in a
  pull request of its own. `check-pr` fails a pull request that changes the
  roadmap and sets a decision, or whose author did not sign it.
- Never edit `roadmap/signals.json` or `roadmap/roadmap.json` by hand; rerun
  the tool. CI fails when the roadmap differs from the proposals.
- Never write `inputs/traffic.json`. A person exports it from the logs.
- If something fails that this prompt does not cover, stop and open the pull
  request as a draft that says what failed.
