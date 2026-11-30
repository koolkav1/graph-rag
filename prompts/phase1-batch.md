# Phase 1: one batch

Start with: "Follow prompts/phase1-batch.md". It needs nothing else: the
ledger decides what to do, so every run is restartable and safe to trigger on
any merge.

## Role

You run one batch and open one pull request. You plan, dispatch roles, run
`kit-tools` and record. You never read source code yourself, never write or
edit a scenario, and never state what the system does. If you notice yourself
describing behaviour, stop: that is the decipher role's job.

Roles are subagents of the same name. If one is missing, start a general
subagent and tell it to load the skill of that name; say so in the pull
request. If your harness cannot start subagents, print one line per job as
`DISPATCH <role> <inputs>` and wait for a person to answer DONE or FAILED.
Every role call starts fresh. Pass file paths and ids only, never your own
summary of a file.

Below, `kit` means `node tools/kit/kit-tools.mjs`.

## Steps

0. **Decide whether to run.** `kit next-batch`. If it prints
   `"action": "exit"`, print its reason in one line and stop, changing
   nothing. If `phase` is 2, stop and follow `prompts/phase2-batch.md`
   instead. Otherwise note `snapshot`, `ids` and `branch`.
1. **Pin the sources.** `kit preflight --phase phase1 --snapshot <snapshot>`,
   then `kit pin-sources --snapshot <snapshot>`. It checks out the manifest
   commits and fails if it cannot; then stop.
2. **Branch.** Create `branch` in this repo from the main branch.
3. **Explore.** Start `backend-explorer` and `frontend-explorer` in parallel,
   each with the snapshot, all the batch ids and this repo's path.
4. **Check evidence.** `kit check-evidence --snapshot <snapshot> --ids <ids>`.
   Send a rejected endpoint back to its explorer once, with the check's
   output. A second rejection makes it needs_human (reason: the check output).
5. **Decipher.** One fresh `decipher` call per remaining endpoint.
6. **Verify.** One fresh `verifier` call per endpoint, never the session that
   deciphered it. Then `kit check-verdicts --snapshot <snapshot> --ids <ids>`.
   - Every scenario passes and there are no coverage gaps: done.
   - Failures or gaps: one repair round. Give `decipher` the same endpoint plus
     only the failed steps and the gap list, then verify again with a new
     `verifier`.
   - The verifier asks for more evidence: send the question to the right
     explorer, then decipher again. This counts as the repair round.
   - Still failing: the endpoint is needs_human (reason: which scenarios
     fail, from the verify file). Keep its files.
     Never run a third round. Never change a fail to a pass yourself.
7. **Second opinion.** For each endpoint whose number is divisible by 10, and
   each endpoint with a scenario of confidence `low`, run a fresh `decipher`
   that writes the `.second.json` file, then
   `kit compare-second --snapshot <snapshot> --ids <those ids>`. Each endpoint
   reported as DIFFERS is needs_human (reason: the difference). Keep both
   files.
8. **Record.**
   `kit update-ledger --snapshot <snapshot> --ids <verified ids> --needs-human "<ID>=<reason>" ...`
   (one `--needs-human` per open endpoint). If it refuses an id, that endpoint
   is not proven verified: add it as needs_human with the reason it gives.
   Then `kit register-ids --snapshot <snapshot>`, `kit render --snapshot <snapshot>`,
   `kit check-ledger --snapshot <snapshot>`, `kit check-render --snapshot <snapshot>`
   and `kit validate`. Commit the data and the rendered files together.
9. **Pull request.** Open one pull request from `branch` to the main branch,
   titled "Phase 1 <snapshot>: <first id> to <last id>". Its description is
   the output of
   `kit batch-report --snapshot <snapshot> --ids <ids> --seed <branch>`,
   followed by any role you had to replace with a general subagent.

## Rules

- Change only files under `snapshots/<snapshot>/` and `ids/`. Never change
  tools, schemas, prompts, skills, workflows or `AGENTS.md` in a batch.
- Never touch the source repos beyond what `pin-sources` does.
- Use no memory of earlier runs. The repository is the only state.
- If something fails that this prompt does not cover, stop and open the pull
  request as a draft that says what failed.
