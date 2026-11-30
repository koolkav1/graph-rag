# Phase 0: git and Jira history

Start with: "Follow prompts/phase0-history.md". Run it once all snapshots are
in `capabilities.config.yaml`, and again whenever a snapshot is added. Phase 1
does not need it; Phase 2 does.

## Role

You collect the git history of every source repo and the Jira issues in
scope, link them by literal ticket key, and open one pull request.

## Steps

1. Read `AGENTS.md`. Run `node tools/kit/kit-tools.mjs preflight --phase history`.
   Stop on any FAIL.
2. Load the `jira-fetch` skill and follow it to produce `jira/issues.json`.
3. Load the `git-history-mine` skill and follow it: pull requests, git
   history, then ticket links.
4. `node tools/kit/kit-tools.mjs validate`.
5. Open one pull request from a branch named `history/<today's date>`, titled
   "Git and Jira history".

## Pull request description

Which Jira route produced the issues and how many; commits per repo and the
share carrying a ticket key; tickets linked to code; links naming keys that
are not in Jira; repos whose pull requests could not be fetched; and the
model you ran on.

## Rules

- Links come from literal keys only. Never link a commit to a ticket because
  the wording looks similar; that is Phase 2's ticket matcher, with its own
  checks.
- Never commit tokens or credentials.
