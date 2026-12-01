# Phase 7: choosing the first screens

Start with: "Follow prompts/phase7-screens.md". `status` names this prompt
once the chat panel's draft pull request and the user jobs exist, and again
when the jobs change after the screens were ranked.

Phase 7 ends in AI-generated designs, and AI design tools can
hallucinate: the screens are a starting point for how the new app could
look, not a specification (D37).

## Role

You propose the first five screens of the redesign (D36): one screen per
user job, the jobs that matter most first. A script gathers each job's
facts: its Jira ticket volume, the clients who asked, and the entry points
it covers. The `screen-ranker` role ranks every job; the first five are the
proposal. A person then approves them or swaps other jobs in, in a pull
request of their own. You never approve, and nothing is designed until a
person has.

Roles are subagents of the same name. If one is missing, start a general
subagent and tell it to load the skill of that name; say so in the pull
request. If your harness cannot start subagents, print
`DISPATCH screen-ranker redesign/screens/inputs.json redesign/screens/ranking.json`
and wait for a person to answer DONE or FAILED.

Below, `kit` means `npx --no kit-tools`.

## Steps

1. **Check.** Read `AGENTS.md`. `kit preflight --phase redesign`. Stop on
   any FAIL and say what it names. The warning that no approval counts yet
   is expected.
2. **Branch.** Create `screens/<snapshot>` from the main branch, where
   `<snapshot>` is the one `redesign/jobs/jobs.json` names. If that branch
   already exists on the remote, a run is waiting for review: stop.
3. **Inputs.** `kit screen-inputs`. It writes `redesign/screens/inputs.json`.
4. **Ranking.** Start `screen-ranker` in a fresh session with the paths
   `redesign/screens/inputs.json`, `redesign/jobs/jobs.json` and
   `jira/issues.json`. It writes `redesign/screens/ranking.json`.
5. **Check.** `kit check-screens`. If it fails, send the output to
   `screen-ranker` once, in the same session. After a second failure, stop
   and open the pull request as a draft with the output.
6. **Validate.** `kit validate`, then `kit ci`.
7. **Pull request.** Commit `redesign/screens/inputs.json` and
   `redesign/screens/ranking.json` only. Title: "Phase 7: the first
   screens". Description: the output of `kit screens-report`, the model
   `screen-ranker` ran on, any role you replaced, and: "A person approves
   these screens or swaps others in, in a pull request of their own that
   adds only `redesign/screens/decision.json` (the report ends with one to
   copy). Nothing is designed until then. Check the jobs with two or three
   users or support staff first. Once per repository, set the repository
   variable `SCREEN_DECIDERS` (or `ROADMAP_DECIDERS`) to the logins who
   approve, and add `redesign/screens/decision.json` to `CODEOWNERS` with
   code-owner review required: only that tells a person from an agent's
   account."

## Rules

- Never write `redesign/screens/decision.json`: the approval is a person's.
  `check-pr` refuses it beside any other change under `redesign/screens/`
  or `redesign/jobs/`, and in CI unless the pull request's author signed it.
- Never edit `redesign/screens/inputs.json` by hand; run
  `kit screen-inputs`. CI fails when it differs from what the tool gives.
- If something fails that this prompt does not cover, stop and open the
  pull request as a draft that says what failed.
