# graph-rag kit

Build an evidence-backed map of what your product does, from its source code,
git history and Jira, then put a vendor-neutral Graph RAG, a triage assistant
and AI-generated redesign samples on top of it.

The kit is a set of prompts, agent skills and deterministic tools. You run it
against your own repositories; it writes everything to a private
**capabilities repo** through pull requests that you review. Nothing about your
product ever comes back to this repo.

> **Status:** Phases 0 to 8 are ready: bootstrap, extractors, git and Jira
> history, the capability taxonomy, evidence-backed scenarios, the walk from
> release to release with a changelog per release, the knowledge graph, the
> MCP server and triage service with an evaluation against Jira history,
> the gap analysis with a roadmap a person signs off, the chat panel's
> designs and draft pull request, the first screens of a redesigned app,
> and the API, data and runtime contracts of every release. Later phases land in order. See [docs/DECISIONS.md](docs/DECISIONS.md) for
> the design.

## How it works

Compilers and parsers extract facts from your code. Models only turn those
facts into readable capabilities and Gherkin scenarios, and every claim cites
a snippet that a script re-reads from git. A second model audits the first.
CI checks act as gates, and every batch of work is one pull request.

| Phase | What you get                                                                                                            |
| ----- | ----------------------------------------------------------------------------------------------------------------------- |
| 0     | Inventory of every entry point, screen and database object per release, plus git and Jira history                       |
| 1     | Capability catalogue and behaviour scenarios for your baseline release                                                  |
| 2     | A changelog per release, ticket by ticket, including code changes no ticket explains                                    |
| 3     | A knowledge graph (Neo4j) with vector and full-text search                                                              |
| 4     | An MCP server over the graph, and a triage assistant: bug, regression, feature request, works as designed, or unclear   |
| 5     | Gap analysis and roadmap: repeated asks, unfinished features, candidates to retire or merge                             |
| 5.5   | Designs for a chat and query panel inside your existing app                                                             |
| 6     | That chat panel built into your existing frontend, as a draft pull request                                              |
| 7     | Five redesigned screens as a working sample app, in your choice of framework                                            |
| 8     | The contracts of every release: OpenAPI 3.1 and `.proto` files for the API, the database, the runtime, and what changed |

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
- For Phases 3 and 4: Neo4j 5.13 or newer (Docker on a laptop is enough to
  start), and an embedding model from any provider: Bedrock, Azure AI
  Foundry, Vertex AI, an OpenAI-compatible API or a local server. There is no
  default; Phase 3 stops until you choose one. A model for the triage service
  is optional: without one, the agents in your harness do the judging
- For Phases 5.5 to 7: a Google Stitch API key (or a person exporting screens
  from Claude Design), and for Phase 6 the GitHub CLI with a token that may
  push one branch to the frontend repo
- For Phase 8: [oasdiff](https://github.com/oasdiff/oasdiff) 1.42.0 on the
  `PATH` where agents run (or named in `OASDIFF_BIN`); buf comes with the
  kit

## Quick start

The kit is an Nx plugin, `@graph-rag-kit/nx`. The capabilities repo is an Nx
workspace that installs it.

1. Create an empty private repository for the capability catalogue (the
   capabilities repo), with no README, licence or `.gitignore`.
2. Create the workspace, add the kit and push. A person runs this; an agent
   should not, because `create-nx-workspace` changes what it builds when it
   detects one:

   ```sh
   npx create-nx-workspace@24 capabilities --preset=apps --nxCloud=skip --defaultBase=main
   cd capabilities
   npx nx add @graph-rag-kit/nx
   git add -A && git commit -m "Add graph-rag kit"
   git remote add origin <empty repo url>
   git push -u origin main
   ```

   npm and pnpm (`--packageManager=pnpm`) are tested; yarn and bun are not.
   `nx add` installs the defaults; Nx does not pass options through it. To
   choose, run `init` before committing, for example
   `npx nx g @graph-rag-kit/nx:init --frameworks angular --design --harnesses claude,cursor`
   (`--harnesses` from `agents`, `claude`, `cursor`, `github`).

3. Fill in the settings: copy `.env.example` (the kit installed it; the
   same file is [.env.example](.env.example) here) to `.env`, or put them in
   Cursor secrets. The role wrappers take their models from `MODEL_*` there,
   so once `.env` is filled in, run `npx nx g @graph-rag-kit/nx:init` again
   and commit what changed.
4. Give an agent the prompt **"Follow prompts/0.1-bootstrap.md"** in the
   capabilities repo. It writes `capabilities.config.yaml`, clones the
   source repos and opens the first pull request.
5. After that, one instruction covers every step: **"Follow
   prompts/continue-flow.md"**. It runs `kit-tools status`, which names the
   next prompt, or the next decision a person has to make.

`nx add` copies the skills into `.agents/skills`, `.claude/skills`,
`.cursor/skills` and `.github/skills`, writes subagent files for the roles
(`.cursor/agents`, `.claude/agents`, `.github/agents`) with the models in
`MODEL_*` (from the environment or `.env`), and installs the schemas, the prompts, `AGENTS.md`, a
`capabilities:ci` target and two workflows: `capabilities-checks` (the gates)
and `capabilities-agent-continue` (optional unattended runs). An `AGENTS.md`
or `CLAUDE.md` the workspace already had moves to `AGENTS.local.md`.
`kit-install.json` and `skills-lock.json` record exactly what was installed.
The commands are `npx --no kit-tools` and `npx --no kit-graph`.

To upgrade, in a pull request of its own:

```sh
npx nx migrate @graph-rag-kit/nx@latest
npx nx migrate --run-migrations
```

Every release's migration replaces the kit-owned files with its own, and
`kit-tools ci` fails if they differ from the installed version afterwards.
Once Phase 8 has run, also run `npx --no kit-tools contracts --snapshot
<label>` for each snapshot in order (a release that changes what it writes
fails `check-contracts` until then; one that moves the oasdiff pin needs it
installed again). After upgrading to the version that adds the data and
runtime contracts, every inventory lacks the `database` and `runtime`
sections, so `status` returns to Phase 8 and `contracts` and
`check-contracts` refuse until the extractors are extended and
`kit-tools extract-data` is run (prompt `phase8-contracts`); a
`changes.json` written before that version is rewritten by running
`contracts` again.

Once the sample app exists, also run `npx --no kit-tools api-client` (once
it has its API client) and `npx --no kit-tools chat-preview`, and commit
what they change: ci compares both with what the installed kit
writes. An app made before the chat designs preview also needs
`import { previewRoutes } from '../redesign-env';` in its route table and
`...previewRoutes` as the last route; `check-chat-preview` names the file.

### The flow

| Prompt                | What it produces                                                            |
| --------------------- | --------------------------------------------------------------------------- |
| `0.1-bootstrap`       | The capabilities repo, configured                                           |
| `0.2-build-extractor` | One compiler-based extractor per source repo, with tests                    |
| `phase0-extract`      | The inventory of a snapshot: entry points, screens, calls, database objects |
| `phase0-history`      | Git history, Jira issues and ticket links                                   |
| `phase1-taxonomy`     | The capability taxonomy, for a person to approve                            |
| `phase1-batch`        | Evidence, scenarios and verdicts for one batch of entry points              |
| `phase2-changes`      | What changed in the next snapshot, new endpoints placed, tickets matched    |
| `phase2-batch`        | Scenario deltas for one batch of changed entry points, and the changelog    |
| `phase3-graph`        | The knowledge graph, loaded from the catalogue's records                    |
| `phase4-triage-eval`  | The triage measured against Jira history                                    |
| `phase4-serve`        | The MCP server for your agents, and the client projection for a person      |
| `phase5-roadmap`      | Gap signals from the graph, and roadmap items for a person to decide        |
| `phase55-design`      | The chat panel's designs, mapped onto your theme tokens                     |
| `phase6-chat`         | The chat panel in your frontend, as one draft pull request                  |
| `phase6-jobs`         | Use cases and user jobs per role, derived from the capabilities             |
| `phase7-screens`      | The user jobs ranked, and five screens proposed for a person to approve     |
| `phase7-design`       | The approved screens' designs, mapped onto your theme tokens                |
| `phase7-types`        | The request and response shapes of the screens' endpoints                   |
| `phase7-convert`      | One screen in the sample app, with an acceptance test per scenario          |
| `phase8-contracts`    | The contracts of every snapshot, and what changed between them              |
| `continue-flow`       | Whichever of the above comes next                                           |

Every prompt ends in a pull request. A person merges taxonomy and batch pull
requests after reading the sample each one lists, decides every
medium-confidence ticket match, hand-labels the triage outcomes Jira cannot
express, decides what clients may see, decides every roadmap item, judges
the chat designs, and reviews and merges the chat panel's draft pull
request.

## Using the graph (Phases 3 and 4)

The graph holds only what the catalogue's records say: capabilities,
endpoints, screens, every version of every scenario per release, the tickets,
pull requests and commits behind each change, and the changes no ticket
explains. Nothing is extracted from prose. It has vector and full-text
indexes for hybrid search.

`kit-graph serve --stdio` gives the agents in your harness these MCP tools:
`list_capabilities`, `get_capability`, `search_scenarios`, `scenario_history`,
`trace_ticket`, `find_similar_tickets`, `untracked_changes`, and for triage
`triage_context` and `triage_classify`.

Triage sorts a report into **bug**, **regression**, **feature request**,
**works as designed** or **unclear**, with the evidence for each. A model only
reads the report against the retrieved scenarios and quotes what it relies
on; code checks the quotes and decides the outcome. Unclear is a real answer:
where only code-derived scenarios apply, nobody has said whether the
behaviour is intended, and triage says so and asks back.

Hosted, one container image serves the MCP endpoint and the triage service
behind any OIDC provider; tenant and role come from the token, never from
model input. A client mode serves only the capabilities and approved
scenarios a person allowed for each tenant. Recipes for AWS, Azure and
Google Cloud are in [docs/deploy/](docs/deploy/README.md).

## Gap analysis and roadmap (Phase 5)

A graph of what exists cannot list what is missing by itself, so
`kit-graph gaps` reads six signals against it, all computed by a script:

| Signal                     | From                                                                                                |
| -------------------------- | --------------------------------------------------------------------------------------------------- |
| Repeated asks              | Unmet feature asks and works-as-designed reports placed in one capability, from two or more clients |
| Declined or parked tickets | Asks resolved without being done, or still open, that no scenario matches                           |
| Asymmetry                  | A resource that can be created but never read back or edited                                        |
| Single-client capabilities | Capabilities whose code came in through asks from one client                                        |
| Orphans                    | UI endpoints no screen calls and no traffic reaches (traffic from an optional export of your logs)  |
| Duplicates                 | Near-identical scenarios in different capabilities                                                  |

Webhooks, jobs, partner and public APIs and health checks have no screen by
design: their entry-point class keeps them off the retire list, and so do
endpoints your logs show traffic for; the check reads the inventory and the
traffic export itself. A `gap-analyst` agent groups the asks,
names each roadmap item, types it (build, generalise, merge or retire) and
sizes it from the code the capability touches, quoting the tickets and
scenarios it relies on; a script checks every citation and quote. A person
then accepts, rejects or defers each item in a pull request of their own,
signed with their login and naming the evidence hash they read; a decision
counts only for that evidence. Set `ROADMAP_DECIDERS` and code-owner review
on the roadmap file, so only those people can decide. Market needs,
competitors and strategy stay outside the graph: that is the product owner's
judgement, with the roadmap as the evidence.

## The chat panel and user jobs (Phases 5.5 and 6)

Once every retire and merge item is decided, a `design-brief` agent writes
what to draw: a chat panel docked in your existing app, one state per answer
the triage service gives, with example questions quoted from your scenarios
(a script checks every quote). `kit-graph stitch` sends each state to Google
Stitch through its SDK; generation takes minutes, so the runner polls when a
connection drops, backs off on rate limits and resumes where it stopped.
Screens a person exports from Claude Design take the same route.
`kit-tools normalize-design` then turns Stitch's Tailwind v3 output into your
theme: every colour, font and corner radius is mapped onto a token from
`inputs/design/tokens.json` (W3C Design Tokens), and any value no token holds
fails the design. Without tokens, the design tool's palette becomes a
provisional theme.

Phase 6 reads your frontend's own conventions from its source (framework
version, state library, styling, component patterns), and a
`chat-panel-builder` agent writes the panel in them, in a clone at the
branch you name. `kit-tools check-chat` checks every file: only the chat
folder and the wiring, no new dependencies, the kit's chat client unchanged,
the conventions followed. One draft pull request results, the only write
the kit ever makes to a source repo; a person merges it. The panel asks the
triage service what the current screen does and sends problem reports to it
through your app's own sign-in; the service decides what staff and each
client tenant may see. Separately, a `job-analyst` agent groups the
capabilities into user jobs per role, with use cases citing the scenarios;
only roadmap items a person accepted shape them.

## The first screens of the redesign (Phase 7)

A script gathers each user job's Jira ticket volume, the clients asking and
the entry points it covers. A `screen-ranker` agent ranks every job with a
reason, and the first five become the proposed screens, one per job; a
script fails a ranking that puts a job above one that beats it on every
measure without saying why. A person then approves the five or swaps other
jobs in, in `redesign/screens/decision.json`, signed with their login and
naming the evidence hash they read, in a pull request of their own; set
`SCREEN_DECIDERS` (or rely on `ROADMAP_DECIDERS`) and code-owner review on
that file. Nothing is designed until then. The approved screens are drawn
by the same route as the chat panel: a `design-brief` agent, Stitch or
Claude Design, and `normalize-design` onto your theme. Then a person
installs the sample app, `apps/redesign-web`, with the plugin's
`redesign-web` generator (`REDESIGN_FRAMEWORK`: Angular, React, Next.js or
Vue, made by the framework's official Nx plugin). It writes Tailwind v4 on
your theme, lint rules that allow only the theme's colours and no arbitrary
values, plus the app's code rules (a spec per unit among them) and a ban
on reaching the network outside its API client, a light/dark toggle that
follows the system setting,
the disclaimer banner and a Playwright smoke test in both themes, and
`kit-tools ci` holds that wiring to the installed kit. The extractors add
the request and response shapes of every endpoint to the inventory
(`kit-tools extract-types`), and `kit-tools api-client` generates the
app's API client from them: one typed method per endpoint the screens
call, a mock API inside the app that answers with samples of those types,
and a REST transport that `REDESIGN_API_URL` switches on; ci holds the
client to what the command writes. Then a `screen-builder` agent converts
one approved screen per pull request into the app, through the screen's
own view of the client, with a Playwright acceptance test for every
scenario of the screen's job, each telling the mock what to answer. An
`acceptance-verifier` agent that did not write them quotes, for every
step, the test lines that carry it out; `kit-tools check-conversion`
checks the tests and the quotes, and the shipped workflow runs the tests
and checks their results (`kit-tools check-acceptance`). Built with
`REDESIGN_PREVIEW_CHAT=true`, the app also shows the chat panel's designs
at `/preview/chat`, drawn with its theme, for review
(`kit-tools chat-preview` writes those pages from them).

## The contracts of every release (Phase 8)

After Phase 7, `kit-tools contracts` writes each snapshot's API contract
into `snapshots/<label>/contracts/`, from the inventories, the taxonomy and
the source at that snapshot's commit; no model fills a field: an
`openapi.yaml` (OpenAPI 3.1) with every HTTP endpoint's path, method,
parameters, request and response shapes, required roles and capability,
plus the other entry points (jobs, messages) in `x-entry-points`; and, for
a gRPC service, its `.proto` files copied as they were at that commit.
Every element cites the source lines it came from, which ci re-reads (a
library type, with no source in your repos, is marked `x-library`
instead). The
inventory records no status codes, media types or validation rules, so
the contract states none: every response is `default` and every body
JSON. From the second snapshot on, `changes.json` records what changed,
from [oasdiff](https://github.com/oasdiff/oasdiff) for the OpenAPI
(breaking changes flagged) and `buf breaking` for the `.proto` files, and
the changelog shows it. `kit-tools check-contracts` holds `openapi.yaml`
to the OpenAPI schema and `data.json` and `runtime.json` to their own
schemas, and every contract to the inventory both ways and to what the
tools write now.

Beside it, `data.json` holds the database objects your repos define (tables
with columns, keys, checks and indexes; views; procedures and functions;
triggers): views, routines and triggers with their definitions; tables,
views and routines with what uses them. `runtime.json` holds how each
backend connects to its database (engine, driver, sign-in method, the
settings it reads, by name, never their values), how callers sign in,
and how tenants are kept apart. Both come from two optional inventory
sections the extractor fills from source (`kit-tools extract-data` adds
them to a committed inventory); a fact the source does not say is
`unresolved`, with the reason. `changes.json` holds the kit's own diff of
both. The graph then loads the contracts, so the MCP tool `get_capability`
tells internal callers what each endpoint takes and returns and which
database objects it uses. `buf` comes with the kit; `oasdiff` 1.42.0 is
a person's install (the shipped `capabilities-checks` workflow installs
it).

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
screens, then turn them into a working app in Angular, React, Vue or
Next.js (an Nx app in the capabilities repo), with Tailwind and light and dark themes, optionally in your
company's design tokens.

**These designs will not be perfect.** Stitch is known to hallucinate. Treat the
chat panel's designs and the first five screens as a better starting point
for how the app could look, not as a specification. Every design pull request
says so, and the generated app shows a banner saying so.

## Roadmap

- Phase prompts and tools, in phase order (the backend's data and runtime
  contracts are done; next: `kit-tools introspect-db`, read-only catalog
  reads of a database merged into `data.json`)
- Endpoints the approved screens' designs assume but the backend lacks,
  such as a list of a month's invoices for closing the month, or a read of
  a refused credit note for explaining it: Phase 7 converts a screen with
  the endpoints the brief names, and the gap shows only in the screen's
  pull request
- A real chat panel in the sample app, talking to the triage service, once
  the app has a real backend to sit beside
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
npx nx run-many -t build typecheck test -p tools graph nx  # kit-tools, kit-graph (incl. the end-to-end example; needs oasdiff 1.42.0 on PATH) and the plugin
npx nx run nx-e2e:e2e           # the plugin from a local registry, set up as in the Quick start (npm, and pnpm if installed), then the sample app and the recorded converted app; KIT_E2E_FRAMEWORKS=angular,react,vue,next picks the frameworks, KEEP_E2E=1 keeps the workspaces
npx nx run kit:test:scripts     # installer, kit-file, vendoring and deny-list tests
npx nx run kit:check:vendor     # vendored skills match their pinned upstream
npx nx run kit:check:deny-list  # no private terms (needs .private/deny-list.txt)
```

The graph tests use an in-memory store. To run the store contract and the
end-to-end journey against a real Neo4j as well (optional, never in CI; it
clears the database):

```sh
docker run -d --rm -p 17687:7687 -e NEO4J_AUTH=neo4j/kit-test-password neo4j:5.26-community
NEO4J_TEST_URI=bolt://localhost:17687 NEO4J_TEST_PASSWORD=kit-test-password npx nx run graph:test
```

| Path                           | Holds                                                               |
| ------------------------------ | ------------------------------------------------------------------- |
| `packages/tools/`              | `kit-tools`: the deterministic commands and the JSON schemas        |
| `packages/graph/`              | `kit-graph`: graph loader, Neo4j adapter, MCP server, triage, image |
| `packages/nx/`                 | `@graph-rag-kit/nx`: the published plugin (`init`, migrations)      |
| `packages/nx-e2e/`             | The plugin's end-to-end test against a local registry               |
| `prompts/`                     | The phase prompts installed into capabilities repos                 |
| `skills/`                      | The kit's own skills, the manifest, and vendored third-party skills |
| `templates/capabilities-repo/` | `AGENTS.md`, workflows and starter files                            |
| `examples/invoicing/`          | An invented product the end-to-end test runs against                |
| `scripts/`                     | Skill installer, kit-owned files, vendoring, hygiene checks         |
| `docs/`                        | Decisions, and deployment recipes per cloud                         |

To refresh a vendored skill, change its `sha` in `skills/manifest.json`, run
`npx nx run kit:vendor-skills`, read the diff and commit.

Keep this repo free of anything private: put your own deny-list terms (company
and product names, Jira keys, internal hosts), one per line, in
`.private/deny-list.txt` locally and in a `DENY_LIST` repository secret for CI.
`git config core.hooksPath scripts/hooks` enables the pre-commit check.

## Licence

MIT. Third-party skills under `skills/vendor/` keep their own licences; see
[skills/vendor/NOTICE.md](skills/vendor/NOTICE.md). The OpenAPI 3.1 schema
the tools check contracts against is the OpenAPI Initiative's, under
Apache-2.0; see
[packages/tools/src/vendor/openapi-3.1/NOTICE.md](packages/tools/src/vendor/openapi-3.1/NOTICE.md).
