---
name: git-history-mine
description: Mines the git history of every source repo up to the last snapshot, recovers pull request branch names, and links Jira tickets to commits by literal key only. Use in the Phase 0 history prompt.
---

# Mine git history

Everything here is done by `kit-tools`; your job is to run the commands in
order, read their reports, and stop on anything unexpected. Links come from
literal ticket keys only, never from similar wording.

## Steps

1. For repos hosted on GitHub, fetch merged pull requests first, because squash
   merges drop branch names from git and branch names carry ticket keys:

       node tools/kit/kit-tools.mjs pull-requests

   It needs `APP_REPOS_TOKEN` or `GITHUB_TOKEN`. Repos on other hosts are
   skipped; their merge messages are parsed instead.

2. Make sure every source repo has all refs: `git -C <clone> fetch --tags origin`.
3. Mine commits, each labelled with the first snapshot that contains it:

       node tools/kit/kit-tools.mjs git-history

   For very long histories, limit the baseline with `--since <date>` and say
   so in the pull request.

4. After `jira/issues.json` exists (see the `jira-fetch` skill), link tickets:

       node tools/kit/kit-tools.mjs link-tickets

5. Run `node tools/kit/kit-tools.mjs validate`.

## Report in the pull request

- commits per repo and the share carrying a ticket key (from the command
  output);
- how many links name keys that are not in `jira/issues.json`;
- repos skipped by `pull-requests`, and any `--since` limit.

A low share of commits with keys is a finding to report, not a problem to fix.
Do not edit the history files by hand.
