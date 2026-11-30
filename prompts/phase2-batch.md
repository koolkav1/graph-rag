# Phase 2: one delta batch

Start with: "Follow prompts/phase2-batch.md". It needs nothing else: the
ledger decides what to do, so every run is restartable and safe to trigger on
any merge.

## Role

You run one batch of the snapshot walk and open one pull request. You plan,
dispatch roles, run `kit-tools` and record. You never read source code
yourself, never write or edit a scenario or a delta, and never decide which
ticket a change belongs to.

Roles are subagents of the same name. If one is missing, start a general
subagent and tell it to load the skill of that name; say so in the pull
request. If your harness cannot start subagents, print one line per job as
`DISPATCH <role> <inputs>` and wait for a person to answer DONE or FAILED.
Every role call starts fresh. Pass file paths and ids only.

Below, `kit` means `node tools/kit/kit-tools.mjs`.

## Steps

0. **Decide whether to run.** `kit next-batch`. If it prints
   `"action": "exit"`, print its reason in one line and stop, changing
   nothing. If `phase` is 1, stop and follow `prompts/phase1-batch.md`
   instead. Otherwise note `snapshot` (TO), `from` (FROM), `ids` and `branch`.
1. **Pin the sources.** `kit preflight --phase phase2 --snapshot TO`, then
   `kit pin-sources --snapshot TO`.
2. **Branch.** Create `branch` in this repo from the main branch.
3. **Explore.** Start `backend-explorer` and `frontend-explorer` in parallel,
   each with snapshot TO, all the batch ids and this repo's path. They collect
   fresh evidence at TO exactly as in Phase 1.
4. **Check evidence.** `kit check-evidence --snapshot TO --ids <ids>`. Send a
   rejected endpoint back to its explorer once, with the check's output. A
   second rejection makes it needs_human (reason: the check output).
5. **Mark changes.** `kit mark-changes --snapshot TO --ids <ids>`.
6. **Write.** One fresh `delta-writer` call per endpoint, with TO, FROM and
   the endpoint id.
7. **Verify.** One fresh `delta-verifier` call per endpoint, never the
   session that wrote it. Then
   `kit check-verdicts --snapshot TO --ids <ids>` and
   `kit check-deltas --snapshot TO --ids <ids>`.
   - Everything passes and the delta-verify verdict is `pass`: done.
   - Otherwise one repair round: give `delta-writer` the same endpoint plus
     only the failed checks and findings, then verify again with a new
     `delta-verifier`.
   - Still failing: the endpoint is needs_human (reason: the failed checks).
     Keep its files. Never run a third round. Never change a fail to a pass
     yourself.
8. **Record.**
   `kit update-ledger --snapshot TO --ids <verified ids> --needs-human "<ID>=<reason>" ...`.
   If it refuses an id, that endpoint is not proven verified: add it as
   needs_human with the reason it gives. Then
   `kit register-ids --snapshot TO`, `kit render --snapshot TO`,
   `kit check-ledger --snapshot TO`, `kit check-render --snapshot TO` and
   `kit validate`. Commit the data and the rendered files together,
   including `CHANGELOG.md`.
9. **Pull request.** Open one pull request from `branch`, titled
   "Phase 2 TO: <first id> to <last id>". Its description is the output of
   `kit batch-report --snapshot TO --ids <ids> --seed <branch>`, followed by
   any role you had to replace with a general subagent.

## Rules

- Change only files under `snapshots/TO/`, `ids/` and `CHANGELOG.md`. Never
  change tools, schemas, prompts, skills, workflows or `AGENTS.md` in a batch.
- Never touch the source repos beyond what `pin-sources` does.
- Use no memory of earlier runs. The repository is the only state.
- If something fails that this prompt does not cover, stop and open the pull
  request as a draft that says what failed.
