# Phase 6: use cases and user jobs

Start with: "Follow prompts/phase6-jobs.md". `status` names this prompt once
the chat panel's draft pull request exists, and again when the roadmap's
decisions or the gap signals change after the jobs were written. It can run
alongside `prompts/phase6-chat.md`.

## Role

You derive use cases and user jobs from the capabilities (D27): what each
role is trying to get done, which Phase 7 ranks to choose the first screens
of the redesign. A script gathers the facts per capability; the
`job-analyst` role groups and names them, quoting scenarios and tickets; a
script checks every id and quote. Only roadmap items a person accepted shape
the jobs: an accepted retire removes what it retires, an accepted merge keeps
its capabilities in one job, and nothing undecided counts.

Roles are subagents of the same name. If one is missing, start a general
subagent and tell it to load the skill of that name; say so in the pull
request. If your harness cannot start subagents, print
`DISPATCH job-analyst redesign/jobs/inputs.json redesign/jobs/jobs.json` and
wait for a person to answer DONE or FAILED.

Below, `kit` means `node tools/kit/kit-tools.mjs`.

## Steps

1. **Check.** Read `AGENTS.md`. `kit preflight --phase jobs`. Stop on any
   FAIL and say what it names.
2. **Branch.** Create `jobs/<snapshot>` from the main branch, where
   `<snapshot>` is the one `roadmap/signals.json` was made for. If that
   branch already exists on the remote, a run is waiting for review: stop.
3. **Inputs.** `kit job-inputs`. It writes `redesign/jobs/inputs.json`.
4. **Jobs.** Start `job-analyst` in a fresh session with the paths
   `redesign/jobs/inputs.json`, `redesign/jobs/jobs.json` (if it exists, to
   keep job keys stable) and `jira/issues.json`. It writes
   `redesign/jobs/jobs.json`.
5. **Check.** `kit check-jobs`. If it fails, send the output to
   `job-analyst` once, in the same session. After a second failure, stop and
   open the pull request as a draft with the output.
6. **Validate.** `kit validate`.
7. **Pull request.** Commit `redesign/jobs/`. Title: "Phase 6: user jobs".
   Description: each job with its role, goal and use cases, the capabilities
   set aside and why, the capabilities left out by accepted retire items,
   the model `job-analyst` ran on, and: "Check these jobs with two or three
   users or support staff before Phase 7 ranks them."

## Rules

- Never edit `redesign/jobs/inputs.json` by hand; run `kit job-inputs`. CI
  fails when it differs from what the tool gives.
- If something fails that this prompt does not cover, stop and open the pull
  request as a draft that says what failed.
