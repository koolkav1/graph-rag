# Rules for every agent in this repository

This repository holds a capability catalogue generated from other
repositories. It is written by agents through pull requests and checked by
`kit-tools`. This file is installed by the graph-rag kit and replaced when the
kit is upgraded; put local notes in `AGENTS.local.md`.

## Start here

1. Install the dependencies first (`npm ci`, or `pnpm install
--frozen-lockfile`; `kit-install.json` names the package manager). The
   kit's commands come from `@graph-rag-kit/nx` in `node_modules`. Always
   run them as `npx --no kit-tools ...` and `npx --no kit-graph ...`:
   `--no` stops `npx` from downloading an unrelated package of the same
   name when they are not installed.
2. If `AGENTS.local.md` exists, read it: it holds this repository's own
   notes.
3. Run `npx --no kit-tools status`. It names the prompt to follow next.
4. Follow that prompt in `prompts/`. Each prompt starts with `preflight`; if
   preflight fails, stop and report what it names.

## Rules

1. **Source repositories are read-only.** Never edit, commit, push, branch or
   open a pull request in them. You may only run `git fetch` there, and check
   out commits through `kit-tools pin-sources`. The one exception is Phase 6:
   `kit-tools chat-pr` pushes one branch from a separate clone and opens one
   draft pull request in the frontend repo, which a person merges.
2. **Every change arrives as a pull request** in this repository. Never push
   to the main branch.
3. **Never edit rendered or tool-written files**: `snapshots/*/capabilities/**`,
   `snapshots/*/index.md`, `snapshots/*/changelog.*`,
   `snapshots/*/contracts/**` (written by `contracts`), `CHANGELOG.md`,
   `graph/loaded*.json`, `triage/eval/**` (except judgements the
   `triage-judge` role writes), `roadmap/signals.json`,
   `roadmap/roadmap.json`, `redesign/theme.css`, `redesign/DESIGN.md`,
   `redesign/tokens.provisional.json`, `redesign/*/stitch.json`,
   `redesign/*/designs/**`, `redesign/conventions/**`,
   `redesign/chat/pull-request.json`, `redesign/chat/pull-request.md`,
   `redesign/jobs/inputs.json`, `redesign/screens/inputs.json`, and in
   `apps/redesign-web` the kit's wiring (`src/redesign-base.css`,
   `.postcssrc.json` or `postcss.config.mjs`, the first imports of the
   stylesheet, the marked block in `eslint.config.mjs`, for Angular with
   NgRx SignalStore `src/app/devtools.ts`, `src/app/devtools.prod.ts` and
   the production build's file replacement, the Tailwind plugin
   in `vite.config.mts`, the `redesign-env` target and the targets that
   depend on it), with the pinned Tailwind and lint versions in
   `package.json`, the `REDESIGN_*` inputs in `nx.json` and the
   `.gitignore` line for the settings module `src/redesign-env.ts`, which
   the `redesign-env` target writes, and what `api-client` writes: the
   API client in `src/app/api/`, the e2e project's
   `src/support/mock-api.ts`, and in Next.js the `src/app/mock-api/` route;
   and what `chat-preview` writes: the chat designs preview in
   `src/app/preview/`. Change the data and run the
   tool again; for the app's wiring a person runs the generator again.
4. **Copy evidence snippets from the source file.** Never retype, tidy, shorten
   or merge lines. A check re-reads every snippet from git.
5. **`ids/` is append-only.** Never change, reorder or reuse an id.
6. **No memory between runs.** Do not read or write `MEMORIES.md` or any notes
   outside this repository. The repository is the only state.
7. **Kit-managed files are not yours to change**: `schemas/`, `prompts/`,
   the skill folders and agent wrappers, `kit-install.json`,
   `skills-lock.json`, this file, `CLAUDE.md` and
   `.github/workflows/capabilities-*.yml`. `kit-tools ci` fails when the
   prompts, schemas, this file, `CLAUDE.md` or the workflows differ from the
   installed kit, a skill differs from `skills-lock.json`, or the redesign
   app's wiring differs from the kit's. Never run a generator (`nx add`,
   `nx g ...`, including `nx g @graph-rag-kit/nx:init` and
   `nx g @graph-rag-kit/nx:redesign-web`) or `nx migrate` yourself, and
   never add or upgrade packages: installing and upgrading the kit and
   the redesign app is a person's pull request.
8. **Check before you commit**: `npx --no kit-tools validate`. Pull
   requests also run `kit-tools ci`, which you cannot skip.
9. **When something is not covered by your prompt, stop.** Open the pull
   request as a draft that says what failed. Do not improvise.
10. **Say which model you ran on** in every pull request description.
11. **Some files are a person's decisions**: `triage/labels.json` (hand-labelled
    triage outcomes), `client-projection.yaml` (what clients may see),
    `inputs/traffic.json` (requests per endpoint, exported from logs),
    `inputs/design/tokens.json` (the company theme),
    `redesign/inputs/claude-design/` (screens exported from Claude Design),
    the `decision` of every item in `roadmap/roadmap.json`,
    `redesign/screens/decision.json` (the screens a person approved for the
    redesign), and the installation of `apps/redesign-web` (a person runs
    the `redesign-web` generator; the settings in `.env`, `REDESIGN_*`, are
    theirs too). Never write or change them, except that
    `kit-graph propose-projection` creates the projection for a person to
    decide. A person sets roadmap decisions in a pull request of their own
    that changes nothing else under `roadmap/`, and approves the screens in
    one that changes nothing else under `redesign/screens/` or
    `redesign/jobs/`, each signed with their login; `check-pr` enforces it.

## Layout

| Path                                                | Holds                                                               |
| --------------------------------------------------- | ------------------------------------------------------------------- |
| `capabilities.config.yaml`                          | Source repos, snapshots, Jira settings                              |
| `snapshots/<label>/manifest.json`                   | The exact commits a snapshot was taken from                         |
| `snapshots/<label>/inventory/`                      | Extractor output per repo, and `join.json`                          |
| `snapshots/<label>/capabilities.yaml`               | The approved capability taxonomy                                    |
| `snapshots/<label>/ledger.json`, `run-config.json`  | Phase 1 or 2 progress and controls                                  |
| `snapshots/<label>/data/`                           | Evidence, scenarios and verifier verdicts per endpoint              |
| `snapshots/<label>/diff/`                           | Phase 2: what changed since the previous snapshot                   |
| `snapshots/<label>/data/deltas/`, `delta-verify/`   | Phase 2: scenario deltas and their audits                           |
| `snapshots/<label>/capabilities/`, `index.md`       | Rendered Markdown (never edit)                                      |
| `snapshots/<label>/changelog.md`, `.json`           | Rendered changelog of a later snapshot (never edit)                 |
| `CHANGELOG.md`                                      | Every changelog, newest first (rendered, never edit)                |
| `graph/loaded.json`                                 | Phase 3: what the graph store holds (written by load)               |
| `triage/labels.json`                                | Phase 4: hand-labelled triage outcomes (a person's)                 |
| `triage/eval/`                                      | Phase 4: triage evaluation against Jira history                     |
| `client-projection.yaml`                            | What clients may see in client mode (a person's)                    |
| `roadmap/signals.json`                              | Phase 5: gap signals from the graph (written by gaps)               |
| `roadmap/proposals.json`                            | Phase 5: items the `gap-analyst` role proposes                      |
| `roadmap/roadmap.json`                              | Phase 5: roadmap records; decisions are a person's                  |
| `inputs/traffic.json`                               | Optional requests per endpoint (a person's export)                  |
| `inputs/design/tokens.json`                         | Optional company theme, DTCG JSON (a person's)                      |
| `redesign/theme.css`, `redesign/DESIGN.md`          | Phase 5.5: the theme from the tokens (written by tool)              |
| `redesign/chat/brief.json`                          | Phase 5.5: what the design tool is asked to draw                    |
| `redesign/chat/designs/<screen>/`                   | Phase 5.5: each design and its normalized HTML                      |
| `redesign/inputs/claude-design/<screen>/index.html` | A screen a person exported from Claude Design (brief `key`)         |
| `redesign/chat/stitch.json`                         | Phase 5.5: the Stitch project and each screen (written by tool)     |
| `redesign/tokens.provisional.json`                  | Phase 5.5: a theme taken from the designs (written by tool)         |
| `redesign/conventions/<repo>.json`                  | Phase 6: the frontend's conventions (written by tool)               |
| `redesign/chat/pull-request.json`                   | Phase 6: the chat panel's draft pull request                        |
| `redesign/jobs/`                                    | Phase 6: job inputs (tool) and user jobs (a role)                   |
| `redesign/screens/inputs.json`                      | Phase 7: each job's ranking facts (written by tool)                 |
| `redesign/screens/ranking.json`                     | Phase 7: the jobs ranked by the `screen-ranker` role                |
| `redesign/screens/decision.json`                    | Phase 7: the screens a person approved (a person's)                 |
| `redesign/screens/brief.json`, `designs/<screen>/`  | Phase 7: what to draw per screen, and each design                   |
| `redesign/screens/stitch.json`                      | Phase 7: the Stitch project and each screen (written by tool)       |
| `apps/redesign-web`, `apps/redesign-web-e2e`        | Phase 7: the sample app and its smoke test (a person installs)      |
| `apps/redesign-web/src/app/api/`                    | Phase 7: the app's API client (written by `api-client`)             |
| `apps/redesign-web/src/app/<screen>/`               | Phase 7: a converted screen (the `screen-builder` role)             |
| `apps/redesign-web-e2e/src/<screen>.spec.ts`        | Phase 7: its acceptance tests, one per scenario of its job          |
| `apps/redesign-web-e2e/src/<screen>.verify.json`    | Phase 7: the `acceptance-verifier`'s reading of those tests         |
| `apps/redesign-web/src/app/mock-api/`               | Phase 7, Next.js: the route for the mock's answers (`api-client`)   |
| `apps/redesign-web-e2e/src/support/mock-api.ts`     | Phase 7: answers for the mock (written by `api-client`)             |
| `apps/redesign-web/src/app/preview/`                | Phase 7: the chat designs preview (written by `chat-preview`)       |
| `snapshots/<label>/contracts/openapi.yaml`          | Phase 8: the HTTP API contract, OpenAPI 3.1 (`contracts`)           |
| `snapshots/<label>/contracts/proto/`                | Phase 8: the gRPC services' `.proto` files, copied (`contracts`)    |
| `snapshots/<label>/contracts/data.json`             | Phase 8: the database objects the repos define (`contracts`)        |
| `snapshots/<label>/contracts/runtime.json`          | Phase 8: how each backend runs, without secrets (`contracts`)       |
| `snapshots/<label>/contracts/changes.json`          | Phase 8: what changed since the snapshot before (oasdiff, buf, kit) |
| `history/`, `jira/`                                 | Git history, Jira issues and ticket links                           |
| `ids/`                                              | Permanent endpoint and scenario ids (append-only)                   |
| `tools/extract-<repo>/`                             | The extractor built for each source repo                            |
| `kit-install.json`                                  | The kit version and the choices it was installed with               |
| `npx --no kit-tools`                                | The kit's deterministic commands (from `@graph-rag-kit/nx`)         |
| `npx --no kit-graph`                                | Graph load, MCP server, triage, its evaluation, gaps, Stitch        |
| `schemas/`                                          | JSON Schema for every data file                                     |
| `prompts/`                                          | What to do, phase by phase                                          |

## Commands

Run `npx --no kit-tools help` for the full list. The ones you will
use most: `status`, `preflight`, `validate`, `next-batch`, `check-evidence`,
`check-verdicts`, `update-ledger`, `register-ids`, `render`, `sample`, and for
Phase 2 `diff`, `check-matches`, `plan-deltas`, `mark-changes` and
`check-deltas`, for Phase 5 `check-roadmap`, `roadmap` and
`roadmap-report`, for Phase 5.5 `design-theme`, `check-brief` and
`normalize-design`, and for Phase 6 `detect-conventions`, `chat-scaffold`,
`check-chat`, `chat-pr`, `job-inputs` and `check-jobs`, and for Phase 7
`screen-inputs`, `check-screens`, `screens-report`,
`check-screens-brief`, `extract-types`, `check-redesign-web`,
`redesign-env` (which the app's `redesign-env` target runs), `api-client`,
`check-api-client`, `check-conversion`, `check-acceptance` and
`hash-file`, and for Phase 8 `extract-data`, `contracts` and
`check-contracts`.

`npx --no kit-graph help` lists the Phase 3 to 7 commands: `ping`,
`load`, `serve`, `propose-projection`, `eval-plan`, `eval-context`,
`eval-judge`, `eval-score`, `gaps` and `stitch`. Its MCP server is how
agents query the graph.

## Roles

Each role is a skill in the skill folders, and also a subagent where the
harness supports subagents: `backend-explorer`, `frontend-explorer`,
`capability-taxonomy`, `decipher`, `verifier`, and for Phase 2
`ticket-matcher`, `delta-writer` and `delta-verifier`, for Phase 4
`triage-judge`, for Phase 5 `gap-analyst`, for Phase 5.5 `design-brief`,
for Phase 6 `chat-panel-builder` and `job-analyst`, and for Phase 7
`screen-ranker`, `design-brief`, `screen-builder` and
`acceptance-verifier`. If a subagent is not
available, start a general one and tell it to load the skill of the same
name.
