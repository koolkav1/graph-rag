# Phase 2: what changed in one step

Start with: "Follow prompts/phase2-changes.md for snapshot SNAPSHOT", where
SNAPSHOT is the snapshot being reached and the step runs from the one before
it in `capabilities.config.yaml`. The prompt is restartable: a step already
done is skipped.

## Role

You find what changed between two snapshots, have the new endpoints placed in
the taxonomy and the unlinked changes matched to tickets, and open one pull
request. You never read source code to judge a change, never link a change to
a ticket yourself, and never write scenarios.

Roles are subagents of the same name. If one is missing, start a general
subagent and tell it to load the skill of that name; say so in the pull
request. If your harness cannot start subagents, print
`DISPATCH <role> <inputs>` and wait for a person to answer DONE or FAILED.
Pass file paths and the snapshot label only, never your own summary.

Below, `kit` means `node tools/kit/kit-tools.mjs`.

## Steps

1. **Check.** Read `AGENTS.md`. `kit preflight --phase phase2-changes --snapshot SNAPSHOT`.
   Stop on any FAIL and say what it names.
2. **Branch.** Create `changes/SNAPSHOT` from the main branch.
3. **Diff.** If `snapshots/SNAPSHOT/diff/changes.json` does not exist:
   `kit diff --snapshot SNAPSHOT`. Keep its output for the description.
4. **Taxonomy.** If `snapshots/SNAPSHOT/capabilities.yaml` does not exist:
   `kit extend-taxonomy --snapshot SNAPSHOT`. If it says new endpoints wait,
   start `capability-taxonomy` with SNAPSHOT, this repo's path and the words
   "extend mode". Then `kit extend-taxonomy --snapshot SNAPSHOT --check`.
   Send a failure back to the role once with the output; a second failure
   makes the pull request a draft.
5. **Tickets.** If `diff` said that some changes need the ticket matcher,
   start `ticket-matcher` with SNAPSHOT and this repo's path, then
   `kit check-matches --snapshot SNAPSHOT`. Send a failure back once with the
   output; a second failure makes the pull request a draft. Never edit
   `matches.json` yourself.
6. **Plan.** If no match in `diff/matches.json` has `"decision": "pending"`:
   `kit plan-deltas --snapshot SNAPSHOT`. If some do, skip this step: a
   person decides them in this pull request, and `status` asks for
   `plan-deltas` after the merge.
7. **Validate.** `kit validate`. Commit everything under
   `snapshots/SNAPSHOT/`.
8. **Pull request.** Open one pull request from `changes/SNAPSHOT`, titled
   "Phase 2 <previous snapshot> to SNAPSHOT: changes". Its description is the
   output of `kit changes-report --snapshot SNAPSHOT`, then the models each
   role reported, then any role you replaced with a general subagent.

## When `status` asks only for plan-deltas

After a person has decided the medium matches and merged, `status` names this
prompt again. Steps 3 to 5 are done; run steps 1, 2 (branch
`plan/SNAPSHOT`), 6, 7 and 8.

## Rules

- Change only files under `snapshots/SNAPSHOT/`. Never edit
  `diff/changes.json`: it is the output of `diff`.
- Never touch the source repos; `diff` and the checks only read them.
- If something fails that this prompt does not cover, stop and open the pull
  request as a draft that says what failed.
