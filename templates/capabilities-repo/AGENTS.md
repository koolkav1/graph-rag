# Rules for every agent in this repository

This repository holds a capability catalogue generated from other
repositories. It is written by agents through pull requests and checked by
`kit-tools`. This file is installed by the graph-rag kit and replaced when the
kit is upgraded; put local notes in `AGENTS.local.md`.

## Start here

1. Run `node tools/kit/kit-tools.mjs status`. It names the prompt to follow next.
2. Follow that prompt in `prompts/`. Each prompt starts with `preflight`; if
   preflight fails, stop and report what it names.

## Rules

1. **Source repositories are read-only.** Never edit, commit, push, branch or
   open a pull request in them. You may only run `git fetch` there, and check
   out commits through `kit-tools pin-sources`.
2. **Every change arrives as a pull request** in this repository. Never push
   to the main branch.
3. **Never edit rendered or tool-written files**: `snapshots/*/capabilities/**`,
   `snapshots/*/index.md`, `snapshots/*/changelog.*`, `CHANGELOG.md`,
   `graph/loaded*.json` and `triage/eval/**` (except judgements the
   `triage-judge` role writes). Change the data and run the tool again.
4. **Copy evidence snippets from the source file.** Never retype, tidy, shorten
   or merge lines. A check re-reads every snippet from git.
5. **`ids/` is append-only.** Never change, reorder or reuse an id.
6. **No memory between runs.** Do not read or write `MEMORIES.md` or any notes
   outside this repository. The repository is the only state.
7. **Kit-managed files are not yours to change**: `tools/kit/`, `schemas/`,
   `prompts/`, the skill folders, `kit.lock`, `skills-lock.json`, this file and
   `.github/workflows/checks.yml`. Upgrades come from the kit.
8. **Check before you commit**: `node tools/kit/kit-tools.mjs validate`. Pull
   requests also run `kit-tools ci`, which you cannot skip.
9. **When something is not covered by your prompt, stop.** Open the pull
   request as a draft that says what failed. Do not improvise.
10. **Say which model you ran on** in every pull request description.
11. **Some files are a person's decisions**: `triage/labels.json` (hand-labelled
    triage outcomes) and `client-projection.yaml` (what clients may see).
    Never write or change them, except that `kit-graph propose-projection`
    creates the projection for a person to decide.

## Layout

| Path                                               | Holds                                                  |
| -------------------------------------------------- | ------------------------------------------------------ |
| `capabilities.config.yaml`                         | Source repos, snapshots, Jira settings                 |
| `snapshots/<label>/manifest.json`                  | The exact commits a snapshot was taken from            |
| `snapshots/<label>/inventory/`                     | Extractor output per repo, and `join.json`             |
| `snapshots/<label>/capabilities.yaml`              | The approved capability taxonomy                       |
| `snapshots/<label>/ledger.json`, `run-config.json` | Phase 1 or 2 progress and controls                     |
| `snapshots/<label>/data/`                          | Evidence, scenarios and verifier verdicts per endpoint |
| `snapshots/<label>/diff/`                          | Phase 2: what changed since the previous snapshot      |
| `snapshots/<label>/data/deltas/`, `delta-verify/`  | Phase 2: scenario deltas and their audits              |
| `snapshots/<label>/capabilities/`, `index.md`      | Rendered Markdown (never edit)                         |
| `snapshots/<label>/changelog.md`, `.json`          | Rendered changelog of a later snapshot (never edit)    |
| `CHANGELOG.md`                                     | Every changelog, newest first (rendered, never edit)   |
| `graph/loaded.json`                                | Phase 3: what the graph store holds (written by load)  |
| `triage/labels.json`                               | Phase 4: hand-labelled triage outcomes (a person's)    |
| `triage/eval/`                                     | Phase 4: triage evaluation against Jira history        |
| `client-projection.yaml`                           | What clients may see in client mode (a person's)       |
| `history/`, `jira/`                                | Git history, Jira issues and ticket links              |
| `ids/`                                             | Permanent endpoint and scenario ids (append-only)      |
| `tools/extract-<repo>/`                            | The extractor built for each source repo               |
| `tools/kit/kit-tools.mjs`                          | The kit's deterministic commands                       |
| `tools/kit/kit-graph.mjs`                          | Graph load, MCP server, triage and its evaluation      |
| `schemas/`                                         | JSON Schema for every data file                        |
| `prompts/`                                         | What to do, phase by phase                             |

## Commands

Run `node tools/kit/kit-tools.mjs help` for the full list. The ones you will
use most: `status`, `preflight`, `validate`, `next-batch`, `check-evidence`,
`check-verdicts`, `update-ledger`, `register-ids`, `render`, `sample`, and for
Phase 2 `diff`, `check-matches`, `plan-deltas`, `mark-changes` and
`check-deltas`.

`node tools/kit/kit-graph.mjs help` lists the Phase 3 and 4 commands: `ping`,
`load`, `serve`, `propose-projection` and `eval-plan`, `eval-context`,
`eval-judge`, `eval-score`. Its MCP server is how agents query the graph.

## Roles

Each role is a skill in the skill folders, and also a subagent where the
harness supports subagents: `backend-explorer`, `frontend-explorer`,
`capability-taxonomy`, `decipher`, `verifier`, and for Phase 2
`ticket-matcher`, `delta-writer` and `delta-verifier`, and for Phase 4
`triage-judge`. If a subagent is not
available, start a general one and tell it to load the skill of the same
name.
