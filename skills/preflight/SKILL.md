---
name: preflight
description: Checks that everything a phase needs is in place before the phase starts (config, source clones, refs, extractors, Jira access, models, design tools) and explains what to do about each failure. Use at the start of every phase prompt.
---

# Preflight

Run the check for the phase you are about to start:

    npx --no kit-tools preflight --phase <bootstrap|extract|history|taxonomy|phase1|phase2-changes|phase2|graph|triage-eval|serve|roadmap|design|chat|jobs|redesign|types|convert|contracts> [--snapshot <label>]

The graph phases (`graph`, `triage-eval`, `serve`, `roadmap`) need no source clones; they
check the graph store, the embedding model and, through
`kit-graph ping`, that both answer. The redesign phases
(`design`, `chat`, `jobs`, `redesign`) need the roadmap decided; `chat` also needs the
frontend clone, its target branch and `gh`. `redesign` is Phase 7's: it
needs the Phase 5.5 theme and the Phase 6 jobs, and checks Stitch only
once a person has approved the screens. `types` is Phase 7's too
(`prompts/phase7-types.md`): the screens brief, the brief snapshot's
manifest, and a clone and an extractor for each repo whose inventory lacks
the shapes of the endpoints the brief names. `convert` is Phase 7's last
(`prompts/phase7-convert.md`): the installed app, its API client as
`api-client` writes it, the `screen-builder` and rules skills, and the
next screen to convert. `contracts` is Phase 8's
(`prompts/phase8-contracts.md`): the snapshots that get a contract, a
clone per repo, an extractor for each repo whose inventory lacks shapes, or
its database and runtime sections, in one of them, and the pinned
`oasdiff` and `buf`.

Read every line. Each is `ok`, `warn` or `FAIL`.

- **FAIL**: stop. Do not work around it. Report the line and what would fix it,
  from the table below, as a draft pull request or as your final message.
- **warn**: continue, and copy the line into your pull request description.
- **ok**: nothing to do.

| Check                            | Usual fix                                                                                                                               |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `node`                           | Use Node.js 24 or newer                                                                                                                 |
| `capabilities repo`              | Run from the capabilities repo root; it needs an `origin` remote                                                                        |
| `nx workspace`                   | This is not the Nx workspace the kit needs: stop; a person creates it as the kit README says                                            |
| `kit`                            | The kit is not installed, or `kit-install.json` is from another version: stop; a person installs or upgrades it                         |
| `config`                         | Fix `capabilities.config.yaml` as the message says                                                                                      |
| `repo <id>`                      | Clone it: `npx --no kit-tools clone-sources` (needs `APP_REPOS_TOKEN` for private repos)                                                |
| `ref <id>@<label>`               | `git -C <clone> fetch --tags origin`, or correct the ref in the config                                                                  |
| `extractor <id>`                 | Follow `prompts/0.2-build-extractor.md` for that repo first                                                                             |
| `jira`                           | Set `JIRA_API_TOKEN` (and `JIRA_EMAIL` for Cloud), or put an export in `inputs/jira/`                                                   |
| `MODEL_*`                        | Set the model variables; judgement roles need a strong model (see the kit README)                                                       |
| `manifest`, `ledger`, `taxonomy` | Finish the earlier phase that creates them; `status` says which                                                                         |
| `EMBEDDING_PROVIDER`             | A person chooses the embedding provider and model; there is no default. Never pick one yourself                                         |
| `NEO4J_*`, `graph store`         | Set the database settings, or start a local Neo4j (the `graph-load` skill)                                                              |
| `embedding model`                | The provider rejected the call: check the model id, endpoint, key or identity                                                           |
| `graph`                          | The graph is missing or behind the files: follow `prompts/phase3-graph.md`                                                              |
| `kit-graph`                      | The kit is not installed: a person runs `npx nx add @graph-rag-kit/nx`                                                                  |
| `client projection`              | Run `kit-graph propose-projection`; a person decides it before client mode starts                                                       |
| `triage model`                   | A warning only: without `LLM_*` the service is off, and the `triage-judge` role judges instead                                          |
| `triage evaluation`              | Phase 5 places asks by their triage: follow `prompts/phase4-triage-eval.md` first                                                       |
| `traffic`                        | A warning only: a person may export `inputs/traffic.json` from the logs; never write it yourself                                        |
| `roadmap`                        | Retire and merge items wait for a person; nothing is designed until they are decided                                                    |
| `tokens`                         | A warning only: without `inputs/design/tokens.json` the theme is provisional. Never write tokens                                        |
| `stitch`                         | Set `STITCH_API_KEY`, or ask a person to export every screen from Claude Design (D35)                                                   |
| `chat`, `target branch`          | Set `chat.repo` and `chat.targetBranch` in the config; fetch the branch in the frontend clone                                           |
| `chat designs`                   | Follow `prompts/phase55-design.md` first                                                                                                |
| `theme`                          | Phase 7 needs `redesign/theme.css`: follow `prompts/phase55-design.md` first                                                            |
| `jobs`                           | Phase 7 ranks checked jobs: follow `prompts/phase6-jobs.md` first                                                                       |
| `screens`                        | A warning until a person approves the screens in `redesign/screens/decision.json`; never write it yourself                              |
| `screens brief`                  | Phase 7's shapes follow the designs: follow `prompts/phase7-design.md` first                                                            |
| `redesign app`                   | A person installs it with `npx nx g @graph-rag-kit/nx:redesign-web`; never run a generator. A warning for `types`, a FAIL for `convert` |
| `api client`                     | Run `npx --no kit-tools api-client` and commit everything it writes, as `status` says; never edit what it writes                        |
| `next screen`                    | A warning when every approved screen is converted: there is nothing to convert; stop                                                    |
| `shape <endpoint>`               | A warning only: the type is unresolved; the mock API cannot serve that endpoint. Never write a shape yourself                           |
| `snapshots`                      | No snapshot has a ledger yet: Phases 0 to 2 come first                                                                                  |
| `shapes <repo>@<label>`          | A warning: run `extract-types` for that snapshot, as `prompts/phase8-contracts.md` says. A FAIL when the repo has no extractor          |
| `data <repo>@<label>`            | A warning: run `extract-data` for that snapshot, as `prompts/phase8-contracts.md` says. A FAIL when the repo has no extractor           |
| `oasdiff`, `buf`                 | A person installs `oasdiff` at the pinned version on PATH; `buf` comes with the kit (`npm ci`). Never install either yourself           |
| `gh`                             | Install the GitHub CLI and sign in with a token that may push one branch to the frontend repo                                           |
| `write access`                   | A warning only: `chat-pr` pushes one branch to the frontend repo, the kit's only write to a source                                      |
| `skill <name>`                   | A warning only: a person runs the command in the detail (`--frameworks` lists every set to keep, D21)                                   |
| `framework skills`               | A warning only: the kit has no skills for that framework (D30); there is nothing to install                                             |
