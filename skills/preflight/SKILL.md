---
name: preflight
description: Checks that everything a phase needs is in place before the phase starts (config, source clones, refs, extractors, Jira access, models) and explains what to do about each failure. Use at the start of every phase prompt.
---

# Preflight

Run the check for the phase you are about to start:

    node tools/kit/kit-tools.mjs preflight --phase <bootstrap|extract|history|phase1> [--snapshot <label>]

Read every line. Each is `ok`, `warn` or `FAIL`.

- **FAIL**: stop. Do not work around it. Report the line and what would fix it,
  from the table below, as a draft pull request or as your final message.
- **warn**: continue, and copy the line into your pull request description.
- **ok**: nothing to do.

| Check                            | Usual fix                                                                                          |
| -------------------------------- | -------------------------------------------------------------------------------------------------- |
| `node`                           | Use Node.js 24 or newer                                                                            |
| `capabilities repo`              | Run from the capabilities repo root; it needs an `origin` remote                                   |
| `config`                         | Fix `capabilities.config.yaml` as the message says                                                 |
| `repo <id>`                      | Clone it: `node tools/kit/kit-tools.mjs clone-sources` (needs `APP_REPOS_TOKEN` for private repos) |
| `ref <id>@<label>`               | `git -C <clone> fetch --tags origin`, or correct the ref in the config                             |
| `extractor <id>`                 | Follow `prompts/0.2-build-extractor.md` for that repo first                                        |
| `jira`                           | Set `JIRA_API_TOKEN` (and `JIRA_EMAIL` for Cloud), or put an export in `inputs/jira/`              |
| `MODEL_*`                        | Set the model variables; judgement roles need a strong model (see the kit README)                  |
| `manifest`, `ledger`, `taxonomy` | Finish the earlier phase that creates them; `status` says which                                    |
