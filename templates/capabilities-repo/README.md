# Capability catalogue

A catalogue of what the product does, generated from its source code, git
history and Jira, with every behaviour scenario linked to the source lines it
came from. Built with the graph-rag kit; see `kit.lock` for the version.

## Read it

Open `snapshots/<label>/index.md` for the capability list of a release, then
any file under `snapshots/<label>/capabilities/`. Each scenario links to the
exact source lines that support it. Scenarios marked `observed` describe what
the code does, which is not necessarily what was intended.

## How it is built

1. Extractors (one per source repo, in `tools/extract-<repo>/`) list every
   entry point, screen and database object. They are programs, not models.
2. Agents collect verbatim evidence per entry point, write scenarios from it,
   and a second agent audits each scenario against the evidence.
3. `kit-tools` checks every snippet against git, every verdict against the
   evidence, and renders the Markdown. Pull requests cannot merge unless the
   `checks` workflow passes.
4. People approve the taxonomy and review a sample of every batch.

## Run it

`node tools/kit/kit-tools.mjs status` says what to do next. Agents follow
`AGENTS.md` and the prompt that `status` names.

## Set up once

- Secrets: `APP_REPOS_TOKEN` (read access to the source repos) for the checks
  workflow. For unattended agent runs also `ANTHROPIC_API_KEY` and
  `AGENT_GITHUB_TOKEN`, and set the variable `AGENT_RUNS_ENABLED` to `true`.
- Protect the main branch and make the `checks` workflow a required check.
- Turn on automatic deletion of merged branches; `next-batch` treats an open
  `batch/*` branch as a batch waiting for review.
