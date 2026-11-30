# graph-rag kit

Build an evidence-backed map of what your product does, from its source code,
git history and Jira, then put a vendor-neutral Graph RAG, a triage assistant
and AI-generated redesign samples on top of it.

The kit is a set of prompts, agent skills and deterministic tools. You run it
against your own repositories; it writes everything to a private
**capabilities repo** through pull requests that you review. Nothing about your
product ever comes back to this repo.

> **Status:** early. The foundation is in place: configuration, the skill
> installer and the repo hygiene checks. Phase prompts and tools land next, in
> the order below. See [docs/DECISIONS.md](docs/DECISIONS.md) for the full
> design.

## How it works

Compilers and parsers extract facts from your code. Models only turn those
facts into readable capabilities and Gherkin scenarios, and every claim cites
a snippet that a script re-reads from git. A second model audits the first.
CI checks act as gates, and every batch of work is one pull request.

| Phase | What you get                                                                                                          |
| ----- | --------------------------------------------------------------------------------------------------------------------- |
| 0     | Inventory of every entry point, screen and database object per release, plus git and Jira history                     |
| 1     | Capability catalogue and behaviour scenarios for your baseline release                                                |
| 2     | A changelog per release, ticket by ticket, including code changes no ticket explains                                  |
| 3     | A knowledge graph (Neo4j) with vector and full-text search                                                            |
| 4     | An MCP server over the graph, and a triage assistant: bug, regression, feature request, works as designed, or unclear |
| 5     | Gap analysis and roadmap: repeated asks, unfinished features, candidates to retire or merge                           |
| 5.5   | Designs for a chat and query panel inside your existing app                                                           |
| 6     | That chat panel built into your existing frontend, as a draft pull request                                            |
| 7     | Five redesigned screens as a working sample app, in your choice of framework                                          |

Releases are configured as **snapshots**: a label plus the branch, tag or
commit in each repo. Phase 1 builds the baseline from the first one; Phase 2
walks forward by diff.

## What you need

- Node.js 24 or newer, and git
- One or more source repositories (backend, frontend, database), read access only
- An empty repository to become your capabilities repo
- Jira access through the Atlassian MCP server, an API token, or an export file
- An agent harness: Cursor (cloud agents and automations), Claude Code, GitHub
  Copilot, Codex, Gemini CLI or OpenCode
- For Phases 3 and 4: Neo4j, and an embedding model from any provider
- For Phases 5.5 to 7: a Google Stitch API key

## Quick start

Today you can install the kit's skills into a repository:

```sh
git clone https://github.com/<owner>/graph-rag && cd graph-rag
cp .env.example .env    # fill in what you have; every value is explained inline
./scripts/install-skills.sh --target ../my-capabilities-repo
./scripts/install-skills.sh --target ../my-capabilities-repo --frameworks angular --design
./scripts/install-skills.sh --target ../my-capabilities-repo --check
```

The installer copies skills into `.agents/skills`, `.claude/skills`,
`.cursor/skills` and `.github/skills`, so every harness finds them, and writes
`skills-lock.json` and `kit.lock` so you can see exactly what was installed
and from where. Run it with no arguments for all options.

Prompt 0.1 will do this for you once the phase prompts land.

## Harness support

| Harness                     | Skills folder it reads                                    | How runs start                      |
| --------------------------- | --------------------------------------------------------- | ----------------------------------- |
| Cursor                      | `.cursor/skills` (automations load only committed skills) | Automation on merged PR, or by hand |
| Claude Code                 | `.claude/skills`                                          | GitHub Actions workflow, or by hand |
| GitHub Copilot              | `.github/skills`                                          | By hand, or the cloud agent         |
| Codex, Gemini CLI, OpenCode | `.agents/skills`                                          | By hand                             |

Every phase prompt reads its own progress from the capabilities repo, so it can
be restarted at any point and does not care what started it.

## Choosing models

Model choice is configuration: set `MODEL_BUILDER`, `MODEL_READER` and
`MODEL_VERIFIER` in `.env`. Tools, extractors and evidence collection run well
on cheaper coding models. The roles that need judgement (naming capabilities,
writing and verifying scenarios, matching tickets to code, writing design
briefs) need strong models, and the verifier should come from a different
model family than the reader where your harness allows it.

**Recommended for judgement roles, as of 2026-11:** Fable 5.2, Opus 5.5,
Gemini Argon, Neo and Carbon, Astra, Sol, Muse Wonder Full, Kimi K3.1 Pro and
Qwen 4 Max.

Skills are still written so weaker models can follow them: numbered steps,
explicit "done when" checks, scripts for anything deterministic and
schema-validated output. Every pull request records which model each role
actually ran on.

## About the redesign samples

Phases 5.5 to 7 use Google Stitch (or Claude Design, by hand) to generate
screens, then turn them into a working app in Angular, React, Vue, Next.js,
Astro or Svelte, with Tailwind and light and dark themes, optionally in your
company's design tokens.

**These designs will not be perfect.** Stitch is known to hallucinate. Treat the
first five screens as a better starting point for how the new app could look,
not as a specification. The generated app shows a banner saying so.

## Roadmap

- Phase prompts and tools, in phase order
- Graph stores beyond Neo4j (Amazon Neptune, Azure Cosmos DB, Google Spanner
  Graph). The kit talks to the graph through one interface, so each is a new
  adapter.
- More stack profiles for extractors

Want the kit to support something else? [Open an issue](../../issues) and we
will do our best.

## Developing the kit

This is an [Nx](https://nx.dev) workspace. Run tasks through Nx:

```sh
npm ci
npx nx run kit:test:scripts     # installer, vendoring and deny-list tests
npx nx run kit:check:vendor     # vendored skills match their pinned upstream
npx nx run kit:check:deny-list  # no private terms (needs .private/deny-list.txt)
```

To refresh a vendored skill, change its `sha` in `skills/manifest.json`, run
`npx nx run kit:vendor-skills`, read the diff and commit.

Keep this repo free of anything private: put your own deny-list terms (company
and product names, Jira keys, internal hosts), one per line, in
`.private/deny-list.txt` locally and in a `DENY_LIST` repository secret for CI.
`git config core.hooksPath scripts/hooks` enables the pre-commit check.

## Licence

MIT. Third-party skills under `skills/vendor/` keep their own licences; see
[skills/vendor/NOTICE.md](skills/vendor/NOTICE.md).
