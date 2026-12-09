# Decisions

This file records what the kit is, how it works and why. Each decision has a
number so prompts, skills and issues can cite it (for example "per D12").

To change a decision, edit it here in the same pull request as the change it
causes, and add a line to the change log at the end.

## What the kit is

**D1. A public kit that sets up a private capabilities repo.**
This repo is public, MIT-licensed and specific to no company. It holds prompts,
skills, tools and documentation. Running it against your own source repos and
Jira produces a private _capabilities repo_: an evidence-backed catalogue of
what your product does, which then feeds a Graph RAG, a triage assistant, a gap
analysis and AI-generated redesign samples.

The kit ships as one public npm package, `@graph-rag-kit/nx`: an Nx plugin
that also carries the `kit-tools` and `kit-graph` commands and the kit's
prompts, skills, templates and schemas. The capabilities repo is an Nx
workspace that installs it. A person creates it from an empty private
repository: `npx create-nx-workspace@24 capabilities --preset=apps
--nxCloud=skip --defaultBase=main`, then `npx nx add @graph-rag-kit/nx`,
commit, add the remote and push. An agent never runs `create-nx-workspace`,
which builds something else when it detects one. `nx add` passes no
options to `init`, so choices are made with `npx nx g @graph-rag-kit/nx:init
...` before the first commit. The plugin's `init` generator replaces the
kit-owned files, and writes the files a team may change only on the first
install and only when missing; an `AGENTS.md` or `CLAUDE.md` the workspace
had moves to `AGENTS.local.md`. It stops rather than delete files of the
team's in `prompts/` or `schemas/`, or a skill of the same name in a harness
folder it has not installed into before. The kit's commands run as
`npx --no kit-tools` and `npx --no kit-graph`: `--no` stops `npx` from
downloading an unrelated public package of the same name when the
dependencies are not installed (one named `kit-tools` exists).
npm and pnpm are tested; yarn and bun are a best effort. A `preset`
generator and a `create-graph-rag-kit` command are future work.

**D2. Nothing private enters this repo.**
No company, product or client names, Jira project keys, internal hosts or real
repo URLs. Those live in `.env` (gitignored) or in `capabilities.config.yaml` in
the private capabilities repo. CI scans the full history with gitleaks and runs
a deny-list check whose terms come from a repository secret; findings print the
file and term number, never the term. Examples in the kit use an invented
invoicing domain.

**D3. Repository layout.**

| Path         | Holds                                                                         |
| ------------ | ----------------------------------------------------------------------------- |
| `prompts/`   | Numbered phase prompts, plus `continue-flow`                                  |
| `skills/`    | Skills this kit writes, `manifest.json`, and `vendor/` for third-party skills |
| `packages/`  | `tools` and `graph` (the commands), `nx` (the published plugin), `nx-e2e`     |
| `scripts/`   | Skill vendoring and installation, kit-owned files, hygiene checks, git hooks  |
| `templates/` | The files the plugin puts into a capabilities repo                            |
| `examples/`  | An invented sample product used to test the pipeline end to end               |
| `docs/`      | This file and the phase documentation                                         |

## How it runs

**D4. Version 2 of the original plan only.**
All state lives in the capabilities repo, checks run as required CI status
checks, and each batch of work arrives as one pull request. There is no
local-folder mode. A "local run" means running the same prompts in an IDE agent
with the repos cloned side by side.

**D5. Rules carried over unchanged from the original plan.**

1. Compilers and parsers extract facts. Models only turn facts into prose and
   scenarios.
2. Every claim cites an evidence item. A script re-reads each quoted snippet
   from git at the recorded commit; one mismatch rejects the whole file.
3. Scenarios are `observed` (from code) or `intended` (stated in a ticket).
   Phase 1 produces only `observed`.
4. The orchestrator only routes. Explorer, decipher and verifier roles each run
   in a fresh context and see file paths, never another agent's summary.
5. One repair round at most. Then the item is `needs_human`.
6. The ledger in git decides what runs next, so every run can be restarted.
7. One batch is one pull request. Nothing reaches the main branch any other way.
8. Files in `ids/` are append-only.
9. Source repos are read-only, except the Phase 6 draft PR (D27).
10. Agents keep no memory between runs. Cursor's `MEMORIES.md` is neither read
    nor written; the repository is the only state.

**D6. Three ways to trigger a run.**
The batch prompts read the ledger to decide what to do, so they do not depend
on what started them:

1. a Cursor Automation (cloud agent; triggered by a merged PR plus a daily
   schedule),
2. a GitHub Actions workflow shipped by the kit, running a command-line agent,
3. by hand: "Follow `prompts/continue-flow.md`" in any IDE agent.

Harnesses without subagents use the fallback from the original plan: the agent
prints `DISPATCH <role> <inputs>` lines and a person replies `DONE` or `FAILED`.

**D7. Secrets.**
Cursor cloud agents read Cursor secrets; everything else reads a local `.env`.
The `preflight` skill runs first in every phase, checks every source the phase
needs (repos, Jira, push access to the capabilities repo, models, design
tools) and stops with a named reason instead of failing halfway.

## Sources and snapshots

**D8. Any number of source repos, each with a role.**
Repos are a list in config: role (`backend`, `frontend`, `database`, `shared`),
languages, frameworks and a permalink template. Tools and prompts are first
tested on one backend plus one frontend.

**D9. Snapshots replace hard-coded versions and release branches.**
A snapshot is a label plus a ref (tag, branch or commit) per repo. `.env`
gives an ordered list, `SNAPSHOTS=1.0=release/1.0,...,1.2=main`, which applies
the same ref to every repo when branches are created in sync. The first entry,
or `BASELINE_SNAPSHOT`, is the baseline; later snapshots are reached by diff.

**D10. When repos release differently.**
`capabilities.config.yaml` can give each repo its own ref in a snapshot. A repo
missing from a snapshot keeps its previous ref (an empty diff, which is
correct). When nobody knows which refs belong together, the `propose-pairing`
tool pairs them by release date and proposes the result in a pull request for
a person to approve. Phase 0 reports the frontend-to-backend join rate for
every snapshot; a sudden drop flags a wrong pairing.

**D11. Ticket keys in branch names are a first-class link.**
Ticket branches are expected to carry the Jira key in both frontend and backend
repos. On GitHub the history miner reads merged pull requests' branch names
through the API, because squash merges drop them from git; elsewhere it falls
back to merge commit messages.

**D12. Jira access order.**
The Atlassian MCP server first, then the REST API with an API token, then a
CSV or JSON export dropped into `inputs/jira/`. Jira Data Center is supported
through REST (the official MCP server is Cloud only). Unattended runs should
rely on the API token: when an automation's MCP credentials fail, Cursor
continues without the server, so preflight must fail loudly instead. Jira is
read in Phase 0, because the history walk needs it.

## Extraction and tools

**D13. The kit ships the deterministic tools.**
Schemas, checks, renderer, ID registry, ledger, sampler, Jira fetcher, git
history miner, graph loader and MCP server are written once in this kit as
tested Nx packages, and installed into each capabilities repo at a pinned
version: `kit-tools` (packages/tools) and `kit-graph` (packages/graph: graph
loader, MCP server, triage and its evaluation, gap signals, the Stitch
runner), each bundled into one file with no dependencies of its own,
shipped as the commands of `@graph-rag-kit/nx`. Agents never write the code that enforces their own
gates.

**D14. Extractors per stack, behind a schema contract.**
The inventory schemas (`backend.json`, `frontend.json`, `database.json`,
`join.json`) are the contract. Each stack's extractor is built inside the
capabilities repo from a prompt template plus a stack profile document
(language, framework, compiler API to use). Profiles cover common stacks;
SCIP indexers are listed as an option in them. A compiler or parser extracts;
a model never does. That includes the shapes of the request and response
types an endpoint names (`types`, in the JSON Schema subset OpenAPI 3.1
uses) and its path, query and header parameters (`params`): optional in the
inventory schema, they feed the redesign app's mock API (D36) and the API
contract (D40), and
`kit-tools extract-types` adds them to an inventory that is already
committed, refusing any other change. The database objects a repo defines
(`database`) and how a backend runs (`runtime`) are optional the same way:
they feed the data and runtime contracts (D42, D43), and
`kit-tools extract-data` adds them. Calls through generated gRPC clients
(gRPC-Web, Connect, protobuf-ts) are first-class: verb `GRPC`, named by
the method's full name `<package.Service>/<Method>` as read from the
generated code, and joined exactly to the backend's `GRPC` endpoint of
that name, whose route, request and response come from the `.proto`.
Which protocol a backend speaks changes nothing after the join.

**D15. One runtime for the kit's tools.**
TypeScript on Node. `engines` is `>=24`; CI tests on Node 24 and 26. The git
miner parses `git log` itself rather than depend on a Python library. Stack
extractors may use whatever SDK their stack needs.

**D16. Git host.**
GitHub is fully supported: checks workflow, permalinks, read token. Other hosts
work through a per-repo permalink template; the checks are one command,
`npx --no kit-tools ci` (or `nx run capabilities:ci`), that any CI can call.
Only a GitHub Actions workflow ships.

## Skills and agents

**D17. Agent roles are portable skills.**
Each role (backend explorer, frontend explorer, taxonomy, decipher, verifier,
delta writer, delta verifier, ticket matcher, triage judge, gap analyst,
design brief, chat panel builder, job analyst, screen ranker, screen builder, acceptance verifier) is a skill with its instructions,
output schema and self-check. Small per-harness wrapper files carry the model
setting and point at the skill: `.cursor/agents/`, `.claude/agents/`,
`.github/agents/*.agent.md`. "Subagent missing" falls back to "load the skill".

**D18. Where skills are installed.**
The plugin's `init` generator (and `scripts/install-skills.mjs` for kit
maintainers) copies skills, as real files, into the target
repo's `.agents/skills` (master copy) and identical copies in `.claude/skills`,
`.cursor/skills` and `.github/skills`. Reasons: Claude Code reads only
`.claude/skills`; Codex, Gemini CLI and OpenCode read `.agents/skills`; Copilot
reads `.github/skills`; Cursor automation runs load only skills committed
under `.cursor/skills`, and not symlinks. The installer writes
`skills-lock.json` (each skill's source and content hash), removes skills it
installed earlier that are no longer chosen, and refuses to overwrite a skill
it did not install. `kit-tools ci` fails on any drift.

**D19. Vendored versus upstream skills.**
A third-party skill is copied into this public kit (`skills/vendor/`) only when
its repo has a LICENSE file. Each copy keeps the licence as `LICENSE.upstream`
and is listed in `skills/vendor/NOTICE.md`, with any change the kit made. CI
fails if a copy differs from its pinned upstream commit. Skills whose licence is
stated only in frontmatter or a README are never redistributed: the installer
fetches them from upstream at a pinned commit straight into the private
capabilities repo.

**D20. Skills adopted.**

| Set               | Skills                                                                                                                                             | Mode     |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| core              | `domain-modeling`, `grill-with-docs`, `research`, `writing-for-agents`, `handoff` (mattpocock/skills, MIT)                                         | vendored |
| core              | `domain-analysis`, `coupling-analysis` (tech-leads-club, MIT)                                                                                      | vendored |
| graph             | `neo4j-modeling-skill`, `neo4j-ontology-skill`, `neo4j-graphrag-skill` (neo4j, MIT)                                                                | vendored |
| jira              | `triage-issue` (Atlassian, Apache-2.0)                                                                                                             | vendored |
| design            | `design-md`, `stitch-extract-design-md` (Google Stitch, Apache-2.0)                                                                                | vendored |
| framework-angular | `angular-developer`, `angular-new-app`                                                                                                             | upstream |
| framework-angular | `ngrx-signalstore`, `frontend-rules-angular` (written by this kit)                                                                                 | local    |
| framework-react   | `vercel-react-best-practices`, `vercel-composition-patterns`, `web-design-guidelines`                                                              | upstream |
| framework-react   | `frontend-rules-react` (written by this kit)                                                                                                       | local    |
| framework-next    | `next-dev-loop`, `next-cache-components-adoption`, `next-bundle-optimizer`                                                                         | upstream |
| framework-next    | `frontend-rules-next` (written by this kit)                                                                                                        | local    |
| framework-vue     | `vue-best-practices`, `vue-pinia-best-practices`, `vue-router-best-practices`, `vue-testing-best-practices` (experimental, not yet in the Vue org) | upstream |
| framework-vue     | `frontend-rules-vue` (written by this kit)                                                                                                         | local    |
| framework-svelte  | `svelte-code-writer`, `svelte-core-bestpractices`                                                                                                  | upstream |
| kit-maintenance   | `skill-creator` (Anthropic), for people working on the kit only                                                                                    | upstream |

Written by this kit: `preflight`, `build-extractor`, `git-history-mine`,
`jira-fetch`, `capability-taxonomy`, the role skills (D17, including
`screen-ranker`, `screen-builder` and `acceptance-verifier`), `graph-load`, `triage-judge`, `gap-analyst`,
`design-brief`, `chat-panel-builder`, `job-analyst` and
`tailwind-v4-tokens`, and, each in its framework's set, `ngrx-signalstore`
and one `frontend-rules-<framework>` per redesign framework (Angular,
React, Next.js, Vue; build step 5f). Each rules skill stands alone, since
an install may hold no other framework's set, and a test holds every rule
id its "lint:" lines name to an error in that framework's block. The kit writes a skill only where no official one
exists. A rules skill describes the kit's rules for `apps/redesign-web`
(D31, D32) and adds to the framework's official skills without repeating
them; every rule a lint rule can enforce is in the generator's wiring and
checked by `check-redesign-web`, and the skill marks each rule with its
lint rule id or as advice. The rules never apply to the existing frontend
(D28), even when Phase 6 installs the same set for it, nor to a
redesign app of another framework.
`ngrx-signalstore` is written against the `@ngrx/signals` version the
generator pins (22.0.1); when a kit release moves that pin, the skill's
examples are type-checked against the new version and the change log
says so.

Not skills: the commit-to-ticket linker is the `link-tickets` command,
which `git-history-mine` runs, and continue-flow is
`prompts/continue-flow.md`, backed by `kit-tools status`. Astro has no set
and the planned `astro-app` is dropped: Astro is deferred (D30) and has no
official skill, so the Astro docs MCP server is the help there is. Svelte
keeps its official set for a Svelte frontend in Phase 6 and gets no rules
skill while it is deferred. No backend rules skill is written until the
kit has a backend target (planned for build step 6b).

Not adopted: GitNexus (non-commercial licence), Serena and code-maat (GPL-3.0;
fine to run as tools, not to redistribute), hercules (unmaintained).

**D21. Only the chosen framework's skills are installed.**
`REDESIGN_FRAMEWORK` picks the framework set for Phase 7; Phase 6 also installs
the set for the existing frontend's framework (an Astro frontend has none,
D30). A person installs sets with `npx nx g @graph-rag-kit/nx:init
--frameworks <a,b>`, which replaces the recorded list, so it names every set
to keep; preflight prints the full command. The `redesign-web` generator
adds its framework's set to the recorded ones.

**D22. Kit releases.**
Semver versions of `@graph-rag-kit/nx` via `nx release`: a maintainer runs
`nx release version`, pushes the tag, and the release workflow publishes to
npm with provenance through trusted publishing, with no stored token. A
capabilities repo depends on it in its `package.json` (the lockfile fixes
the exact version); `kit-install.json`
records the version, package manager, skill sets and harnesses it was
installed with. To upgrade, a person runs `npx nx migrate
@graph-rag-kit/nx@<version>` and `npx nx migrate --run-migrations` in a pull
request of its own. Every release ships a `sync-kit-files` migration stamped
with its version, which runs `init` again with the recorded choices and so
replaces every kit-owned file (`AGENTS.md`, `CLAUDE.md`, `prompts/`,
`schemas/`, the skills, the `capabilities-*` workflows); releases that move
the data layout add migrations of their own. `kit-tools ci` fails when a
kit-owned file differs from the installed version's, which catches a hand
edit and a half-run migration alike. The same migration puts back the
redesign app's wiring when the app is installed; a release that bumps one
of its pinned versions lists it in `packageJsonUpdates` too. The kit's
commands stay commands
(`npx --no kit-tools`, `npx --no kit-graph`); one Nx target, `capabilities:ci`, runs
the gates.

## Models

**D23. Model tiers, not model names.**
Prompts and skills name a tier: `builder` (writes tools, runs extractors,
collects evidence), `reader` (evidence to capabilities and scenarios) or
`verifier` (audits the reader; a different model family where the harness
allows). `.env` maps tiers to model ids, with optional per-harness overrides.
Every pull request records the model each role actually ran on.

**D24. Recommended models, dated.**
Roles that need judgement (taxonomy, decipher, verifier, delta writer and
verifier, ticket matcher, design briefs) should run on strong models. The README
keeps a dated recommendation list, separate from config; `.env.example` model
defaults stay blank so nobody silently runs on an outdated choice. Skills are
still written so the weakest supported model can follow them: numbered steps,
a "done when" check, scripts for anything deterministic, schema-validated
output. Preflight warns, without blocking, when a judgement role uses a model
not on the list.

## Graph RAG

**D25. Neo4j first, behind interfaces.**
The loader, retrievers and MCP server use a `GraphStore` interface and an
`EmbeddingProvider` interface. All Cypher lives in the Neo4j adapter, the only
adapter built now. Neo4j runs on AWS, Azure and GCP (AuraDB or self-hosted).
Other stores (Neptune, Cosmos DB, Spanner Graph) are on the README roadmap:
open an issue to ask for one. The graph stays schema-first: nodes and edges are
loaded from the records in the capabilities repo, never extracted from prose by
a model.

**D26. Vendor neutrality.**
A provider layer for models and embeddings (Bedrock, Azure Foundry, Vertex,
OpenAI-compatible, local). `EMBEDDING_PROVIDER` has no default and Phase 3 fails
until it is set. The MCP server and triage service ship as one container image,
with a deployment recipe per cloud (ECS Fargate, Container Apps, Cloud Run) and
that cloud's secret store and identity. The MCP server runs over stdio locally
and over HTTP with generic OIDC when hosted; tenant and role come from the
token, never from model input.

## Phases

**D27. Phases.**

| Phase | Output                                                                                                          |
| ----- | --------------------------------------------------------------------------------------------------------------- |
| 0     | Foundations: extractors, git and Jira history, snapshot pairing                                                 |
| 1     | Baseline capabilities and scenarios for the baseline snapshot                                                   |
| 2     | Snapshot walk: ticket matching, deltas and a changelog per snapshot                                             |
| 3     | Knowledge graph                                                                                                 |
| 4     | MCP retrieval server and triage service (bug, regression, feature request, works as designed, unclear)          |
| 5     | Gap analysis, roadmap, and retire or merge candidates, each signed off by a person                              |
| 5.5   | Stitch designs the chat and query interface for the existing app                                                |
| 6     | The chat built into the existing frontend as a draft PR, plus use cases and user jobs derived from capabilities |
| 7     | Redesign: the first 5 screens as a working sample app                                                           |
| 8     | The contracts of every snapshot (API, data, runtime), and what changed between them                             |

**D28. Phase 6 touches the existing frontend only.**
One draft pull request against a branch named in config, merged by a person.
The backend is untouched: the chat panel talks to the Phase 4 triage service.
The panel follows the existing app's own conventions (version, state library,
styling), recorded by a `detect-conventions` step before any code is written;
the redesign rules (D31) do not apply to it. The branch is
`chat.targetBranch` in `capabilities.config.yaml`; `check-chat` enforces the
conventions a script can see, and `chat-pr` is the only kit command that
writes to a source repo.

**D29. Chat audience.**
`CHAT_AUDIENCE=internal` first: staff, full internal graph. `client` mode is
built straight after in the same phase: it reads a restricted projection
(capabilities and approved scenarios only; no tickets, client names, PRs or
code) and the server enforces tenant isolation.

## Redesign (Phases 5.5 to 7)

**D30. Frameworks.**
Angular, React, Vue and Next.js. The capabilities repo is the Nx workspace
(D1), and its data stays at the root. The plugin's `redesign-web` generator
(build step 5e) creates `apps/redesign-web` through the framework's official
Nx plugin (`@nx/angular`, `@nx/react`, `@nx/vue`, `@nx/next`), so Nx manages
its dependencies, versions and migrations; the plugin needs Nx 24. Astro and
Svelte are deferred until a plugin supports the current Nx major: the
community plugins found declare Nx 23 or older, or are weeks old. Until
then the kit writes no rules skill for either; Svelte's official skills
stay in the manifest for a Svelte frontend in Phase 6, and Astro has no
skill set. Nx 23 removed its own Tailwind generators, so
the kit's generator writes the Tailwind v4 setup, the token import and the
lint rules itself (D31, D33). A person runs the generator, never an agent;
it loads the framework's plugin with `ensurePackage` at the workspace's own
Nx version and pins it there, generates every framework with Vitest as
its unit test runner, writes the kit's wiring and an app shell
(navigation, the light/dark toggle, the banner, a spec beside each of its
units, a Playwright smoke test in both themes), and records the framework
and state in `kit-install.json`.
`kit-tools ci` fails when the wiring differs from the installed kit's
(`check-redesign-web`); the generator run again, or the release migration,
puts the wiring back and leaves the rest of the app alone. Backend demos
(`apps/redesign-api-*`, generated from the same inventory types) are future
work.

**D31. Code rules enforced by lint.**
One `frontend-rules-<framework>` skill per redesign framework (D30). The
app is written the same way in all four: TypeScript under `src/`; screens,
stores and hooks reach the backend only through the API client (D36); the
state of D32 and no other library; no `any`; at most 200 lines per file;
token-only Tailwind classes; reusable components in `src/app/ui/` that
take their content from the caller (content projection, slots,
`children`); a spec beside every file with a function or a class, run on
Vitest; marble tests (`TestScheduler`) for code that uses RxJS; text,
never raw HTML (answers carry what users typed). Angular
adds NgRx SignalStore, standalone components, signal inputs and outputs,
`@if`/`@for`, OnPush, every template in an `.html` file beside its
component, and signals first: RxJS only in stores and services. React and
Next.js add function components (an error boundary excepted) and the
rules of hooks. Vue adds `<script setup lang="ts">` with type-based props
and emits. Wherever a lint rule can enforce a rule, it does
(`eslint-plugin-better-tailwindcss` banning arbitrary values, each
framework's own ESLint plugin, core rules, and the kit's own plugin); a
rule only in prose is advice. For colours, token-only is enforced, not
described: the app's stylesheet removes Tailwind's default colours before
it imports the theme, so the plugin's `no-unknown-classes` rejects any
colour that is not a token, and `no-restricted-classes` rejects every
arbitrary value (`[...]` and `(...)`). Spacing, type sizes and radii keep
Tailwind's own scale.

The kit's block in the app's ESLint config sets, as errors, for every
framework:

| Rule                                        | Lint rule ids                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Only the API client reaches the backend     | `no-restricted-imports`, `no-restricted-globals`, `no-restricted-syntax` (outside `src/app/api/`, and for Angular `src/app/app.config.ts`)                                                                                                                                                                                                                                                                                                                 |
| The state of D32, not the common other ones | `no-restricted-imports`                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| TypeScript under `src/`                     | `no-restricted-syntax` (any other script extension under `src/`; any script outside it but config files and declarations)                                                                                                                                                                                                                                                                                                                                  |
| Names lint reads                            | `no-restricted-syntax` (an alias for `Component`, `signalStore`, `createElement` and the like; an import or declaration named after a network global)                                                                                                                                                                                                                                                                                                      |
| No `any`                                    | `no-restricted-syntax` (`TSAnyKeyword`), `no-warning-comments` (`@ts-expect-error`, `@ts-ignore`, `@ts-nocheck`, in every comment form)                                                                                                                                                                                                                                                                                                                    |
| 200 lines per file                          | `max-lines` (blank lines and comments not counted; specs and `src/app/api/` exempt)                                                                                                                                                                                                                                                                                                                                                                        |
| Token-only styling                          | `better-tailwindcss/*`, `no-restricted-syntax` (arbitrary values in strings in code, writing `element.style`), `no-restricted-imports` (a stylesheet outside the entry file)                                                                                                                                                                                                                                                                               |
| Projected content in reusable components    | `graph-rag-kit/ui-projection` (every component file in `src/app/ui/` takes content through `<ng-content>`, `<slot>` or `children`)                                                                                                                                                                                                                                                                                                                         |
| A screen reaches only its own endpoints     | `graph-rag-kit/screen-api` (code in `src/app/<screen>/` imports from the client only its own view, `ApiError` and types; anything else imports only `ApiError` and types)                                                                                                                                                                                                                                                                                  |
| A spec beside every unit, that tests        | `graph-rag-kit/spec-file`                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Marble tests for RxJS                       | `graph-rag-kit/marble-tests`                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Text, never raw HTML                        | `no-restricted-syntax` (`innerHTML`, `outerHTML`, `srcdoc` and `dangerouslySetInnerHTML` in any case, as a member, a quoted or computed key, an object key, a JSX attribute or a string argument such as `setProperty`'s, `setAttribute`'s or `@HostBinding`'s; `insertAdjacentHTML`, `setHTMLUnsafe`, `parseHTMLUnsafe`, `createContextualFragment`, `parseFromString`, `document.write`, `bypassSecurityTrust*`; a `Blob` or `File` of HTML, SVG or XML) |
| The chat designs preview is not the app's   | `no-restricted-syntax` (an import of `src/app/preview/`; only the settings module re-exports its routes)                                                                                                                                                                                                                                                                                                                                                   |

and per framework:

| Framework      | Rule                                           | Lint rule ids                                                                                                                                                                                                   |
| -------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Angular        | Standalone                                     | `@angular-eslint/prefer-standalone`                                                                                                                                                                             |
| Angular        | Signal inputs, outputs and queries, `readonly` | `@angular-eslint/prefer-signals`, `@angular-eslint/prefer-output-emitter-ref`, `@angular-eslint/no-inputs-metadata-property`, `@angular-eslint/no-queries-metadata-property`                                    |
| Angular        | `@if`/`@for`                                   | `@angular-eslint/template/prefer-control-flow`                                                                                                                                                                  |
| Angular        | OnPush (Angular 22's default)                  | `@angular-eslint/prefer-on-push-component-change-detection`                                                                                                                                                     |
| Angular        | No `$any()`, no inline or component styles     | `@angular-eslint/template/no-any`, `@angular-eslint/template/no-inline-styles`, `no-restricted-syntax` (`styles`, `styleUrl`, a `style` host binding, `@HostBinding('style…')`)                                 |
| Angular        | Templates beside their component               | `no-restricted-syntax` (`template`, a `templateUrl` other than `./<name>.html`, spread or computed decorator metadata)                                                                                          |
| Angular        | Signals first                                  | `no-restricted-syntax` (an RxJS import or `.subscribe()` in a component file, the `async` pipe)                                                                                                                 |
| Angular        | The app config exports `appConfig` only        | `no-restricted-syntax`                                                                                                                                                                                          |
| Angular        | DevTools in development only (D32)             | `no-restricted-syntax` (a `signalStore` without `withDevtools`, a `withDevtools` of its own), `no-restricted-imports` (the toolkit's DevTools functions directly)                                               |
| Angular        | Text, never raw HTML                           | `no-restricted-syntax` (an `[innerHTML]`, `[outerHTML]` or `[srcdoc]` binding, in any case)                                                                                                                     |
| React, Next.js | Function components, rules of hooks            | `no-restricted-syntax` (a class component not named `<Name>ErrorBoundary`), `react-hooks/rules-of-hooks`                                                                                                        |
| React, Next.js | No `style` prop                                | `no-restricted-syntax` (a `style` prop, also spread or through `createElement`)                                                                                                                                 |
| Vue            | `<script setup lang="ts">`, typed props        | `vue/block-lang`, `vue/component-api-style`, `vue/define-props-declaration`, `vue/define-emits-declaration`, `no-restricted-syntax` (`defineComponent`)                                                         |
| Vue            | Text, never raw HTML                           | `vue/no-v-html`, `vue/no-restricted-v-bind` (`:innerHTML`, `:outerHTML`, `:srcdoc`, in any spelling), `vue/no-restricted-syntax` (those keys in an object `v-bind`; a dynamic argument, which lint cannot read) |
| Vue            | No inline or block styles                      | `vue/no-static-inline-styles`, `vue/no-restricted-v-bind` (`:style`), `vue/no-restricted-block` (`<style>`), `vue/no-restricted-syntax` (arbitrary values, `style` in `v-bind`)                                 |

The import and syntax rules are ESLint's own, not typescript-eslint's:
Vue's config does not register typescript-eslint for `.vue` files, and one
set of rules then serves every framework. The import rule covers Angular's
HTTP client, `XhrFactory` and the NgRx toolkit's `httpMutation`, `rxjs`'s
`ajax`, `fetch`, `webSocket` and internal paths, Node's network modules,
the HTTP clients Nx brings along (`undici`, `got`, `ws`), the common HTTP,
GraphQL, realtime and gRPC client packages, VueUse's network functions,
any path into `node_modules`, generated gRPC stubs by their generators'
file names (`_pb`, `_pb_service`, `_connect`, `_connectquery`,
`ServiceClientPb`, `.client`, `.pb`, `.pbsc`), and any file inside
`src/app/api/` other than its entry. `fetch`, `XMLHttpRequest`,
`WebSocket`, `EventSource` and `WebTransport` are banned as globals; a
member with one of those names or `sendBeacon` on any object (also by a
computed key), a declaration or import with one of those names,
`require()`, `import x = require()`, `import.meta.glob`, an `import('…')`
type, `import()` of anything but a relative path, and `import()` of a
file inside `src/app/api/` other than its entry are banned too.
Inside `src/app/api/`, a component (an Angular decorator, JSX, a `.vue`
file, in Next.js a route segment), a store, or a re-export of a transport
or of `generated/` fails lint. Under `REDESIGN_STATE=none` the import rule
also bans the framework's default library. Code generated into
`src/app/api/generated/` is not linted; until a generator writes there,
`check-api-client` refuses any file in it (D36). Nor is the chat designs
preview in `src/app/preview/`, which renders the Phase 5.5 designs as raw
HTML: `chat-preview` writes it whole, after keeping the designs' markup to
an allowlist, and `check-chat-preview` compares it byte for byte (D36). In Next.js's root
layout, the shell's inline script that sets the stored theme before the
first paint may stay: a `<script>` whose `dangerouslySetInnerHTML` is
`{ __html: APPLY_STORED_THEME }`, where lint holds `APPLY_STORED_THEME` to
one top-level `const` string without substitutions, used nowhere else.

The kit's own rules (`graph-rag-kit/*`) ship in the plugin package as
`@graph-rag-kit/nx/eslint-plugin`, for what no published rule checks: each
screen's imports from the API client (`screen-api`, which names the
screen's view from its folder, so it needs no list of screens); a
spec file beside a file that has a function or a class (arrow functions
included; entry points, route tables, the app config and `src/testing/`
helpers exempt), with a test that asserts; a `TestScheduler` in the spec
of a file that imports anything from `rxjs` other than `firstValueFrom`,
`lastValueFrom` or a type, or imports `rxMethod` or `toObservable` (also
through one local module that re-exports it); and projected content in
`src/app/ui/`. Comments count for none of them. Each rule reads paths from
the app's folder, which the block passes as its `root`.

Every kit entry sets `basePath` to the app's folder, so lint reads the
same whether it runs in the app (Nx's default) or from the workspace root
with `--config`. The block sets `noInlineConfig`, and turns Vue's
`vue/comment-directive` off (which honours `<!-- eslint-disable -->`
whatever `noInlineConfig` says), so no comment in the app turns a rule
off. It gives every rule that takes options at the lowest supported
version its options, so an earlier team entry can neither turn one off nor
loosen it. Where the workspace has ESLint installed, `check-redesign-web`
also reads the settings in effect: every source file in the app must be
linted, through the app's own config (no `ignores` entry, no nested
config); for sample files of each kind it compares the app's config with
the same config plus the kit's block appended again; and it fails on
another `eslint.config.*` that ESLint reads first. It fails a `lint`
target in `project.json` or `nx.json`'s `targetDefaults` that sets
anything but caching, a stylesheet that adds utilities, layers, plugins or
colour values after the kit's imports, and a missing kit version among the
shared inputs (so a kit upgrade does not replay cached lint results).

Rule ids and options checked at the floors of the ranges Nx 24.1.0's
generators write and at what they resolved to on 2026-12-01: ESLint
10.0.0 and 10.16.0, typescript-eslint 8.58.0 and 8.74.0, angular-eslint
22.5.0 and 22.8.0, `eslint-config-next` 16.4.0 and 16.4.6,
`eslint-plugin-vue` 10.8.0 and 10.13.0, `eslint-plugin-react-hooks` 7.1.1.
What lint cannot see stays advice and code review:

- an import of the API client, or of a file inside it, through a path alias (`paths` in a tsconfig, `imports` in `package.json`), which neither the import rule nor `screen-api` resolves; relative imports, static and `import()`, are held;
- a network global reached through another variable, `Reflect`, `eval`, or the DOM (an image `src`, a script tag);
- raw HTML through a name lint cannot read: a key held in a variable or built from parts (`el[key]`, `'inner' + 'HTML'`), a method reached the same way, or `eval`;
- a generated stub outside the app without its generator's suffix;
- a package outside the lists (packages are a person's change, and agents add none);
- a workspace library (also a person's change);
- a default-palette class in a string in code (the palette is removed, so it makes no CSS);
- a team entry that swaps a parser or processor, or changes a rule's code, which `check-redesign-web` does not compare;
- whether a spec tests what it should, or a reusable component is generic;
- `test-ci`, which does not wait for `redesign-env` (its per-file targets are Nx Cloud's; the kit's workspaces do not use it);
- implicit `any`, which is the compiler's job (the apps are generated in strict mode).

Lint runs where someone runs it: the shipped `capabilities-checks`
workflow runs `nx run-many -t lint test build -p redesign-web` once the
app exists, beside `kit-tools ci`, which reads the lint settings but does
not lint.

**D32. Default state management.**
Angular: NgRx SignalStore. React: built-ins plus TanStack Query. Next.js: Server
Components with `"use cache"`, React built-ins on the client. Vue: Pinia.
Svelte and Astro, once supported (D30): runes in `.svelte.ts` modules, and
islands plus Nano Stores.
`REDESIGN_STATE` overrides: `none` for Angular, React and Vue (the
framework's own state only). This is the state of the app's data; the shell's
light/dark choice is view state, held with each framework's built-ins.
Angular's SignalStore stores connect to the Redux DevTools through
`@angular-architects/ngrx-toolkit` (pinned with the state library) in
development only: every store imports `withDevtools` from the app's
`src/app/devtools.ts`, and the production build's file replacement swaps
in `devtools.prod.ts`, which exports the toolkit's stub, so the DevTools
code is not in the production bundle. Both files and the replacement are
kit-owned and checked by `check-redesign-web`. Angular is signals first:
components read signals, and RxJS stays in stores and services for
streams. React may use RxJS for streams too, inside a hook: the generator
adds `rxjs` (7.8.2, pinned at install) to a React app. Next.js and Vue
install no RxJS; a stream that needs it is a person's change.

**D33. Theme tokens.**
Optional input in W3C Design Tokens (DTCG) JSON at `inputs/design/tokens.json`
(`DESIGN_TOKENS_PATH`); a token's dark value goes in `$extensions.mode.dark`.
The kit turns it into a Tailwind v4 `@theme` with light and dark CSS variables
and into the `DESIGN.md` both design tools take. Without tokens, the design
tool's palette is used and marked provisional.

**D34. One route from design to code.**
Every design starts as HTML: Stitch's export, or Claude Design's HTML export.
A deterministic `normalize-design` tool converts Stitch's inline Tailwind v3
config to a v4 `@theme`, maps values onto the tokens (failing on any it cannot
map) and removes the CDN script. A builder role then writes components
from it: `chat-panel-builder` in the existing frontend's conventions (D28),
`screen-builder` in the redesign app under its `frontend-rules-<framework>`
skill (D31, D36). Stitch's officially documented exports are HTML/CSS and Figma;
other export formats are not relied on.

**D35. Stitch automated, Claude Design by hand.**
Stitch runs through a kit script on the Apache-2.0 `stitch-sdk`, with polling
and retries, since generation takes minutes and MCP connections drop sooner.
The Stitch MCP server stays available for interactive use. Claude Design has no
API, so its output is exported by a person into
`redesign/inputs/claude-design/<screen>/` and follows the same route.

**D36. The first 5 screens.**
An agent ranks user jobs (groups of capabilities) by Jira ticket volume, the
number of clients asking and entry points covered, and proposes 5 screens,
one per job (every job when there are fewer than 5). A person approves or
swaps them before any design runs, in `redesign/screens/decision.json`,
signed and bound to the evidence hash like a roadmap decision; the designs
follow the Phase 5.5 route (D34, D35). Phase 7 is done when the
screens have routes and navigation, a light/dark toggle defaulting to the
system setting, and build, lint, unit tests, a Playwright smoke test and one
acceptance test per scenario of each screen's job pass, the Playwright tests
in both themes. Data comes from a mock API generated from the inventory's request
and response types, behind an API client that one environment flag can point
at the real backend later. `kit-tools api-client` writes the whole client
(build step 5g): one method per endpoint the screens brief names, named
after its action, taking one object of its parameters (and `body`) and
returning a Promise of its response type; `types.ts` from the shapes;
`createMockApi()`, which answers each method with a sample of its response
type, the same on every run, and takes stand-ins for single methods; a
REST transport over `fetch` with JSON; `ApiError` for a refused call; and
a spec beside each file with code. `REDESIGN_API_URL` (a build-time
setting, D37) is the flag: empty, the app gets the mock; set, the REST
transport at that URL. The entry hands out the app's one client and never
a way to make another, and gives each screen of the brief a view of
only its own endpoints' methods: React, Next.js and Vue import
`checkAnInvoiceApi`, Angular injects `CHECK_AN_INVOICE_API` (an
`InjectionToken`); a screen imports nothing else from the client
(`graph-rag-kit/screen-api`, D31), and the whole client (`api`,
`API_CLIENT`) is for the views and for specs. The client leaves out an
endpoint whose shapes are missing or unresolved, whose type has no finite
sample, or whose parameters it would name alike, and lists it. A method
whose verb is not an HTTP verb (`GRPC`, or an entry kind such as `JOB`)
is served by the mock only: its REST method rejects with status 501 (for
`GRPC`, until a gRPC transport is generated). The folder is the
command's: `check-api-client` in ci fails when a file differs by one byte
from what the command writes now, or when another file or a link is
there, so the generator lists the folder, the e2e helper and Next.js's
`mock-api` route in `.prettierignore`, and `check-redesign-web` holds those
lines. A pull request that changes the
brief or the shapes, and a kit upgrade, run the command again and commit
the client with them; `status` asks for the first run. The client lives
in `apps/redesign-web/src/app/api/` (screens and stores import its
`index.ts`; `generated/` is kept for code a later generator writes for a
transport, and stays empty until then; the client's own files avoid the
generated stub suffixes of D31). Screens, stores,
hooks and pages reach it through its `index.ts`: Angular injects it, React,
Next.js and Vue import it, and tests replace it with a stand-in. Its
methods return Promises of the inventory's types, so the mock, a REST
backend and a gRPC backend swap behind it without touching a screen; only
that folder, and in Angular `src/app/app.config.ts`, import a transport
(D31). Browser gRPC clients (Connect, grpc-web, protobuf-ts) use their own
`fetch` or XHR transports, never Angular's `HttpClient`, so `httpResource`
cannot serve them and Angular's interceptors do not see them: an Angular
read without a store uses `resource()` with a loader that calls the
client, and auth and retries belong to the generated transport in
`src/app/api/` (not in it yet; see the 5g change log), never to
hand-written code there. A screen's code lives in
`src/app/<screen key>/`, so the key `api` is reserved: the screen decision
refuses it, as it refuses `ui` (D31's reusable components), `mock-api`
and `preview` (both below), and `smoke` (the e2e project's smoke test). The capabilities' Gherkin scenarios become
Playwright acceptance tests. The `screen-builder` role converts one
approved screen per pull request, in the brief's order (`status` names the
next, or first a converted screen that no longer passes): its folder, its
route, and `apps/redesign-web-e2e/src/<key>.spec.ts` with one test per
scenario of the screen's job, titled `<scenario id>: <scenario title>`. A
test's Given steps are answers it sets for the mock with
`mockApi(page, answers)`, a helper `api-client` writes into the e2e
project: each answer resolves or rejects calls of one method whose
argument holds what its `args` name (an object value in any key order).
A read no answer matches gets the mock's sample; once a test has set
answers, a write (POST, PUT, PATCH or DELETE) no answer matches is refused
with an `ApiError` of status 501, so a test that expects a write proves
its arguments (a gRPC method's verb says nothing either way, so it gets
the sample). With no answers set, as when a person tries the app, every
call gets the sample. In the browser the helper sets
them before the page loads; in Next.js, whose mock runs on the server, it
also posts them to the app's `mock-api` route, which `api-client` writes
too, which takes only the helper's JSON with its header, keeps at most a
thousand answers, and answers 404 once `REDESIGN_API_URL` names a backend.
The server keeps answers for the whole run, and a Next.js page keeps what
it read for the same arguments, so every answer names `args` and each
scenario uses its own ids. Then the `acceptance-verifier` role, which did
not write the tests, quotes for every step of every scenario the lines of
its test that carry it out, with a verdict, in
`apps/redesign-web-e2e/src/<key>.verify.json`, bound to the spec's hash.
`kit-tools check-conversion`, in ci, holds each converted screen to its
entry file and route and to using its view, to one test per scenario with
that title (none skipped, marked to fail or under another name for
`test`), each setting answers before opening the screen and asserting, to
answers only of the screen's own methods, and to a reading of this
version of the spec whose quotes are all in their tests and whose
verdicts do not fail; every folder of `src/app/` is an approved screen or
a reserved key, and a route to an approved screen has its folder.
`check-pr` refuses a pull request that changes a screen together with
anything under `redesign/`, or two screens. The shipped
`capabilities-checks` workflow runs lint, unit tests, build and the
Playwright tests, smoke and acceptance, once the app exists, with Nx's
env files, `NODE_OPTIONS` and Nx Cloud off, and `kit-tools
check-acceptance` reads Playwright's JSON report: every scenario's test
and the smoke test passed in both themes, run as written. The request and response shapes come from the
inventory's `types` and `params` (D14) of the brief's snapshot; while an
endpoint the brief names lacks them, `status` names
`prompts/phase7-types.md`, which extends the extractor, and `api-client`
leaves that endpoint out of the client and lists it.

The app also shows the Phase 5.5 chat designs, for a person to review in
its own theme and light/dark mode; they are pictures, not part of the app,
and not part of Phase 7's definition of done. `kit-tools chat-preview`
writes `src/app/preview/` from the normalized chat designs that have
nothing unmapped, in the chat brief's order (the generator writes it when
it makes the app, empty until there are designs): each design's body,
kept to an allowlist of elements and attributes (no script, style, event
handler, link, form, frame or remote resource; images only as inline
data; no class that fetches, such as `bg-[url(…)]`, or that reaches past
its element, such as one with `&` or an arbitrary variant), an index at
`/preview/chat` and a page per design at `/preview/chat/<key>` that
renders it as raw HTML in an inert box, whose CSS `transform` keeps what
the design fixes to the window inside it. The body's classes go on an
element inside the box, so they cannot undo it, and the allowlist closes
elements where a browser's parser would, so no end tag in a design
reaches the box. The designs are frozen, and lint refuses an import of
the preview anywhere in the app. `REDESIGN_PREVIEW_CHAT` (a build-time
setting, off by default, taken from the environment: `check-redesign-web`
refuses a `redesign-env` target that sets it) is the flag: the settings
module hands the shell's route table the preview's lazy routes when it is
true and an empty list otherwise, so with the setting off the build holds
none of the preview's pages or designs, whatever the bundler; in Next.js
the preview's pages answer 404 instead, and their designs render on the
server only. Tailwind compiles the designs' classes into the stylesheet
whatever the setting. `check-chat-preview` in ci compares the folder byte
for byte and holds the shell's route table to importing `previewRoutes`
from the settings module and spreading it; when the designs change, ci
fails until the pull request that changed them runs `chat-preview` again,
and `status` lists the rerun among the pending items and never makes it
Phase 7's next step. A real chat panel in the sample app, through `chat-client.ts` and
under D31, is future work for when the app has a real backend.

**D37. Disclaimers.**
Stitch can hallucinate, and these designs will not be perfect: the first 5
screens are a starting point for how the new app could look, not a
specification. This is said in the README, the Phase 5.5 and 7 documents, every
design pull request description, and a banner in the generated app that
`REDESIGN_SHOW_DISCLAIMER_BANNER=false` removes. The setting reaches the app
at build time: the app's `redesign-env` target writes an uncommitted
settings module from the environment (then `.env`) before every build,
serve and test, and only the kit's `REDESIGN_*` settings are read.

## Quality

**D38. The kit tests itself on an invented product.**
`examples/` holds a tiny invoicing product (backend, frontend, Jira export, two
snapshots). CI runs every step that calls no model against it; steps that call
a model use recorded outputs, so the gates are tested without model calls.

**D39. Licence.** MIT for the kit. Vendored skills keep their own
licences, and so does the OpenAPI 3.1 schema the kit vendors
(`packages/tools/src/vendor/openapi-3.1/`: Apache-2.0, with its licence,
a NOTICE of the changes, and both shipped in the plugin beside the
bundles that carry it).

## Contracts (Phase 8)

**D40. The API contract of every snapshot.**
Phase 8 always follows Phase 7; whether the rewrite stays frontend-only or
also replaces the backend is decided in build step 6b. `kit-tools contracts
--snapshot <label>` writes `snapshots/<label>/contracts/` for the baseline
and every later snapshot with a ledger, in one pull request, from the
inventories, the taxonomy and the source at the manifest commit. A model
never fills a field (D5, D14).

HTTP endpoints become `openapi.yaml`, OpenAPI 3.1 with JSON Schema 2020-12.
Each route is a path (`{*rest}` as `{rest}`); each endpoint whose verb is
an HTTP method, `TRACE` included, is an operation whose `operationId` is
its endpoint id, with its `params`, its request type as a required body
and its response type. The types it reaches are `components.schemas`,
under the inventory's name or, when OpenAPI refuses that name, its
TypeScript-style name; one name in the contract must be one shape. Each
operation carries `x-action`, `x-repo`, `x-entry-class`, `x-capability`
(from the taxonomy) and `x-roles` (the inventory's `auth`); the document
carries `x-snapshot` and `x-commits` (each repo's commit). Other entry
points (`JOB`, `MESSAGE`, `HUB`, `ACTION`, `ANY`) are in `x-entry-points`
with the same facts in plain keys. One document holds every repo, so one
method and path served by two repos stops the command.

The inventory records no status codes, media types or validation rules,
so the contract states none: every response is `default`, every body
`application/json` (the kit's assumption, which the document says), and a
part the compiler could not resolve is `{"x-unresolved": "<reason>"}`.
Security schemes are not in it: how callers sign in is in the runtime
contract (D43). A contract OpenAPI 3.1 would refuse, such as one with an
optional path parameter, is not written.

Every element cites its source: an operation's and an entry point's
handler lines, a schema's declaration lines (as `types` does), each as
`repo`, `file`, `lines` and the lines' `hash`, in `x-evidence`
(`evidence` in an entry point). A library type has no source in the repo
and is `x-library: true`, with `x-repos`, instead.

A gRPC service's contract is its `.proto` (D14): the files that declare a
service the inventory has `GRPC` endpoints of, and the repo's files they
import, all the way down (buf supplies the well-known types). They are
copied to `contracts/proto/<repo>/<path>`, with line endings as git
stores them. `proto/index.json` lists, per repo, the commit and the folder
its imports are written from, and per file its sha256 and services. That
folder comes from the imports, or from the package when a file imports
nothing of the repo (`proto/invoicing/v1/` for `invoicing.v1` gives
`proto/`). Imports written from two folders, an ambiguous or missing
import, or a service in two files stop the command. Both ways: every
`GRPC` endpoint is an rpc of its service, and every rpc of a served
service is an endpoint or, by full name, in
`detected.grpc_unimplemented`. Braces, keywords and imports inside a
string are not read as code.

Before writing, the inventories of a snapshot must have `types` and every
endpoint `params`, and the `database` and `runtime` sections D42 and D43
read. `status` names `prompts/phase8-contracts.md` until
they do and until every contract passes `check-contracts`; a missing tool
is a person's step and missing clones are `clone-sources`, never a failing
contract.

`check-contracts` holds `openapi.yaml` to the OpenAPI 3.1 schema (the
OpenAPI Initiative's 2022-10-07 schema, vendored, D39) and its Schema
Objects to JSON Schema 2020-12; every inventory endpoint to its
operation, entry point or `.proto` and every operation and entry point to
an inventory endpoint; every element to a citation; and every file to
what `contracts` writes now, byte for byte. ci runs it for every snapshot
that has `contracts/` and that a pull request touches (a file renamed out
of it counts), and for the snapshot after a touched one; a contract the
base branch had and the pull request removed fails. `check-evidence`
re-reads every citation's lines and every copied `.proto` from git at the
manifest commit; an index path that would leave the repo fails. A file
the checks cannot read is a problem, never a crash of ci.

Phase 3 loads the contract (D25): each endpoint's edge into its snapshot
gains `contract` (`openapi.yaml`, `openapi.yaml x-entry-points` or the
`proto/<repo>/<path>` that declares its service) and, for the first two,
`params`, `request` and `response` (the shapes with their references
written out); `get_capability` shows them to internal callers.

**D41. The contract changelog and its pinned tools.**
For a snapshot after the baseline, `contracts` also writes
`contracts/changes.json`: oasdiff's changelog from the previous snapshot's
contract (each change with its level, `breaking`, `warning` or `info`),
`buf breaking` with the `FILE` rules (buf's default and strictest) on
the `.proto` copies, and the kit's own diff of `data.json` and
`runtime.json` with the same three levels (D42, D43). buf runs once per repo, on its files laid out from
the folder their imports are written from; a repo that no longer serves
gRPC has every file reported deleted, a new one breaks nothing, and copies
that do not compile stop the command. Both sides are the contracts as
`contracts` writes them now, built from the inventories and the source:
the tools never read a pull request's contract files. The previous
snapshot's contract must be committed first, and nothing is written
until both tools have run. Changes sort by code unit, so the file is the
same on every machine, and oasdiff runs in English without its settings
file.

`render` adds a "Contract changes" section to the snapshot's changelog,
and so to `CHANGELOG.md`, while `openapi.yaml` is beside `changes.json`;
`check-pr` counts `changes.json` as data. The tools are pinned and ci runs
them again: oasdiff 1.42.0 (Apache-2.0; no npm package, so a person
installs it on the `PATH` or names it in `OASDIFF_BIN`, and both shipped
workflows download the release, check its sha256 and name it in
`OASDIFF_BIN`, so a package's bin of that name is never used) and buf
1.76.0 (Apache-2.0, `@bufbuild/buf`, a dependency of `@graph-rag-kit/nx`,
so `npm ci` brings it; `BUF_BIN` overrides it). `preflight --phase
contracts` fails on another version. The kit's bundles still carry no
dependencies (D13); the plugin package now has one that ships a binary.

**D42. The data contract.**
`contracts` also writes `contracts/data.json`: per repo that defines
database objects, its engine and declared version, its tables (columns
with type, nullability, default, identity and computed expression;
primary, foreign and unique keys; checks; indexes; the triggers on it),
views (columns, indexes), routines (parameters, return type) and triggers
(table, timing, events). A view, routine or trigger carries its
definition: the cited lines as they are in the source, or `null` when
they hold what looks like a secret (D43), still cited. A table, view or
routine says what uses it (`used_by`: endpoints through their
`db_objects`, objects through what `db_objects` says they read, write and
execute); a view says what it reads and executes, and a routine or
trigger what it reads, writes and executes. An object something uses
that no repo defines is in `unresolved`: it may exist only in a
database, which a later `kit-tools introspect-db` is to read.

The facts come from the inventory's `database` section, which the
extractor fills from DDL files, migrations or ORM mappings (D14; the SQL
and backend profiles say how), never a model. Names are as in
`db_objects` (`schema.name`) and unique across tables, views, routines
and triggers, and every view, routine and trigger is in `db_objects`
too, both ways (a DDL or TRUNCATE-only trigger, which
`database.triggers` cannot hold, is listed in `detected.ddl_triggers` or
`detected.truncate_triggers` instead). The columns a key or index names
are its table's or view's, and an index or trigger is on a table or view
of the same repo. A column type the source does not state (an ORM
mapping without a store type) is `{"unresolved": "<reason>"}`. Every
object cites its lines, and a column or constraint declared outside its
table's lines (an `ALTER TABLE`, a migration) cites its own. `contracts`
and ci (`check-data`) re-hash each citation from the source, and refuse
a fact whose name is not in the lines it cites (a table, column, key,
check, index, view, routine and parameter, trigger and its table): a
citation proves where a fact comes from only when the fact is in it. A
repo that defines nothing has engine `null` and empty lists, and is not
in the file; a repo with no endpoints whose section names an engine is
read like any other.

The kit's diff compares each repo's database with the same repo's, by
object name. `breaking`: a database, table, column, view or routine
removed; the engine changed; a column's type changed or made `NOT NULL`;
a new `NOT NULL` column with no default, identity or computed value; a
primary, foreign or unique key changed; a view's columns, or a routine's
parameters, return type or kind, changed. `warning`: a trigger added,
removed or moved to other events; a foreign key, unique key or check
added; a check changed; a column made nullable, or its default, identity
or computed expression changed; a definition or the declared version
changed. `info`: anything added that is not above (each object of a new
database is listed), a key, check or index removed, an index changed, and
a column type newly read from the source. Comparisons ignore the order
of keys in the extractor's output.

**D43. The runtime contract.**
`contracts` also writes `contracts/runtime.json`: per backend (a repo
with endpoints), its database connection (engine, driver and version,
sign-in method: `sql_login`, `integrated`, `entra_token`, `iam_token` or
`url`; the settings it reads; pooling written in code), how callers sign
in (scheme: `jwt_bearer`, `cookie_session`, `api_key`, `basic` or `mtls`;
its settings; the roles claim) and how tenants are kept apart (`column`
with the columns, `schema`, `database` or `roles`). `database` is `null`
when the source opens no connection, which an endpoint that uses
database objects rules out.

Each fact is a value with its citations or `{"unresolved": "<reason>"}`;
absence is never a value ("no auth middleware" is unresolved, saying what
was looked for), since the source cannot be cited for what it lacks. The
facts come from the inventory's `runtime` section (D14), and the names a
fact declares (a setting, the driver, the roles claim, a tenant column, a
pooling option) must be in the lines it cites, as in D42. A setting is a
name (an environment variable or a configuration key) with its purpose,
never its value. A scan refuses anything that looks like a secret: a
credential keyword followed by a literal (`Pwd=...;`, `"Password":
"..."`, `PASSWORD '...'`), a key or certificate, a URL with a password, a
signed token or a well-known access key format, and any value under a
key that names a credential; names (of objects, columns, settings) are
never scanned, so a long name is not a secret, and SQL that only names a
credential column or parameter (`SET Password = @Hash`) passes.
`run-extractors`, `extract-data` and `validate` scan the inventory's
sections; `contracts` scans what it would write and writes nothing on a
hit (a definition is withheld instead, D42); `validate` and
`check-contracts` scan the committed `data.json` and `runtime.json`. 6b
connects as this file says, and stops on what is unresolved.

The kit's diff compares each backend with the same repo's. `breaking`: a
backend or its database connection removed; the engine, driver, sign-in
method, scheme, roles claim or tenancy changed from one value to another.
`warning`: a driver's version or the pooling changed; a fact no longer
read from the source; a setting added (a deployment must set it) or its
purpose changed. `info`: a backend or connection added, a fact newly read
from the source, a setting removed.

Both sections may be added to or changed in a frozen inventory
(`extract-data`, which runs the extractor again and refuses any other
change, as `extract-types` does; `check-pr` allows the same), at the
trust D14 gives types: ci re-reads every citation and the names in it
(`check-data`), but a value chosen from a fixed list (a sign-in method, a
scheme, a tenancy model) under a correct citation is the extractor's
word. The graph's hash of an inventory leaves both sections out, since
the graph reads the contracts. Phase 3 loads `data.json` (D25): each
database object's edge into its snapshot gains its columns, keys and
indexes or its parameters and definition, an object one repo uses and
exactly one repo defines is that repo's node, and `get_capability` shows
each endpoint's objects to internal callers.

## Change log

- 2026-11-30: D1 to D39 agreed.
- 2026-11-30, while building the skill installer:
  - Atlassian's `dependency-map` and `how-it-works` were dropped from D20. Their
    renderers need a third skill (`atlassian-design`, about 90 files) beside
    them, and HTML Jira maps add little to this pipeline. `triage-issue` stays.
  - All framework sets install from upstream, including Svelte, so they update
    by bumping a pin instead of re-vendoring. The Next.js set takes 3 of its 6
    skills; the partial-prefetching pair can be added when wanted.
  - Stitch's `stitch::extract-design-md` is vendored as
    `stitch-extract-design-md`, because the original name breaks the
    agentskills.io naming rule. Only the frontmatter `name` changed.
- 2026-11-30, Phases 0 and 1 (build step 2):
  - **Data contract.** Every file agents and tools exchange has a strict JSON
    Schema in `packages/tools/src/schemas/`, installed into each capabilities
    repo as `schemas/`. Version 2's shapes became multi-repo: one inventory
    per repo (`inventory/<repo-id>.json`), evidence items carry their `repo`,
    the manifest pins a commit per repo, and `versions/` became `snapshots/`.
    Capabilities are qualified as `<area>.<capability>`.
  - **kit-tools.** One TypeScript CLI, bundled by esbuild into a single
    dependency-free `kit-tools.mjs` that bootstrap copies to
    `tools/kit/`. Beyond Version 2's checks it adds commands so an
    orchestrator decides nothing a script can decide: `status` (names the next
    prompt), `next-batch`, `update-ledger` (marks verified only when the
    files prove it, and pauses the snapshot when the pilot capability is
    finished), `compare-second`, `batch-report` (the pull request
    description), `run-extractors`, `clone-sources`, `pin-sources`,
    `assign-endpoint-ids`, `join`, `apply-taxonomy`, `ci` and `check-pr`.
  - **Endpoint ids are assigned by the kit, not by extractors**, so no stack's
    extractor implements id or rename logic (D14). Rename candidates are
    reported, never applied.
  - **The join scores matches**: a shared literal segment beats a parameter,
    and a parameter matched against a parameter beats one matched against a
    literal. Ties stay ambiguous. A base URL prefix on the frontend is matched
    by suffix and needs a shared literal.
  - **Only the baseline snapshot gets a ledger.** Later snapshots get an
    inventory only; Phase 2 walks them by diff. (Superseded in Phase 2: every
    walked snapshot gets a ledger.)
  - **Evidence ids**: backend `E1` to `E99`, frontend from `E101`, so the
    two explorers never clash.
  - **D20 changes.** The commit-to-ticket linker is the `link-tickets`
    command, used by the `git-history-mine` skill, rather than a skill of its
    own. `continue-flow` is a prompt backed by the `status` command. The
    stack profiles (D14) ship inside the `build-extractor` skill as
    `references/`, so cloud agents have them without the kit checked out.
  - **D38 change.** The kit ships no reference extractor. The end-to-end test
    runs `run-extractors` with a stand-in that replays recorded inventories;
    every later step runs for real against git repositories built from
    `examples/invoicing`.
  - **D6 detail.** The `agent-continue` workflow runs Claude Code through
    `anthropics/claude-code-action@v1` and is off until the variable
    `AGENT_RUNS_ENABLED` is `true`. It needs `AGENT_GITHUB_TOKEN`, because
    pull requests opened with the default `GITHUB_TOKEN` do not trigger the
    `checks` workflow and would never be gated.
  - **`.env` quoting.** In `.env` files an unquoted `#` starts a comment, which
    silently cut permalink templates short. Templates are quoted in
    `.env.example`, and `config-from-env` rejects a template missing its
    placeholders.
  - **Extractor conventions** (set in `skills/build-extractor/references/README.md`,
    the contract every stack profile follows): routes without a leading slash
    and with `{name}` parameters; frontend route paths with `:name`; non-HTTP
    entry points as verbs `JOB`, `MESSAGE`, `HUB`, `GRPC` and `ACTION` with
    fixed route forms; flags as `feature:<key>` and `config:<key>`;
    `symbols[].hash` as `sha256:` plus the digest of the symbol's lines; HTTP
    call ids `HC-<n>` in file and line order.
  - **Tool changes found while writing the profiles.** One handler serving
    several routes keeps one `action_symbol`; `assign-endpoint-ids` tells the
    endpoints apart by verb and route. `join` reads endpoints and calls from
    every repo whatever its role, so full-stack repos (Next.js, Nuxt,
    SvelteKit) lose neither half. Handlers with verb `ANY` link when no
    handler for the call's own verb matches; catch-all routes match the rest
    of the path but must share a literal segment; SvelteKit `?/name` form
    actions match as a final segment.
- 2026-11-30, Phase 2 (build step 3):
  - **Deltas are written per endpoint, not per ticket.** The original plan
    gave each ticket a work item, so two tickets touching one endpoint needed
    ordering and a rerun. One delta per endpoint has nothing to order, keeps
    each model call small, and reuses the Phase 1 batch machinery
    (`next-batch`, `update-ledger`, `render`). The changelog groups the deltas
    by ticket afterwards (below).
  - **Every walked snapshot gets a ledger**, marked with `from`, and each row
    with `change`: `added`, `changed` or `carried`. `plan-deltas` writes it.
    Carried endpoints keep their status, and their evidence, scenarios and
    verdicts are copied forward with each snippet moved to its new lines by
    git's line mapping, so `check-evidence` re-reads them like any other.
    Removed endpoints need no agent: `plan-deltas` records their scenarios as
    removed. Rename candidates are reported, never applied.
  - **What counts as changed** is decided by `diff`, not a model: a changed
    inventory field, a changed symbol hash of the handler or anything in its
    `calls`, a changed frontend call linked to it, or a previous evidence
    snippet whose lines changed. Extractors that emit no symbols fall back to
    the handler's own lines. The commits behind a change come from
    `git log -L` on those lines; a commit inherits the ticket keys of the
    merge or pull request that brought it in.
  - **The change explorer role is dropped.** The Phase 1 explorers collect
    fresh evidence at the new snapshot; `mark-changes` then marks which
    evidence items changed and by which commits, and `check-deltas`
    recomputes that from git.
  - **Ticket matching is checked by script.** Signal `a` (the ticket names
    something in the change) and `d` (the subject restates the summary) carry
    quotes that `check-matches` finds in Jira and in `git show`; `b`
    (author is assignee) and `c` (date inside the ticket's span) are checked
    from the data. The script recomputes confidence: three or more signal
    types including `a` is high and accepted; two including `a` is medium and
    waits for a person (`decision: pending`); anything less is untracked.
    Tickets closed as done with no linked change are found by the kit, not
    the matcher.
  - **The taxonomy is only extended in Phase 2.** `extend-taxonomy` copies the
    previous snapshot's, drops removed endpoints, and parks new ones for the
    taxonomy role in extend mode; moving or renaming anything that was there
    fails `extend-taxonomy --check`. A regrouping is a change of its own.
  - **Scenario ids survive a retitle.** A changed scenario names the id it
    continues (`was`); `register-ids` appends its new title to that row's
    `aliases`. Rows in `ids/scenarios.json` may gain aliases, as endpoint rows
    may; nothing else in them changes.
  - **Changelog.** `render` writes `changelog.json` (the record Phase 3
    loads) and `changelog.md` per walked snapshot, and a root `CHANGELOG.md`,
    newest first. A changed or added scenario is attributed to the tickets of
    the commits behind the changed lines it cites, else to the endpoint's
    tickets, else it is listed as untracked. Sections: one per ticket
    (with ticket and code mismatches), untracked changes, tickets with no
    code, removed endpoints, commits that touch no endpoint, open items.
  - **Config.** A snapshot may list the Jira `fixVersions` that mean it; the
    label is the default.
  - **No pilot pause in Phase 2.** A walked snapshot's `run-config.json`
    starts unpaused; a person can pause it.
  - **Review fixes.** Lines deleted or shrunk between snapshots are followed
    to where the change landed (a deleted block by the two lines around it;
    a block deleted at the end of a file by git's pickaxe on its longest
    line), and `git log -L` never falls back to every commit on a file.
    Diff headers are read with git's path quoting and only before a file's
    first hunk. A rejected match leaves its change to be listed as
    untracked. Code quotes in matches are compared with the commit's diff
    without its `+`, `-` and space prefixes, and against a merge's first
    parent. Delta-verify quotes need at least 4 characters. Removed
    endpoints' deltas are checked to remove every scenario they had, and
    `check-deltas` without `--ids` covers every verified row.
- 2026-11-30, Phases 3 and 4 (build step 4):
  - **A second package, `kit-graph`** (D13). The graph needs the Neo4j driver,
    the MCP SDK and a JWT library; they live in `packages/graph`, bundled into
    `tools/kit/kit-graph.mjs`, so `kit-tools` stays as it was. Both bundles
    are self-contained. `kit-graph` reads the repo through `kit-tools`'
    library (`@graph-rag-kit/tools/lib`), with the same schema validation.
    `kit-tools preflight` checks reachability by running `kit-graph ping`.
  - **Load units.** The global records (config, `ids/`, `jira/`, `history/`)
    are one unit and each snapshot another. A unit's input files are hashed;
    an unchanged unit is skipped and a changed one replaced whole, in one
    transaction. Nodes are permanent identities that record which units
    reference them; anything that varies by snapshot is an edge stamped with
    the snapshot, or a `ScenarioVersion` keyed by its content, so a reload
    keeps every embedding whose text did not change. `graph/loaded.json`
    records the hashes and is committed, so `status` knows when the graph is
    behind the files. `changelog.json` gained a schema, since the graph loads
    it.
  - **Departure: no Entity, Method or "commit touches method" nodes.** No
    record in the capabilities repo holds entities or per-commit symbols, and
    the graph is never extracted from prose or code. `Symbol` (handlers and
    their calls) and `DbObject` stand in; commits reach endpoints and
    scenarios through the changelog.
  - **Departure: embedding text from a template, not a model summary.** The
    plan asks for a one-sentence summary with capability, entity and route
    terms; it is built from the records (title, capability, endpoint, data
    types, screens), so no model writes graph content. `EMBEDDING_TEXT=gherkin`
    embeds the steps instead, for the pilot comparison the plan suggests.
    Full-text search covers title and steps either way.
  - **Store primitives, retrieval once.** `GraphStore` offers small
    primitives (replace a unit, node, find, neighbours, vector and full-text
    search); retrieval, hybrid ranking (reciprocal rank fusion) and every
    tool are written once above it. An in-memory store backs the tests; one
    contract suite runs against it always and against a real Neo4j when
    `NEO4J_TEST_URI` is set.
  - **Providers over plain fetch** (D26): no vendor SDK. Hosted, each takes
    its cloud's identity: SigV4 with the ECS task role (checked against
    AWS's published example), the Container Apps managed identity, the Cloud
    Run service account. `EMBEDDING_PROVIDER` still has no default.
  - **Triage: the model reads, code decides.** The `triage-judge` role
    records, per retrieved scenario version (earlier versions included),
    whether what the reporter saw and expected agrees or contradicts, with
    quotes. `classify` drops any relation whose quotes are not in the report
    and the scenario, then applies fixed rules in order: bug, regression,
    works as designed, feature request, unclear. The same skill is the
    agent's instructions (MCP `triage_context`, `triage_classify`) and the
    service's (`POST /triage`, `LLM_*`), with one repair round (D5.5).
    **Departure:** the plan tied the internal client to one harness's agent
    SDK and the in-product client to one named model. Here any MCP-capable
    harness is the internal client, and the service calls whatever `LLM_*`
    names, per D26.
  - **Evaluation** (`eval-plan`, `eval-context`, `eval-judge`, `eval-score`):
    each ticket judged against its Affects Version, without its own
    scenarios, and with only tickets created before it as similar tickets.
    Labels from issue type plus resolution; regression and unclear only from
    a person's `triage/labels.json`. **Departure:** a story with no Affects
    Version is judged against the snapshot before its fix version (the
    product when it was asked for) instead of being left out, so feature
    requests are measured too.
  - **Client mode** (D29). "Approved scenarios" means verified scenarios of
    the statuses a person allows in `client-projection.yaml`, which also
    lists each capability for `all` tenants, named tenants, or none. Default
    deny: unlisted means invisible. `propose-projection` starts it, hiding
    capabilities only one client asked for. Two layers: a client-only
    database (`load --projection client`) and a server that filters every
    read for the caller's tenant. **Departure:** client reports go to a
    report sink (`REPORT_WEBHOOK_URL`) for internal triage rather than into
    Jira directly; the webhook can open the ticket.
  - **Hosting** (D26). Stdio locally; stateless streamable HTTP when hosted,
    with OIDC discovery. The internal audience needs `OIDC_ALLOWED_ROLES`, so
    a client's sign-in can never reach the internal graph; the client
    audience needs `OIDC_TENANT_CLAIM`. One image (`packages/graph/Dockerfile`)
    serves `/mcp`, `/triage` and `/healthz`; CI builds it and deploys
    nothing. Recipes per cloud are in `docs/deploy/`.
  - **Flow.** `status` names `phase3-graph` once the walk is complete (or
    Phase 1, with no later snapshots), then `phase4-triage-eval`, then
    `phase4-serve` when `CHAT_AUDIENCE` is `client`. Preflight gained the
    phases `graph`, `triage-eval` and `serve`. The example gained four bug
    reports (INV-11 to INV-14), hand labels and recorded judgements, so every
    outcome is measured end to end.
- 2026-11-30, Phase 5 (build step 5a):
  - **Signals by script, judgement by a role.** `kit-graph gaps` computes the
    plan's signals from the graph, written once above `GraphStore`, into
    `roadmap/signals.json`. The `gap-analyst` role (reader tier) groups asks,
    names, types and sizes items into `roadmap/proposals.json`, citing its
    signals and quoting tickets and scenarios. `kit-tools check-roadmap`
    rejects evidence that none of an item's signals holds, quotes not found
    in Jira or the scenario files, a type without a signal that supports it,
    and any signal neither cited nor set aside with a reason.
    `kit-tools roadmap` writes `roadmap/roadmap.json`. The checks live in
    kit-tools so `ci` runs them; only the graph queries live in kit-graph.
  - **How each signal is read.** Asks are feature tickets, plus reports
    resolved or hand-labelled works as designed; Jira's resolution and a
    person's label decide, never a model's triage outcome, and shipped work
    is never an unmet ask. An ask is placed in a capability by a code link
    from the changelog, else by its Phase 4 triage, else by its nearest
    scenario at `GAP_MATCH_SCORE` (default 0.75). A repeated ask is two or
    more clients with unmet asks in one capability. Declined and parked are
    asks placed nowhere. Single-client means every code-linked ask names
    its client, one of them brought the capability's code or scenarios in,
    and all come from one client; other clients' tickets on the capability
    are listed as `also_reported_by`. Duplicates are scenario versions in different
    capabilities scoring `GAP_DUPLICATE_SCORE` (default 0.92) on their stored
    embeddings; `GraphStore` gained `embedding(label, key)` for this.
    Vector searches fetch more until enough hits of the snapshot remain, so
    older versions and same-capability siblings cannot crowd matches out.
    Changelog edges after the analysed snapshot are ignored.
  - **Departures.** Asymmetry is read from verbs and routes per resource: a
    POST with a request body creates, unless its last segment is an action
    word ("login", "search"), and a resource with no list, read or update is
    flagged. "Export or bulk" actions are not inferred. There is
    no role-asymmetry signal, because the graph knows only each endpoint's
    auth and cannot tell which roles are "similar"; roles are listed per
    capability as context. Traffic comes from an optional `inputs/traffic.json`
    that a person exports, not from log access; concrete values in logged
    routes fit route parameters, and entries that fit no endpoint are listed
    in `unmatched_traffic`. Without the file, orphans say their traffic was
    not checked. With no frontend joined, no orphans are reported. Baseline capabilities have no code-linked
    tickets (Phase 1 links none), so single-client signals start from the
    first walked snapshot.
  - **Nothing in use is retired.** Only `ui` endpoints can be orphans.
    Endpoints classed `public_api`, `partner_api`, `webhook`, `job`,
    `message`, `health` or `unknown`, and endpoints with traffic (screen or
    not), are listed in `kept` with the reason. `check-roadmap` refuses a
    retire item on any of them, judged from the snapshot's inventory and
    `inputs/traffic.json` rather than from `signals.json`, which an agent's
    pull request commits. A retire item that names no endpoints, or rests on
    a single-client signal, retires its whole capability, and every endpoint
    in it is checked. It also refuses a single-client signal that other
    clients report against. `approvedRoadmap()` re-checks accepted retire
    items against the repo as it is, so later traffic withdraws them.
  - **Sign-off.** Each record holds a `decision` (pending, accept, reject or
    defer, with `by`, `date` and `evidence_hash`). The item's evidence hash
    covers type, capability, size, cited ids and the full content of the
    cited signals, not wording. The person copies the hash they read into
    the decision, so a decision merged onto evidence that changed meanwhile
    names the wrong hash and does not count. Hashes are recomputed whenever a
    decision is read, never trusted. A new rule in `check-pr` says a pull
    request that sets a decision changes nothing else under `roadmap/`,
    names the item's hash, and in CI is signed by the pull request's author,
    who must be in `ROADMAP_DECIDERS` when it is set; one that changes the
    roadmap cannot set a decision. Ids are never used twice. Items keep their
    ids, and an item no longer proposed is kept as withdrawn. When the
    evidence changes, `kit-tools roadmap` puts the decision back to pending
    and keeps the old one under `previous`. `approvedRoadmap()` is the only
    way downstream phases read the roadmap: accepted items, on current
    evidence. **Limit:** a script cannot tell a person from an agent's
    account; branch protection with code-owner review on
    `roadmap/roadmap.json` is a required setup step, and the template's
    checks workflow passes the author.
  - **Flow.** `status` names `phase5-roadmap` once the triage evaluation
    exists, and again when the graph, `inputs/traffic.json` or `triage/`
    change after the gap analysis (`signals.json` records their hashes; `ci`
    checks them on any pull request that changes the signals or proposals).
    `ci` runs the roadmap checks whenever `roadmap/roadmap.json` exists, and
    a check that cannot read its inputs fails instead of stopping `ci`. The
    person is named while any retire or merge item is undecided; build and
    generalise items are listed as pending. Preflight gained the phase
    `roadmap`. The example gained two later tickets (INV-15, INV-16), a
    traffic export and recorded proposals; it has no duplicate scenarios,
    which unit tests cover instead.
- 2026-11-30, Phases 5.5 and 6 (build step 5b):
  - **Split.** Phases 5.5 to 7 are two pull requests: this one builds 5.5 and
    6; Phase 7 (screen ranking and sign-off, the app scaffold, D30 to D32,
    D36, the mock API and the Playwright acceptance tests) follows, now as
    5d after the plugin step 5c (see "plan for build step 5c" below).
    The private plan has one "Redesign with Stitch" phase; D27's split is
    kept.
  - **The Stitch runner lives in kit-graph** (D13, D35): `kit-graph stitch`,
    on `@google/stitch-sdk` pinned at 0.3.5, which builds on the MCP SDK
    kit-graph already bundles. Each screen's prompt is the brief's prompt
    followed by `redesign/DESIGN.md`, and the project also gets a design
    system made from it. A call that hangs or drops is not a failure: the
    runner polls the project for the new screen until `STITCH_MAX_WAIT`.
    Rate limits back off and retry; sign-in, permission and validation
    errors stop at once. `redesign/<subject>/stitch.json` records the
    project and every screen with its prompt hash, so a rerun skips
    finished screens and regenerates only changed prompts.
  - **The design brief is a role's judgement, checked by script.** The
    `design-brief` role (reader tier) writes `redesign/chat/brief.json`: one
    prompt per panel state. `check-brief` requires the states closed, open,
    loading, answer and error and a result per triage outcome for every
    audience (and report-sent for clients), real answer fields, quotes found
    in the scenarios or Jira, and no ticket quotes or internal fields
    (`changes`, `similar_tickets`, `evidence`, `dropped`, `model`) in any
    state a client sees.
  - **normalize-design** (D34). Colours, font families, corner radii,
    configured spacing and font sizes are mapped onto tokens by exact value;
    no nearest-colour guessing. Stitch's Tailwind v3 default-palette classes
    (`text-slate-500`) are resolved through the v3 palette (from
    tailwindcss 3.4.17, MIT) and mapped the same way. A value no token holds
    fails the screen. Arbitrary values that are not theme values
    (`max-w-[420px]`) are listed, not failed: the conversion replaces them,
    and lint bans them in the redesign app (D31). Tailwind v4's renames
    (`shadow` to `shadow-sm`, `outline-none` to `outline-hidden`, ...) are
    applied, and a `dark:` class that lands on the same token as its light
    sibling is dropped, since the token switches by itself. The inline config
    is read by a small object-literal parser, never evaluated. A value used
    for two roles maps to the first token by path. Without company tokens,
    `normalize-design` writes `redesign/tokens.provisional.json` from the
    designs' palettes, and every file built from it says PROVISIONAL. A
    person's Claude Design export in `redesign/inputs/claude-design/<screen>/`
    wins over Stitch's screen of the same name.
  - **Theme.** `design-theme` writes `redesign/theme.css` (Tailwind v4
    `@theme`, dark values under `[data-theme="dark"]` and for the system
    setting when no theme is chosen, a `dark` custom variant on
    `data-theme`) and `redesign/DESIGN.md` in the section order of Stitch's
    `design-md` skill. Unknown token types fail; DTCG composites
    (typography, border, ...) are listed and skipped.
  - **detect-conventions reads the target branch**, not the snapshot commit,
    because that is where the panel goes; it records the commit, and CI
    detects again at that commit and compares. Framework, version and
    packages are read for every framework; component patterns (standalone,
    signal inputs, control flow, `inject()`, OnPush, file suffix) are counted
    for Angular only so far. `EXISTING_FRONTEND_FRAMEWORK` was dropped: the
    repo's `frameworks` in the config is the fallback when `package.json`
    cannot tell.
  - **The chat panel.** The kit ships `chat-client.ts` (installed as
    `tools/kit/chat/`): request builders and answer readers, with no
    dependencies and no requests of its own, so the panel sends through the
    app's own HTTP stack and sign-in. The `chat-panel-builder` role (builder
    tier) writes the panel in a clone made by `chat-scaffold`. `check-chat`
    allows new files only under the chat folder and edits only to the root
    component, the app config and the environment files; forbids dependency
    changes, edits to the client, `any`, raw HTML, hard-coded URLs outside
    the environment files, imports of packages the app does not have,
    arbitrary Tailwind values when the app uses Tailwind, and any pattern a
    detected convention (`yes` or `no`) rules out. `chat-pr` commits, pushes
    one branch and opens the draft pull request with `gh` (`KIT_GH`) on
    GitHub; elsewhere it pushes and writes the description to
    `redesign/chat/pull-request.md` for a person.
  - **The kit's triage service gains `GET /screen`** ("what does this screen
    do?": the scenarios on every route a concrete path fits, through the
    projection in client mode) and CORS for `CHAT_ALLOWED_ORIGINS`. D28's
    "backend untouched" means the product's backend.
  - **Use cases and user jobs.** `job-inputs` gathers each capability's
    roles (from endpoint auth), endpoints, screens, scenarios, tickets and
    clients from `roadmap/signals.json` and the inventory, shaped only by
    `approvedRoadmap()`: an accepted retire item removes its capability or
    endpoints, an accepted merge must land in one job, and nothing undecided
    counts. The `job-analyst` role (reader tier) groups capabilities into
    jobs per role with use cases citing scenarios; `check-jobs` re-checks
    every id, role and quote, that every capability is placed or set aside,
    and that the inputs are current. Jobs carry no sign-off record: a person
    reviews the pull request and checks the jobs with users, as the plan
    asks; Phase 7 signs off the screens.
  - **Config and flow.** `capabilities.config.yaml` gained `chat` (repo and
    target branch; `CHAT_TARGET_BRANCH`, `CHAT_FRONTEND_REPO`). `status` names
    `phase55-design` once every retire and merge item is decided, then
    `phase6-chat` (with `phase6-jobs` listed alongside), then `phase6-jobs`,
    and names it again when the jobs' inputs change. Preflight gained the
    phases `design`, `chat` and `jobs`. `ci` re-checks the theme, the brief,
    every normalized design, the conventions and the jobs.
  - **Example.** The frontend trees gained a `package.json`, `angular.json`,
    a root component, an app config and an environment file, identical in
    1.0 and 1.1, so the diff between them is unchanged. The example gained
    invented tokens and recorded outputs for the brief, twelve Stitch screens,
    the panel and the jobs; the end-to-end test stands in for Stitch and `gh`
    and pushes to a local bare remote.
  - **D30 changed (decided by the person running the kit, during 5b):** the
    redesign app is an Nx workspace made by `create-nx-workspace` with the
    framework's Nx plugin, not the framework's own scaffolder, so Nx manages
    its dependencies. Superseded by the plan for build step 5c below, which
    makes the capabilities repo itself the workspace and defers Astro and
    Svelte. Phase 6 is unaffected: the chat panel goes into
    the existing frontend in that app's own setup (D28).
- 2026-11-30, plan for build step 5c (agreed before 5b was pushed; the
  decisions above are rewritten when 5c is built):
  - **The kit becomes one public npm package, `@graph-rag-kit/nx`**: an Nx
    plugin (`init` and `redesign-web` generators, migrations) that also ships
    `kit-tools` and `kit-graph` as commands, plus the prompts, skills,
    templates, schemas and chat client. Released by `nx release` with npm
    trusted publishing. D1, D3, D4 and D22 change when 5c is built; until
    then they describe the kit as it is.
  - **Setup is one documented sequence a person runs:** create an empty
    repository; run `create-nx-workspace` with `--preset=apps`,
    `--nxCloud=skip` and `--defaultBase=main`; then run
    `nx add @graph-rag-kit/nx`, commit, add the remote and push. `init` only
    adds what is missing; npm and pnpm are supported. Agents start at prompt
    0.1, whose preflight checks the workspace. A kit `preset` generator and a
    `create-graph-rag-kit` command are future work.
  - **Upgrades go through `nx migrate`.** Every release re-copies the
    kit-owned files and `kit-tools ci` fails if they drift. `bootstrap.mjs`,
    `kit.lock` and `kit upgrade` are removed. The data stays at the
    repository root; tools are still called as commands (`npx --no kit-tools`),
    with one `nx run capabilities:ci` target.
  - **The redesign app is `apps/redesign-web`,** generated through the
    official Nx plugin for Angular, React, Vue or Next.js, on Nx ^24. Astro
    and Svelte are deferred until a plugin supports the current Nx. Nx 23
    removed its Tailwind generators, so the kit's generator writes the
    Tailwind v4 setup, the token import and the lint rules itself (D31,
    D33). A flagged `/preview/chat/<key>` route shows the Phase 5.5
    designs; it is not part of D36's definition of done.
  - **Backend demos** (`apps/redesign-api-*`) are future work.
  - **Tests.** The plugin's end-to-end test installs it from a local
    Verdaccio registry and runs the setup on npm and on pnpm. Angular gates
    CI; React, Vue and Next.js run in a matrix job that is not required at
    first.
  - **Build order:** 5b (Phases 5.5 and 6) is pushed with D30 marked
    superseded; 5c builds the plugin and the switch; 5d builds Phase 7.
- 2026-11-30, review of build step 5b (fixes before merge):
  - **normalize-design maps every class by the value the design gave it.** A
    class named like a token is kept only when the design defines no value
    of its own; Stitch's v3 `rounded-*` names are read as v3 sizes, and a
    v3 name the theme gives another size fails. A `dark:` class maps only
    onto a token with that dark value or one that does not change in dark
    mode, and keeps its own opacity. Colours are read in CSS declaration
    values only, in every CSS colour form, in SVG colour attributes and in
    `@apply`; a single named colour in a colour property fails.
  - **Tokens.** An alias takes its target's dark value, aliases inside a
    shadow resolve, and a bare number is a length in px. `dark:` follows
    the system setting when no theme is chosen, as the tokens do.
  - **The provisional theme is taken afresh from the designs** on every
    run, and CI compares `tokens.provisional.json` too. Stitch gets
    `DESIGN.md` only from company tokens (`DESIGN_TOKENS_PATH`, relative or
    absolute; a missing file there is an error).
  - **The Stitch runner** stops the run on a sign-in error; an error the
    server sends back fails only that screen; a 5xx, a hung call or a broken
    connection is polled for. After a screen times out the run stops, and a
    rerun waits until that screen's wait is over, so a late screen is never
    taken for another. Listing, fetching and downloading retry; a screen
    whose download failed is fetched again, not generated again. Screens a
    person exported from Claude Design are skipped.
  - **check-brief** requires both audiences (D29), fails a client state
    whose prompt carries a ticket key, ticket text, or names tickets, pull
    requests, commits or code, and fails a client example whose scenario
    `client-projection.yaml` does not show to every client. Preflight only
    warns about missing Stitch credentials until the brief exists.
  - **Phase 6.** The target branch is fetched and `origin/<branch>` wins
    over a stale local branch. The clone's remote carries no credentials
    and `chat-pr` pushes with `gh`'s sign-in, never `APP_REPOS_TOKEN`.
    `check-chat` fails a clone on another branch or with commits it did
    not make, symbolic links, and a client whose staged file differs; it
    reads code with comments blanked out rather than skipping lines that
    start like one, and lets the root component's `templateUrl` file and a
    root NgModule be wired. `chat-pr` pushes only its own branch, without
    tags, and can be run again after a failure. `detect-conventions` keeps
    sibling apps apart and reads `angular.json`'s `sourceRoot`. A capability
    with no endpoints counts as open for user jobs.
  - **Prompts.** The builder never runs git in the clone; the Phase 6
    prompts and `continue-flow` stop when the work's branch already waits
    for review; agents never delete a branch.
- 2026-11-30, the kit as an Nx plugin (build step 5c):
  - **D1, D3, D18, D22 and D30 rewritten** as planned (see "plan for build
    step 5c"). The kit moved to Nx 24.1.0.
  - **Package layout.** `@graph-rag-kit/nx` ships `dist/` (the generators
    and migration) and `dist/kit/`, which mirrors this repository's layout:
    `prompts/`, `skills/`, `templates/capabilities-repo/`, the skill and
    kit-file scripts, and `bin/` with the two bundles, their schemas and the
    chat client. The same code therefore runs from the repository in tests
    and from `node_modules` once installed. `kit-tools` finds the kit by
    walking up from its own file (or `GRAPH_RAG_KIT_ROOT`).
  - **One source for installed files.** `scripts/lib/kit-files.mjs` renders
    the kit-owned files, including the workflows for the workspace's
    package manager; the `init` generator writes them and `kit-tools ci`
    compares against them (`check-kit-files`). `scripts/install-skills.mjs`
    now plans an install as writes and deletes, which the generator applies
    to Nx's tree (so `--dry-run` is accurate) and the script to disk.
  - **Departures.** The workflows are `capabilities-checks.yml` and
    `capabilities-agent-continue.yml`, so they never collide with a
    workspace's own. The kit's README goes to `CAPABILITIES.md` when the
    workspace has a README. The template's `project.json` is stored as
    `project.json.template`, so Nx does not see a project inside the kit.
    `kit.lock` is gone; snapshot manifests record the kit version as
    `kit.tag`. `KIT_REPO_URL` and `KIT_REF` left `.env.example`. Prompt 0.1
    keeps its name and now checks the install and writes the config.
  - **Tests.** Generator unit tests on an in-memory tree; `kit-tools` tests
    for the drift check and the setup preflight; and `nx-e2e`, which
    publishes the plugin to a local Verdaccio registry and runs the README's
    setup with npm and with pnpm, outside the kit repository and with every
    agent and `NX_` variable removed from the environment. It found that
    npm's symlinked bins kept the bundles from running (they now compare
    real paths) and that a nested `nx` inherited the kit's workspace root.
    The release workflow publishes on a version tag with provenance.
- 2026-11-30, review of build step 5c (fixes before merge):
  - **`npx --no`.** Every prompt, skill, template, workflow and message
    runs the commands as `npx --no kit-tools` / `npx --no kit-graph`, and
    AGENTS.md now says to install the dependencies first: a public package
    named `kit-tools` exists, and plain `npx` would have downloaded and run
    it (with `.env` passed to it in the MCP configuration).
  - **Install fixes.** The template `.gitignore` ships as
    `.gitignore.template`, because npm leaves `.gitignore` files out of a
    package; without it `.env` was never ignored. `init` installs
    `.env.example` (and un-ignores it), reads the role models from `.env`,
    removes files a release dropped from a skill folder (deleting a folder
    in Nx's tree and writing into it again kept the old files), checks
    skill ownership per harness folder, stops rather than delete the team's
    files in `prompts/` or `schemas/` on a first install, and writes the
    team's files on the first install only. The kit-owned files are
    compared without regard to line endings, a missing `kit-install.json`
    fails `ci` when the kit is installed, and a failure in the drift check
    no longer stops the other gates. Messages that name `nx add`, `init`
    or `nx migrate` say a person runs them; AGENTS.md says agents never do.
  - **Release.** Git options moved to `release.version.git` (the top-level
    form made `nx release version` fail), the package is published with
    `access: public`, and a version with a pre-release part is published
    under `next`. If npm will not set a trusted publisher before the
    package exists, the first version is published once by hand.
  - **Docs.** `nx add` passes no options, so the README and the package
    page show `nx g @graph-rag-kit/nx:init` for them. The workflows are
    named `capabilities-checks` and `capabilities-agent-continue` inside
    too. D1, D13, D16 and D22 were corrected; D4 did not need to change.
- 2026-11-30, Phase 7 screens and designs (build step 5d):
  - **Split.** Phase 7 is two pull requests, chosen by the person running
    the kit: 5d (this one) chooses the screens and designs them; 5e builds
    the `redesign-web` generator, `frontend-rules-angular`, the conversion
    role and the sample app (D30 to D32, the rest of D36, D37's banner).
    Until 5e, `status` ends at the designed screens and says the sample app
    arrives in a later release.
  - **One screen per job** (D36 rewritten). The 5 screens are 5 jobs; a
    job needing several screens is future work. A screen's key is its
    job's key, which later gives its route.
  - **The ranking facts by script.** `kit-tools screen-inputs` writes
    `redesign/screens/inputs.json` from the checked jobs and
    `redesign/jobs/inputs.json` (it refuses jobs that fail `check-jobs`):
    per job, the tickets and clients of its capabilities and the endpoints
    they cover, with the counts as `measures`, and `evidence_hash` over all
    of it. "Entry points" are those endpoints, with the screens that call
    them for context.
  - **The ranking is a role's, checked by script.** The `screen-ranker`
    role (reader tier, design set) ranks every job once with a reason; the
    first `count` are the proposal. The measures are not weighted by the
    kit. `check-screens` fails a job ranked above one that has as many or
    more of every measure (and more of one) unless its reason names that
    job.
  - **The approval.** `redesign/screens/decision.json` is a person's: the
    chosen job keys in navigation order (keeping the proposal approves it;
    other jobs swap in), `by`, `date`, `note` and the `evidence_hash` they
    copied from the inputs. It counts only while that hash is the one the
    jobs give now, recomputed every time. A new `check-pr` rule: a pull
    request that changes it changes nothing else under `redesign/screens/`
    or `redesign/jobs/`, names the inputs' hash, and in CI is signed by its
    author, who must be in `SCREEN_DECIDERS` (a new setting; when blank,
    `ROADMAP_DECIDERS`). Deleting it is refused too. `screens-report`
    prints the ranking with a decision to copy. **Limit:** as for the
    roadmap, only branch protection with code-owner review tells a person
    from an agent's account.
  - **Nothing is designed until then.** `check-screens --approved`,
    `check-screens-brief` and `kit-graph stitch --subject screens` refuse
    without an approval that counts; Stitch also refuses a brief with a
    screen no one approved.
  - **A lapsed approval does not block unrelated work.** When the jobs
    change after an approval, `status` names `phase7-screens` again and the
    person re-decides. `ci` holds each Phase 7 file to its strict check only
    on pull requests that change it (see "review of build step 5d" for the
    exact files); otherwise a Phase 6 rerun could never pass CI.
  - **Designs reuse the Phase 5.5 code** (D34, D35); the subject is
    generalised, not forked. `redesign/screens/brief.json` has its own
    schema (`screens-brief`): per approved screen its prompt, device, the
    job's endpoints it calls (for the mock API in 5e) and quotes from the
    job's scenarios or tickets. The `design-brief` role writes both briefs.
    Claude Design exports keep D35's path
    `redesign/inputs/claude-design/<key>/`, so a screen key may not repeat
    a chat key; `check-screens-brief` fails one that does.
  - **One theme for both subjects.** Without company tokens, the
    provisional tokens are taken from every subject's designs (the chat
    first), whichever subject is normalized, so normalizing the screens
    cannot leave the chat's files stale. `normalize-design` now normalizes
    every subject with a brief unless `--subject` names one.
  - **Flow.** After Phase 6, `status` names `phase7-screens`, then the
    person (approve or swap), then `phase7-design`; reviewing the chat
    panel's draft pull request moved to `also pending`. Preflight gained
    the phase `redesign` (theme, jobs passing `check-jobs`, the approval as
    a warning, Stitch, the role skills). Preflight's Stitch check now
    passes without credentials when every screen of the brief already has
    a design, not only a Claude Design export.
  - **Example.** The recorded jobs grew from two to six (a capability may
    serve several jobs), so five screens can be proposed and one job swapped
    in. Recorded: the ranking, a person's approval with a swap, the brief
    and five Stitch screens. The graph end-to-end test runs Phase 7
    without model calls.
- 2026-12-01, review of build step 5d (fixes before merge):
  - **Strict checks follow the files they protect.** `ci` holds
    `redesign/screens/inputs.json` to what `screen-inputs` gives now only on
    pull requests that change `inputs.json`, `ranking.json` or
    `decision.json`, and checks the screens brief against the approval only
    on pull requests that change what is drawn (`brief.json`,
    `stitch.json`, a design's `source.html` or `screenshot.png`, or a
    Claude Design export), or, without `--base`, once the screens are
    designed. Before, any change under `redesign/screens/` triggered both,
    so a person could not swap a screen once a brief existed (their
    decision-only pull request failed against the old brief, and could not
    fix the brief), and a theme change failed while the approval had
    lapsed, because it regenerates the normalized files. A brief left
    behind by a new approval is now status's matter: it names
    `phase7-design` until the brief passes and every approved screen is
    normalized, and Stitch refuses the old brief.
  - **Renames.** `check-pr` and `ci` list changes with `--no-renames`, so
    moving `decision.json` away counts as deleting it (and the same holds
    for `roadmap/roadmap.json`).
  - **Robustness.** An unreadable decision, ranking, brief or `inputs.json`
    never stops `status`, `preflight` or `ci`: it counts as no approval and
    the gates report it. The committed `inputs.json` must hash to its own
    `evidence_hash` and to what the jobs give now before an approval counts.
    A ranking reason names a job only by its whole key. `screens-report`
    lists jobs the ranking left out.
  - **Flow.** `preflight --phase redesign` checks Stitch only once the
    approval counts, so re-ranking never waits for a design tool.
    `phase7-design` continues on its own `design/screens` branch when a run
    stopped part way, and without Stitch it opens a draft listing each
    screen's prompt for a person to export, instead of stopping unseen.
  - **Setup for upgraded installs.** `SCREEN_DECIDERS` and the
    `CODEOWNERS` entry for `decision.json` were only in first-install files;
    `status` (the person's approval step) and the `phase7-screens` pull
    request now say them.
  - **Docs.** D30 names 5e for the generator. The preflight skill lists
    `redesign` and its checks; the design-brief skill says which sections
    each brief follows and that a screen names at least one endpoint; the
    screen-ranker skill states the tie rule as the code does;
    `phase7-screens` and `screens-report` carry the D37 disclaimer; the
    template README says Phase 7 screens are exported the same way; `ci
--help` names `SCREEN_DECIDERS`. The plugin's build cache now includes
    `.env.example`.
  - **Not changed (pre-existing):** `check-jobs` holds
    `redesign/jobs/inputs.json` to the current roadmap on every pull
    request, so a later roadmap decision fails CI until the jobs are rerun.
    Fixed after the merge; see "jobs that fall behind" below.
- 2026-12-01, jobs that fall behind (after build step 5d):
  - **`check-jobs` in `ci` follows the Phase 7 rule.** It holds
    `redesign/jobs/inputs.json` to what `job-inputs` gives now only on pull
    requests that change something under `redesign/jobs/`; on every other
    pull request (and without `--base`) it checks the jobs against the
    inputs as committed. Before, a person's roadmap decision that shaped
    the jobs (accepting a retire item, say) failed CI in its own pull
    request, which may change nothing else under `roadmap/` and so could
    not rerun the jobs. Now it passes, `status` names `phase6-jobs` again
    ("the user jobs are behind the roadmap or the signals"), and the
    screens' approval lapses until the jobs are rerun and re-ranked. The
    `check-jobs` command, which the Phase 6 prompt runs, still holds the
    inputs to the roadmap, as does `screen-inputs`.
- 2026-12-01, the Phase 7 sample app's shell (build step 5e):
  - **Split** (chosen by the person running the kit). 5e builds the type
    shapes, the `redesign-web` generator for all four frameworks, the app
    shell and its checks, and the plugin's end-to-end runs. 5f builds
    `frontend-rules-angular`, the conversion role and its check, the mock
    API and its client, the Playwright acceptance tests, the
    `/preview/chat/<key>` route and the recorded converted app. Until
    5f, `status` ends once the app is installed and the screens' endpoints
    have their shapes.
  - **Type shapes** (D14, D36; the person chose this over a separate types
    file or pulling the planned OpenAPI contract forward). The inventory
    recorded only type names, and nothing in the evidence carries shapes.
    It gains optional `types` (`name`, `file`, `lines`, `hash`, `schema`)
    and per-endpoint `params`, in the JSON Schema 2020-12 subset OpenAPI
    3.1 uses, so a later API contract can take them over with refs and
    names rewritten. Named
    types are `{"$ref": "#/types/<name>"}`; what the compiler cannot resolve
    is `{"unresolved": "<reason>"}`. `validate` checks refs, missing
    entries and path params against the route. The extractor skill and the
    five backend profiles say how each compiler gives them.
  - **A frozen inventory gains shapes only.** A snapshot's inventory is
    frozen once Phase 1 work starts, so `kit-tools extract-types` runs the
    extractor at the pinned commit and adds only `types` and `params`,
    failing on any other difference, and keeps the committed `extractor`
    record. `check-pr` accepts an inventory change that differs in the
    shapes only. The graph's input hash reads an inventory without its
    shapes, and reproduces the old bytes, so adding shapes does not send
    the pipeline back to Phase 3.
  - **Flow.** After the designs, `status` names the person's install step
    (`nx g @graph-rag-kit/nx:redesign-web`; agents never run generators),
    then `prompts/phase7-types.md` while an endpoint the screens brief
    names lacks a shape (an unresolved type is listed as pending; the mock
    API will refuse it). Preflight gained the phase `types`.
  - **The generator** (D30 rewritten). It refuses the kit repository, a
    workspace without the kit, a missing `redesign/theme.css`, a framework
    other than the recorded one, and an existing `apps/redesign-web` it did
    not make. The framework comes from `--framework`, the record, then
    `REDESIGN_FRAMEWORK` (the environment, then `.env`). The framework
    plugin is pinned to the workspace's exact Nx version. With `--skills`
    (the default) it installs the framework's skill set through `init`.
  - **The wiring is described in one module**,
    `scripts/lib/redesign-web.mjs`: the generator writes what it describes
    and `kit-tools ci` checks it (`check-redesign-web`,
    wherever the kit-owned files are checked). The stylesheet starts with
    `@import 'tailwindcss' source(...)`, `redesign-base.css` (which removes
    Tailwind's default colours and lets the browser's own colours follow the
    toggle) and `redesign/theme.css`; PostCSS for Angular and Next.js, the
    Vite plugin for React and Vue; the `eslint-plugin-better-tailwindcss`
    block goes into the app's own flat config, not the workspace's root, so
    other projects are untouched. The check reads the files as a formatter
    cannot change them (whitespace, quotes, trailing commas), so a team
    that runs Prettier keeps passing. Versions are exact: tailwindcss and
    its plugins 4.3.5, postcss 8.5.34, the lint plugin 4.11.0,
    `@ngrx/signals` 22.0.1, `@tanstack/react-query` 5.108.4, pinia 4.1.0.
    `migrations.json` gained `packageJsonUpdates` for later bumps, and the
    sync migration runs the generator's repair when the app exists.
  - **Build-time settings.** Nx hashes a task before the `redesign-env`
    target it depends on has run, so a changed setting was served from
    the cache; the settings are now `env` inputs in the workspace's
    `sharedGlobals`, which the check also requires. Setting `dependsOn` in
    `project.json` replaces an inferred list, so the generator keeps
    `^build`/`^typecheck` where Nx infers them.
  - **The shell.** Next.js gets `cacheComponents: true` for D32's
    `"use cache"`, and `allowedDevOrigins: ['127.0.0.1']`: the generated
    Playwright config reaches the dev server by that address, and Next.js
    16 refuses its scripts to another origin, so the page never hydrated. Unit tests replace `localStorage`: Node 25 and later
    define one of their own that hides jsdom's.
  - **Tests.** The generator's unit tests replay what each official
    generator wrote (recorded from Nx 24.1.0) and hold the result to the
    ci check. `nx-e2e` installs the app in the npm setup workspace with a
    theme made from the example's tokens, runs build, lint (and that a
    default-palette class and an arbitrary value fail it), unit tests, the
    smoke test with the browser in light and in dark, and the drift check
    and repair; Angular in the required job, React, Vue and Next.js in a
    matrix job that may fail. The example's backend gained `invoice.ts` in
    both snapshots (so the diff is unchanged) and recorded shapes for 1.1;
    the graph end-to-end test installs the app, refuses the old extractor's
    run, adds the shapes, and shows that changing any other fact in the
    frozen inventory fails `check-pr`.
- 2026-12-01, review of build step 5e (fixes before merge; three Fable 5.2
  reviewers):
  - **The wiring check reads what is in effect.** `check-redesign-web`
    passed while token-only lint was off: the kit's block commented out, a
    later config entry turning its rules off, `@theme` colours or a second
    Tailwind import after the kit's in the stylesheet, a commented-out Vite
    plugin. It now reads code without comments, requires the kit's block to
    be the last entry of the exported config, and fails a stylesheet that
    adds theme values or imports Tailwind again after the header. Limit: it
    reads the entry stylesheet and the app's ESLint config only, so code
    review still matters.
  - **Arbitrary values in both forms**: `(...)` (Tailwind v4's
    `bg-(--x)`) is banned like `[...]`. Lint also reads `routerLinkActive`,
    Vue's `active-class` and the values of an object named `classes`; the
    React shell keeps its active-link classes there, since a class string
    returned from a function is not checked.
  - **Inferred `dependsOn` kept.** Setting `dependsOn` replaced what Nx
    infers, so `preview` and `serve-static` (React, Vue) and `start`
    (Next.js) lost their dependency on `build`, and the smoke test failed
    on a clean checkout in CI. The generator now merges the inferred list
    (repairing older apps too), and ci fails a target that reads the
    settings without depending on `redesign-env`. Limit: the per-file test
    targets Nx Cloud's task splitting adds (`test-ci--<file>`) are not
    covered; the kit's workspaces do not use Nx Cloud.
  - **Repairs are safe after a formatter**: the stylesheet header is
    matched as ci matches it, so it is never written twice; a second
    `tailwindcss()` is not added; `export default [...]` and
    `defineConfig([...])` configs are accepted.
  - **Shapes are checked, not trusted.** Since shapes may change after the
    freeze, ci runs `check-types <snapshot>` on every snapshot a pull
    request touches: each type's declaration is re-read at the manifest
    commit and must hash as recorded (as `symbols` hash). Limit: a field of
    a real declaration can still be edited by hand; that is no different
    from the rest of the inventory, which ci does not re-extract either.
  - **Params are part of the shapes.** Once an inventory has `types`, every
    endpoint needs `params` (`[]` for none), and a missing list is a gap
    `status` names; an unresolved param is pending; an empty shape (`{}`)
    fails `validate`. `extract-types` reports unresolved parts at any depth,
    not only whole types, and refuses an extractor command without `{out}`,
    which would write over the committed inventory.
  - **Status and preflight agree** on a brief endpoint the inventory lacks:
    it is the brief's problem (`phase7-design`), not the extractor's;
    preflight fails it and no longer says "ok" while gaps remain.
  - **Robustness.** The graph hash no longer throws on an inventory that
    parses but is not one (status must never stop, as in 5d). An unknown
    recorded state is reported by ci, not thrown. The state library
    (`@ngrx/signals`, `@tanstack/react-query`, `pinia`) is pinned at
    install but no longer held by ci, so a framework upgrade can move it.
  - **Settings are read at first install.** `--framework`, `--state`,
    `REDESIGN_FRAMEWORK` and `REDESIGN_STATE` choose the app once;
    `kit-install.json` keeps them, the generator refuses a different
    `--state` on an existing app (its code depends on it) and warns when
    `.env` disagrees.
  - **The shells.** Angular's toggle follows a system change while no
    theme is chosen, and its active link has `aria-current`. Next.js
    applies the stored theme in a script before the first paint, so a page
    no longer flashes the system theme.
  - **The extractor command stays as it is** in `prompts/phase7-types.md`:
    the graph hashes `capabilities.config.yaml`, so changing the command
    would send the pipeline back to Phase 3; an extractor option goes in
    `tools/extract-<repo>/`. The prompt runs `clone-sources` before
    preflight, takes unresolved endpoints from preflight's `shape` lines,
    and says "never add or upgrade packages".
  - **Docs.** "Token-only" is said of colours and arbitrary values; the
    full-stack profiles (Next.js, Nuxt, SvelteKit) gained type notes;
    `AGENTS.md` lists all the wiring ci checks and says a person reruns the
    generator; `phase7-design` no longer says nothing follows; the
    example's README explains the recorded shapes.
  - **Tests.** Each fix has a test that fails on the 5e commit (run against
    it in a separate worktree): shape gaps, declaration re-reading, the
    malformed-inventory hash, the wiring bypasses, an unknown state, the
    repairs, the inferred dependencies, the state refusal and the shells.
    nx-e2e now probes lint with both arbitrary forms and an active-link
    class, builds with the banner off, and adds an overriding entry after
    the kit's block; the graph end-to-end test forges a declaration hash,
    drops `{out}` and names an endpoint the inventory lacks.
- 2026-12-01, skills pass (build step 5f):
  - **Renumbering.** The 5e entry says 5f builds `frontend-rules-angular`,
    the conversion role and the rest of Phase 7. That remaining Phase 7
    work is now build step 5g, except `frontend-rules-angular`, which moves
    into 5f. Build step 5f is the skills pass, in three pull requests: this
    one corrects D20 and the manifest, the next two write
    `ngrx-signalstore` and the four rules skills. When 5f ends, every skill
    D20 lists exists or is struck from it.
  - **D20 corrected.** `commit-ticket-linker` and `continue-flow` were
    still listed as skills although build step 2 made them the
    `link-tickets` command and a prompt backed by `status`; they are
    struck. `build-extractor`, which has existed since build step 2, is
    listed.
  - **Astro has no skill set** (D20, D21, D30). The `framework-astro` set
    and `--frameworks astro` are removed and the planned `astro-app` is
    dropped. Asking for Astro fails with the reason; `init` and
    `redesign-web` drop the set from an older install with a warning, so
    the sync migration still runs. Preflight's Phase 6 check asked for
    `astro-app`, which nothing installs; it is still a warning, but now
    gives the reason and asks for nothing, and a test holds preflight's
    skill per framework to the manifest. `detect-conventions` still
    recognises an Astro app, since it describes the existing frontend.
  - **Backend rules wait.** The planned backend work (build steps 6a and
    6b, not yet in these decisions) targets a Rust backend on nest-rs. Its
    rules skill, `backend-rules-nestrs`, is written only after 6b's
    go/no-go spike has settled the backend design.
  - **Pins checked** (2026-12-01): every vendored and upstream pin in the
    manifest (28) resolves to its skill at the pinned commit. Each source
    has newer commits; none was bumped in this step.
  - **No new official skills.** NgRx has none (the only skill in its
    repository is for writing its own docs; the SignalStore skills found
    are third-party), so the kit writes `ngrx-signalstore`. TanStack ships
    skills inside some npm packages, but the Query packages (5.108.4, the
    pinned and latest version) carry none. Pinia has none. The Vue skills
    are still in `vuejs-ai/skills`, not the Vue org.
  - **Renumbered at the second pull request.** 5f now has four pull
    requests: (1) D20 and the manifest; (2) gRPC calls in the extractor
    profiles and in the tools that read verbs; (3) `ngrx-signalstore` and
    `frontend-rules-angular`, plus a `no-restricted-imports` lint rule so
    that screens and stores import no HTTP client or gRPC transport, only
    the API client; (4) the React, Next.js and Vue rules skills.
  - **Planned, not built here.** In 5g the redesign app's typed API client
    becomes the seam for both the mock API and the transport: the mock
    implements the client's interface in process, so screens never see
    whether the backend speaks REST or gRPC. In 6a a gRPC service's
    contract is its `.proto`, beside OpenAPI for HTTP services.
  - **gRPC calls are first-class** (D14). A call through a generated client
    is an `http_calls` entry with verb `GRPC` and `url_pattern`
    `<package.Service>/<Method>`, `resolved: true` only when the name was
    read from the generated code; with the service unknown it is
    `{service}/<method as written>`, unresolved. The shared rules are in
    the `build-extractor` skill's `references/grpc.md`, read only for repos
    with `.proto` files or gRPC packages, and the profiles point to it.
    Generator output was produced and read on 2026-12-01:
    `protoc-gen-grpc-web` 2.1.1 (the grpc-web GitHub release; npm's
    package of that name stops at 1.5.0), `@bufbuild/protoc-gen-es`
    2.17.0, `@connectrpc/protoc-gen-connect-es` 1.7.0,
    `@protobuf-ts/plugin` 2.11.1 and `@connectrpc/protoc-gen-connect-query`
    2.3.1. Backend: the grpc C# generator source at 1.86.0 (the one
    Grpc.Tools 2.86.0 ships; `__ServiceName` is the `.proto` full name
    whatever `csharp_namespace` says), with `Google.Protobuf` 3.36.2 to
    read descriptor sets; grpc-go 1.85.0, connect-go 2.0.2, grpc-java
    1.86.0 and NestJS 12.6.3's `@GrpcMethod` defaults. The profiles cite
    these versions.
  - **GRPC shapes.** `params` is `[]`; `request_type` and `response_type`
    are message full names, and `types` follow the protobuf JSON mapping,
    `required` meaning present once decoded. The schema enforces the route
    form on GRPC endpoints and resolved GRPC calls, rejects any `params`
    entry on a GRPC endpoint, and accepts a verb mentioning gRPC only as
    exactly `GRPC`. New `detected` facts: `grpc_streaming`,
    `grpc_transports`, `grpc_generated` and, for C#, `grpc_unimplemented`.
    A method that ASP.NET Core JSON transcoding also serves over HTTP gets
    one HTTP endpoint per rule beside its `GRPC` endpoint.
  - **The join matches gRPC names whole** (departs from build step 2's
    rules for this verb): case-sensitive, no base-URL suffix match, no
    parameters, no fallback to `ANY` handlers. A wrong or partly guessed
    name links to nothing; one that differs from an endpoint only in case
    is reported as `grpc_name_case` in `frontend_unmatched`. A hand-written
    `fetch` POST to a gRPC path stays an HTTP call as written and does not
    link.
  - **Traffic.** A `GRPC` endpoint fits a log entry
    `POST /<package.Service>/<Method>` (also `GET`, which Connect uses for
    side-effect-free methods, query string dropped, and `GRPC`), by the
    whole case-sensitive name.
  - **Gap signals read gRPC standard method names.** `operationOf` gave
    gRPC nothing, so a gRPC backend never had an asymmetry signal. The
    evidence for a mapping: a `.proto` carries no HTTP verb (every call is a
    POST), and the method name is the only statement of intent it has;
    Google's API Improvement Proposals AIP-131 to AIP-135 name the standard
    methods `Get<Resource>`, `List<Resources>`, `Create<Resource>`,
    `Update<Resource>` and `Delete<Resource>`, the naming Google's
    published APIs use and its `api-linter` checks. So those five prefixes
    (followed by an upper-case letter) map to read, list, create, update
    and delete of `<package.Service>/<Resource>`. A List's plural pairs
    with the one resource of the same service it is the English plural of
    (regular forms, `-ves`, `-zes` and a few irregulars such as `People`).
    A resource counts only when two standard methods name it, so a lone
    `CreateSession` or `CreateUploadUrl` raises nothing. Custom methods
    (`IssueCreditNote`, `BatchGetInvoices`) map to nothing, as an HTTP
    action word does. Accepted costs: a service that reads with a
    non-standard name (`FetchInvoice`), or lists with a plural the pairing
    misses, gets an asymmetry signal claiming a missing read or list.
    Signals are inputs a person and the gap-analyst role read, never
    decisions.
  - **Third pull request: the Angular skills and the import rule.**
    - **The skills.** `ngrx-signalstore` and `frontend-rules-angular` are
      local skills in the `framework-angular` set (D20, D21). The
      installer and preflight already handled a local skill in a framework
      set (preflight looks for `angular-developer`, which the set still
      installs); a test now holds every local skill's folder and name to
      the manifest.
    - **Where the API client lives** (D36): `src/app/api/`, entered
      through `index.ts`, with transport code in `generated/`. It is
      injectable, and its methods return Promises of the inventory's
      types: Connect-ES and protobuf-ts clients return promises,
      `HttpClient`'s observables are turned into promises inside the
      client, and an async method reads the same in a SignalStore and in
      the plain service that `REDESIGN_STATE=none` uses. 5g builds the
      client there.
    - **Rule ids, checked twice.** Each rule id and its options were
      checked in installed packages at the lowest versions the ranges
      `@nx/angular` 24.1.0 writes allow (angular-eslint 22.5.0,
      typescript-eslint 8.58.0, ESLint 10.0.0) and at the newest they
      resolved to on 2026-12-01 (22.8.0, 8.74.0, 10.16.0). At both, a
      probe file for each rule failed lint with that rule's id. OnPush is
      Angular 22's default (`@angular/core` 22.2.7: `OnPush = 0`, `Eager`
      opts out), so the rule fails a component that opts out.
      `prefer-standalone` takes no options at 22.5.0, so the block sets it
      to `error` alone. The import rule is typescript-eslint's
      `no-restricted-imports`, which also reads `import x = require()`.
      `prefer-signals` runs with its defaults, so signal properties are
      `readonly`.
    - **More than the plan named, and why.** The import rule alone could
      be passed without an import (`fetch` and the other network globals),
      with `import()` of a package, and with an `eslint-disable` comment.
      The block also bans the network globals and members named after
      them, requires a relative path in `import()` (lazy routes keep
      theirs), and sets `noInlineConfig` for the app's files. D32's choice
      is enforced: the common other state libraries fail lint, and `none`
      also bans `@ngrx/signals`; `@ngrx/operators` stays allowed. Token-
      only styling extends past class attributes: an arbitrary value in a
      string in code, inline styles and component styles fail lint.
    - **Generated stubs by file name.** Read in each generator's source on
      2026-12-01: protoc-gen-es 2.17.0 writes `<file>_pb`, connect-es
      1.7.0 `<file>_connect`, connect-query 2.3.1
      `<file>-<Service>_connectquery`, protobuf-ts 2.11.1 `<file>.client`
      (its messages have no suffix, hence the `generated/` folder), and
      grpc-web 2.1.1 `<file>_pb.js`, `<file>_grpc_web_pb.js` and
      `<File>ServiceClientPb.ts`.
    - **The size limit is 200 lines** per `.ts` file and per template,
      the kit's own figure. It applies to stores, services and routes as
      well as components; specs and the API client (which 5g generates)
      are exempt.
    - **Advice only**, in `frontend-rules-angular`: one folder per screen
      key, one lazy route per screen with a `title`, one store per screen
      in `<screen>.store.ts`, loading, empty and error states, and fonts,
      radii and shadows from the tokens.
    - **The check follows the recorded state.** `lintBlock` and
      `withLintBlock` take the state, so an app made with `none` gets the
      stricter state ban, and `check-redesign-web` fails a block written
      for another state. For Angular its message names the whole block.
      The start marker still reads "token-only Tailwind", since repairs
      find the block by it.
    - **Upgrading.** The sync migration reruns the generator, so an
      Angular app made under 5e's block gets these rules as errors on its
      next kit upgrade, with no inline opt-out. The React, Next.js and Vue
      blocks change only in their Tailwind rules' options (below); whether
      they get `noInlineConfig` is the fourth pull request's choice.
    - **`ngrx-signalstore`** is written against `@ngrx/signals` 22.0.1
      (the generator's pin, released 2026-09-10); its examples were
      type-checked against it and `@angular/core` 22.2.7. They use RxJS's
      `tap` and `catchError`, not `tapResponse`, which lives in
      `@ngrx/operators`, a package the kit does not install. When a kit
      release moves the pin, the skill is checked again (D20).
- 2026-12-01, review of build step 5f, first pull request (three Fable 5.2
  reviewers):
  - **`--frameworks` replaces the recorded sets.** Preflight's Phase 6 hint
    said `init --frameworks <fw>`, which would have removed the redesign
    app's framework set (and later its rules skill) with ci still green.
    The hint now names every recorded framework plus the new one, and D21
    says the option replaces the list.
  - **Rules skills are for the redesign app only** (D20). Phase 6 may
    install the same framework set for the existing frontend, whose own
    conventions win (D28).
  - **D20 no longer lists unwritten skills as written**, and says a rules
    skill describes rules while lint enforces each one it can (D31). D31
    and D32 are scoped to the redesign frameworks.
  - **Smaller fixes.** `redesign-web` warns when it drops a recorded set,
    as `init` does; a framework name such as `constructor` is "unknown",
    not "dropped"; preflight takes its framework list from its skill map;
    the unused `optionsFromRecord` is removed; preflight's skill gained
    the `framework skills` row.
- 2026-12-01, review of build step 5f, second pull request (three Fable
  5.2 reviewers: correctness, evidence and the join, hygiene and docs):
  - **Verb spellings.** `GRPC-WEB` or `grpc ` skipped every GRPC rule and
    took the HTTP join (lower-cased, by suffix). The schema now accepts a
    verb mentioning gRPC only as exactly `GRPC`.
  - **Case-only mismatches are visible.** A call named by a JavaScript key
    (`invoicing.v1.InvoiceService/getInvoice`) still links nothing, but is
    reported as `grpc_name_case` instead of `no_endpoint`.
  - **Gap signals over-fired.** A lone `Create<X>` (`CreateSession`,
    `CreateOrUpdateInvoice`) made a resource that "nothing reads back",
    and `Shelves`, `Quizzes` and `People` stayed unpaired. A resource now
    needs two standard methods, and the pairing covers those plurals; the
    remaining cost is recorded above.
  - **Missing evidence paths.** Generated clients absent from the checkout
    are regenerated outside it with the repo's pinned generator, or the
    calls are unresolved with `detected.grpc_generated` saying why.
    Connect-ES 1's `createPromiseClient` and `createCallbackClient`, and
    grpc-web's `PromiseClient`, are listed as client builders. grpc-web's
    `commonjs+dts` output keeps the path in the `.js`, not the `.d.ts`.
  - **Profile errors.** Connect-Go 2 registers with
    `Register<Service>Handler` (v1: `New<Service>Handler`). Java maps each
    override to its rpc through grpc-java's method naming, not by
    capitalising the Java name. Transcoded C# endpoints take the `~2`
    symbol suffix, so no two endpoints share a symbol. Node follows
    `addService` and `router.service` to their `.proto`. Go, Java and Node
    gained a gRPC fixture row and checklist line.
  - **Docs.** The gRPC contract moved from the always-read README to
    `references/grpc.md`, reached from the README, `SKILL.md` and each
    profile; its JSON-mapping list became a table. `protoc-gen-grpc-web`
    2.1.1 is named as the GitHub release. `frontend-explorer` and
    `capability-taxonomy` say "calls (HTTP and gRPC)".
  - **Tests.** The mixed gRPC and REST join test already passed before
    this pull request (exact gRPC names linked); the exactness, traffic
    and gap-signal tests are the ones that fail without the fix.
- 2026-12-01, review of build step 5f, third pull request (three Fable
  5.2 reviewers: correctness, D31 enforcement, hygiene and docs):
  - **ci reads the lint settings in effect.** `check-redesign-web`
    compared text only, so an `ignores` entry before the block, an entry
    pushed onto the array after it, a filtered export, another
    `eslint.config.js` (which ESLint reads first) or a `lint` target
    written by hand left the block inert while ci passed. Where ESLint is
    installed, ci now loads the app's config and compares it with the same
    config plus the kit's block appended again, for sample files of each
    kind (D31), and fails a hand-written `lint` target.
  - **Strings count.** The text check removed whitespace inside strings
    too, so `files: ['**/*.ts ']` (which matches nothing) passed. The
    lint block is now compared with its strings kept as written.
  - **Earlier entries cannot loosen a rule.** ESLint keeps an earlier
    entry's options when a later one gives a severity alone, so
    `no-explicit-any` with `ignoreRestArgs`, `prefer-signals` without
    input signals, or `no-unknown-classes` with `ignore: ['.*']` before
    the block weakened it. Every rule in the block that takes options now
    has them, the Tailwind rules of every framework included
    (`['error', {}]`).
  - **More ways to the network.** Members named `fetch`, `XMLHttpRequest`,
    `WebSocket`, `EventSource`, `WebTransport` or `sendBeacon` on any
    object (`(window as Window).fetch`, `top.fetch`,
    `document.defaultView.fetch`), declarations with those names (which
    hid the global), `require()`, `import('…')` types, `rxjs/webSocket`,
    `rxjs` internal paths, `XhrFactory`, a path into `node_modules`, more
    client packages and stub suffixes (`_pb_service`, `.pb`, `.pbsc`), and
    `.mts`, `.cts` and `.js` sources all passed lint; each now fails. So
    does a deep import into `src/app/api/`, a re-export of a transport
    from it, and a component inside it.
  - **Styling outside class attributes.** An arbitrary value in `host`,
    in a computed class string or in a template binding, inline styles,
    component `styles`, a `templateUrl` that is not `.html` and an inline
    template built from a variable all passed; each now fails.
    `no-queries-metadata-property` and `ban-ts-comment` were added (signal
    queries; `@ts-expect-error` hid an implicit `any`).
  - **The screen key `api` is reserved** (D36): screens live in
    `src/app/<key>/`, so a screen named `api` would have sat in the API
    client's exempt folder.
  - **Generated code is not linted.** Generators write `eslint-disable`
    and `any`, which the block would fail; `src/app/api/generated/` is
    ignored by the block itself, so 5g needs no `ignores` entry of its own
    (which ci would now refuse).
  - **The skills.** `frontend-rules-angular` applies only when the
    recorded redesign framework is Angular (Phase 6 can install it beside
    a React redesign app), points to `angular-developer` for services
    (`@Service({ autoProvided: false })`) instead of repeating it, says
    signal properties are `readonly`, the size limit is per file, and
    which styling rules are advice, and names the smoke test in "Done
    when". `ngrx-signalstore` no longer carries the redesign app's rules
    into an existing frontend, says when `rxMethod` needs an injection
    context, and its example imports only what it uses.
  - **Docs.** D20 lists the two local skills in its table and scopes the
    rules skills away from another framework's redesign app; D31's table
    and limits match the block; the READMEs, the generator's schema and
    `check-redesign-web`'s summary describe the whole lint block.
  - **Tests.** `tools:test` now has the kit folders it reads as inputs,
    so a cached pass is not replayed after a skill or the wiring changes.
    The e2e probes now run with a team entry before the block that turns
    every probed rule off, since four of them were already errors from
    Nx's own Angular config, and add the new rules, generated code and
    the three drifts above. Each unit test added here fails on the first
    commit of this pull request.
- 2026-12-01, skills pass (build step 5f), fourth pull request. The plan
  gave it the React, Next.js and Vue rules skills; the person running the
  kit asked for one set of rules in all four frameworks, in this same pull
  request:
  - **The asks.** In every framework: TypeScript only, the backend reached
    only through the API client, 200 lines per file, token-only Tailwind,
    generic reusable components that take projected content, a spec beside
    each component, service and store, marble tests wherever RxJS is used,
    and Vitest. In Angular also: templates in `.html` files, signals first,
    and the Redux DevTools through `@angular-architects/ngrx-toolkit` in
    development builds only. React may use RxJS for streams. Each is a lint
    rule where a rule can check it (D31), with the spec and marble rules in
    a plugin the kit ships (the person chose kit rules over a ci check).
  - **The kit's ESLint plugin.** `scripts/lib/eslint-plugin.mjs`, plain
    Node, published as `@graph-rag-kit/nx/eslint-plugin` and loaded by
    every app's lint block: `spec-file`, `marble-tests`, `ui-projection`.
    A file needs a spec when it contains a function or a class, arrow
    functions included, or is a `.vue` file; constants need none. The kit
    repository now lists `eslint` (10.16.0, already installed through Nx)
    as a dev dependency for the plugin's tests.
  - **Core rules in place of typescript-eslint's** (departs from the third
    pull request). Vue's config does not register typescript-eslint for
    `.vue` files, and registering it from the kit's block could clash with
    a team's own registration ("Cannot redefine plugin"). So
    `no-restricted-imports` is ESLint's (with a selector for
    `import x = require()`), `any` is a `TSAnyKeyword` selector and
    `@ts-` comments are `no-warning-comments`, the same for every
    framework.
  - **React and Next.js** check class components and the `style` prop
    with core selectors. With ESLint 10, Nx's React config registers only
    `react-hooks`, because `eslint-plugin-react` and `jsx-a11y` have no
    ESLint 10 release; `eslint-config-next` still loads both for Next.js,
    but the kit uses the same selectors in both frameworks. Next.js keeps
    no client data library: TanStack Query fails lint there (D32).
  - **`noInlineConfig` everywhere.** The React, Next.js and Vue blocks now
    set it, as Angular's did (the third pull request left this open).
  - **Vue**: `<script setup lang="ts">` with type-based props and emits,
    and no `<style>` block, `style` attribute or `:style` binding.
  - **RxJS** (D32): the generator adds `rxjs` 7.8.2 (the latest release,
    2025-02-22) to a React app, since the person allowed streams there;
    Next.js and Vue install none, and their skills say a stream is a
    person's change.
  - **The DevTools** (D32): pinned at 22.0.0 (released 2026-08-31; its
    `@ngrx/store` peer is optional), connected through the kit-owned
    `src/app/devtools.ts` and replaced in the production build by
    `devtools.prod.ts`, which exports the toolkit's stub. nx-e2e builds a
    store into a screen and finds the DevTools code in the development
    bundle and not in the production one. `httpMutation`, which calls
    `HttpClient` itself, fails lint outside the API client.
  - **Next.js on Vitest** (D30). `@nx/next` 24.1.0 supports
    `unitTestRunner: vitest`; the fixture was recorded again from it, and
    the shell's specs moved from `specs/` to beside what they test.
  - **The shells** gained a spec per unit and `src/testing/memory-storage.ts`
    for the specs; Angular's three inline templates moved to `.html`
    files.
  - **Upgrading.** No release has shipped the redesign app yet (0.1.0
    predates it). An app made from an earlier commit gets these rules as
    errors at its next upgrade, while the generator puts back only the
    wiring: its shell lacks the new specs, Angular's inline templates fail
    and Next.js stays on Jest; make the app again.
  - **gRPC and signals** (D36): browser gRPC clients bypass `HttpClient`,
    so `httpResource` cannot serve them; a signals-first read uses
    `resource()` over the Promise-returning client, and interceptors belong
    to the transport.
  - **Upstream skills read** at their pins: their examples call `fetch`,
    SWR or database clients from components, style with CSS and `style`,
    install packages and tools, and (vuejs-ai) use JavaScript and the
    Options API. The rules skills name the differences found.
  - **Versions checked** for the new rule ids, at the floors and the
    newest of Nx 24.1.0's ranges: `eslint-config-next` 16.4.0 (below the
    `~16.4.1` Nx writes) and 16.4.6, with `next` 16.4.0 and 16.4.6;
    `eslint-plugin-vue` 10.8.0 and 10.13.0; `vue-eslint-parser` 10.4.1 and
    10.5.1; `eslint-plugin-react-hooks` 7.1.1. And Next.js 16.4's
    `updateTag`, `cacheLife` and `cacheTag`, which `frontend-rules-next`
    names.
- 2026-12-01, review of build step 5f, fourth pull request (three Opus 5.5
  reviewers at max effort, since the Fable 5.2 allowance was used up:
  correctness, lint enforcement, hygiene and docs):
  - **Lint run from the workspace root saw nothing.** With the
    `@nx/eslint/plugin` option `cwd: 'workspaceRoot'` (which Nx's own
    `convert-to-inferred` writes), Nx runs ESLint from the root with
    `--config`, and the `src/**` globs matched nothing, with ci green.
    Every kit entry now sets `basePath` to the app's folder, and the
    kit's rules read paths from it (`root`), not from ESLint's working
    directory.
  - **A Vue comment switched every rule off.** `eslint-plugin-vue`'s
    `vue/comment-directive` honours `<!-- eslint-disable -->` whatever
    `noInlineConfig` says; the block turns it off.
  - **`@ts-` comments in other forms** (`/// @ts-expect-error`,
    `/** @ts-ignore */`) passed `no-warning-comments`; it now reads every
    decoration.
  - **Route tables needed specs** in React and Vue, against D31: they are
    exempt now, and every exemption is anchored to the app's folder.
  - **More ways to the network**: Node's network modules, `undici`,
    `got`, `ws` and other clients, VueUse's network functions, an import
    named `fetch`, a computed key, `import.meta.glob` and a path into
    `node_modules`. Inside the API client, a store, a route segment or a
    re-export of `generated/` fails; the app config exports `appConfig`
    only; the toolkit's DevTools functions stay banned there.
  - **Code outside `src/`** escaped every rule; it now fails lint, config
    files and declarations aside. A stylesheet import outside the entry
    file fails too, and ci refuses `@utility`, `@layer`, `@plugin` and
    colour values added to the stylesheet.
  - **Angular**: `@Output()` (`prefer-output-emitter-ref`), `.subscribe()`
    in a component, a `style` host binding or `@HostBinding('style…')`,
    spread or computed decorator metadata, a template outside the
    component's folder, an aliased decorator, a namespace `signalStore`
    and a `withDevtools` of its own now fail. ci requires exactly one
    DevTools replacement.
  - **React and Next.js**: a `style` spread or passed to `createElement`
    fails; an error boundary (`<Name>ErrorBoundary`) is the one class
    allowed. **Vue**: `style` in an object `v-bind` and `defineComponent`
    fail.
  - **The kit's rules were text searches.** A spec now needs a test that
    asserts; comments count for none of the rules; marble detection
    follows one local re-export and counts `toObservable`; inline
    templates are told by `physicalFilename`, so a checkout under a folder
    named like a file still works.
  - **ci reads more of what is in effect**: every source file in the app
    must be linted through the app's own config (an `ignores` entry for
    one folder or a nested config failed nothing before), `ui/` and
    outside-`src/` samples join the comparison, a `lint` target or
    `targetDefaults` that sets anything but caching fails, and the kit's
    version is a shared input, so a kit upgrade busts the lint cache.
  - **The skills.** The marble example multiplied strings (it now gives
    values); Next.js specs mock `next/cache` and await async Server
    Components; the `rxMethod` test passes an injector and a stand-in for
    `onInit`; `ngrx-signalstore` no longer requires marble tests outside
    the redesign app; each skill says exactly what the marble, spec and
    projection rules check, that leaf components stay in their screen's
    folder, and that the smoke test needs `npx playwright install`. The
    "this skill wins" lists gained the conflicts the review found
    (Angular's `ng add` and `async` pipe, React's barrel imports and
    render props, Next.js's commands, Vue's slots and test packages).
  - **Docs.** D36 now covers every framework; D20's reason for standalone
    skills is that an install may hold no other framework's set; the
    AGENTS.md template and `check-redesign-web`'s summary name the DevTools
    files; the old shell specs use the shared storage helper.
  - **Not done**: `test-ci` does not depend on `redesign-env` (overriding
    its `dependsOn` would drop the per-file targets Nx infers for it), and
    a parser, processor or rule code swapped in a team entry is beyond the
    comparison; both are listed in D31.
- 2026-12-02, Phase 7's API client (build step 5g, first pull request):
  - **Build step 5g in three pull requests**: (1) the API client and its
    mock; (2) the conversion role, its check and the Playwright acceptance
    tests; (3) the `/preview/chat/<state>` route and the recorded
    converted app.
  - **The client is generated whole** (D36). `kit-tools api-client` writes
    `apps/redesign-web/src/app/api/` from the screens brief's endpoints and
    the shapes of the brief's snapshot, for the framework `kit-install.json`
    records; `check-api-client` runs in ci wherever `check-redesign-web`
    does. The D31 gap "the client's own hand-written code" is closed: ci
    refuses any file the command does not write, a link, or a file in
    `generated/`. A run removes the files an earlier run wrote and leaves
    any other file for a person, which ci names.
  - **A mock in the app's process**, not a server: it is the seam D36
    planned for REST and gRPC alike, needs no port in tests or the smoke
    test, and its samples are typed literals, so the app's own typecheck
    proves they fit the inventory's types.
  - **Samples** are made from each shape, never invented: `<name>-<n>`
    strings (a date, an email, a uuid or a URL for those formats), numbers
    `n * 100`, the first enum value, two items per array, and `null` for a
    nullable member that would need its own type again. A type that needs
    itself through required members has no finite sample, and the endpoint
    that names it is left out.
  - **Partial clients.** D36 said the generator refuses an endpoint
    without shapes; it now leaves that endpoint out and lists it, as it
    does an endpoint with no finite sample or with two parameters it would
    name alike. It fails outright only when the brief names no endpoint it
    can serve, or when one type name would stand for two shapes. A screen
    that needs a left-out endpoint stops and reports it, as the rules
    skills already say.
  - **`REDESIGN_API_URL`** joins the build-time settings: an http or https
    URL, or a path on the app's own origin (a proxy). Any other value fails
    `redesign-env`. Next.js reads it on the server, where only an absolute
    URL works.
  - **REST only, for now.** A `GRPC` method rejects with 501 over REST;
    the browser gRPC transport waits for the `.proto` contract (6a). Auth
    headers, cookies across origins and retries are not in the transport
    yet: the real backend is reached in a later step, and its auth is
    decided there.
  - **Names.** Methods take their action's name (`getInvoice`); two the
    same get their controller's name, then the endpoint id. Names that
    would make lint fail in screens (`fetch` and the other network names),
    make the client a thenable (`then`) or shadow `Object`'s members get
    `call` before them. Types keep their inventory name as TypeScript can
    write it (`PagedResult<Invoice>` is `PagedResultOfInvoice`); the same
    name from two repos is declared once when the shapes are the same, and
    refused when they differ.
- 2026-12-02, review of build step 5g, first pull request (three Opus 5.5
  reviewers at max effort: correctness, enforcement, hygiene and docs):
  - **Compared byte for byte.** The first version compared the client
    after dropping whitespace, quotes, commas and parentheses, so that a
    formatter would not fail ci. Prettier still failed it (a leading `|`
    on long unions, unquoted keys, `semi: false`), and the comparison let
    behaviour change through: a dropped parenthesis, a line break that
    ends a `return`, inventory text lifted out of a comment. ci now
    compares bytes, and the generator lists the folder in
    `.prettierignore`, which `check-redesign-web` holds.
  - **The entry hands out no transport.** It exported
    `createApiClient(url)`, which reached any origin; that now lives in
    `create.ts`, which only the entry imports, and `send` is no longer
    exported. `import()` of a file inside the client fails lint, as a
    static import already did; path aliases are listed in D31.
  - **`generated/` and links.** Nothing writes `generated/` yet, so ci
    refuses any file there (in Next.js a `route.ts` there was a server
    route nobody checked), and any symbolic link in the folder.
  - **The app's own gates run in ci.** `capabilities-checks` ran only
    `kit-tools ci`, which reads the lint settings but lints nothing, so no
    rule of D31 ran on a pull request. The workflow now runs
    `nx run-many -t lint test build -p redesign-web` once the app exists
    (a gap since build step 5e).
  - **Deleting `project.json`** switched both app checks off; with the
    app recorded in `kit-install.json`, ci now fails instead.
  - **Generated code that did not compile**: the same type from two repos
    was declared twice; a nullable self-reference failed the whole run; a
    response type named `Call` met a local name (local names are reserved
    now); a `$` in a type name and enum values confused the imports, which
    now come from the shapes, not the text; a brief without an HTTP verb
    left unused code; a null path parameter's spec expected `null` in the
    URL. An inventory verb went into a spec unescaped; every inventory
    value is a literal now.
  - **status** said to run `api-client` when the run could only fail (no
    endpoint servable, a name clash, no recorded framework); it now says
    why and who decides. `REDESIGN_API_URL` refuses `//host`, another
    origin.
  - **Docs.** D36 no longer says the generator refuses an endpoint or
    that interceptors are written in the folder; the Phase 7 prompts and
    the upgrade notes run `api-client` again; the skills give every reason
    a method can be missing, and the Angular skill's `app.config.ts` row
    no longer provides the client's transport.
- 2026-12-02, Phase 7's conversion (build step 5g, second pull request):
  - **Choices** (the person running the kit, 2026-12-02): the
    `screen-builder` role writes the acceptance tests and a script checks
    them, rather than generated stubs the role fills; tests set the mock's
    answers per scenario, rather than living with its samples; one pull
    request per screen; the shipped workflow runs Playwright.
  - **Answers by argument.** A first idea keyed answers by method. In
    Next.js the mock runs inside `"use cache"` functions on the server,
    where no browser setting reaches and a cached read outlives a test, so
    answers match by method and argument, and the skill gives each
    scenario its own ids. In Next.js answers reach the server through a
    generated `mock-api` route; it keeps them in the server's process
    (`globalThis`), which the route and the pages share. The route is not
    in `src/app/api/` (lint bans route segments there), so its key is
    reserved, and `api-client` writes it and its spec, and ci compares
    them, like the e2e helper.
  - **What the check reads.** Test titles, `mockApi`, `expect`, `goto` and
    `method:` are read from the spec text with comments blanked, and a
    screen's calls from `api.<method>` in its folder. A screen that holds
    the client under another name, or a test that builds a title at run
    time, escapes the check; the skill says how to write them, lint and
    the tests themselves do the rest.
  - **Scenarios are the job's.** A screen's tests cover every scenario of
    its job's use cases (`redesign/jobs/jobs.json`), titled as in the
    brief's snapshot. The scenarios speak from the backend's side; the
    role acts as the screen's user to cause each request, and a scenario
    the screen can only partly show keeps its test and is reported.
  - **Preflight** gains `--phase convert`: the app, a current API client,
    the role and rules skills, and the next screen.
- 2026-12-02, review of build step 5g, second pull request (three Opus 5.5
  reviewers at max effort: correctness, enforcement, hygiene and docs; the
  person running the kit chose to fix everything found, the views and a
  verifier role included):
  - **Tests that never ran passed.** `check-conversion` read the spec's
    text, so `test.describe.skip`, `test.skip()` in a test or hook,
    `test.fail()`, a renamed `test`, a `grepInvert` in the Playwright
    config or a title in a string all passed. The spec is now read with
    comments and strings told apart and every way to skip refused, and
    `check-acceptance` reads what the run proved, which a config edit
    cannot hide.
  - **The screen's endpoints were a regex.** `api.<method>` in the
    screen's folder was all the check read; an alias, a helper in `ui/`
    or another folder got past it. Each screen now gets its own view of
    the client, and the kit's `screen-api` lint rule lets a screen import
    nothing else from it.
  - **The same role wrote the screen and its gate.** The
    `acceptance-verifier` role, the delta-verifier's pattern, now reads
    the tests step by step, and the script checks every quote.
  - **Committed env files ran code in every gate.** Nx loads `.env`-style
    files from a project into each task, so a committed `.e2e.env` with
    `NODE_OPTIONS` made every Nx gate pass. ci refuses committed env files,
    the workflow turns Nx's loading, `NODE_OPTIONS` and Nx Cloud off, and
    the template `.gitignore` covers `*.env`. ci also refuses Nx Cloud
    settings in `nx.json`, and a command or a foreign executor in place
    of the app's or the e2e project's targets.
  - **A convert pull request could shrink its own scenarios** by editing
    `redesign/jobs/jobs.json`; `check-pr` now refuses a screen and
    `redesign/` together, and two screens.
  - **Status and the prompts said to commit only `src/app/api/`**, while
    `api-client` also writes the e2e helper and the Next.js route; they
    name all three now, as `.prettierignore` does.
  - **Smaller fixes**: a seeded error's `endpoint` is the endpoint id; an
    object in `args` matches in any key order and as a subset; the route
    takes only the helper's requests and keeps at most a thousand
    answers; `smoke` is reserved; files in `mock-api/` other than the
    route are refused; a route without its folder fails; under
    `tanstack-query` an error scenario's query does not retry a 4xx.
  - **Still limits.** The Playwright config is the team's (a global
    teardown could rewrite the report before it is read); a person
    protects the workflow itself (code owners on `.github/`, an agent
    token without workflow rights); `check-conversion` re-checks every
    converted screen on every pull request; the screens' evidence hash
    does not cover the use cases' scenarios, which `check-pr`'s rule
    stands in for; a read with no argument can be answered once per run.
- 2026-12-02, the chat designs preview (build step 5g, third pull request):
  - **Build step 5g in four pull requests** (the person running the kit
    chose to split the last one): (3) the `/preview/chat/<key>` route;
    (4) the recorded converted app, all five screens in all four
    frameworks, which the plugin's end-to-end test replays.
  - **The preview shows the normalized designs**, not a panel built by a
    role (the person's choice, after weighing both): it is a page for
    reviewing the designs in the app's theme, needs no model and no
    recording, and ci can compare it byte for byte. A chat panel built in
    the app's framework would be rebuilt once the app has a real backend,
    so it is future work (D36).
  - **The flag is a build-time setting**, `REDESIGN_PREVIEW_CHAT`, off by
    default, rather than "development builds only". The settings module,
    rewritten before every build, re-exports the preview's routes or an
    empty list: Angular's esbuild cannot fold `redesignEnv.previewChat`
    across modules, so a check of the setting alone would have left the
    designs in a flag-off bundle.
  - **The designs' markup goes through an allowlist** before the app
    renders it as raw HTML. Stitch's output is model output; Angular's own
    sanitizer would drop its fields and buttons, so the kit's component
    trusts only what `chat-preview` wrote and ci compared. The box is
    `inert`, so nothing in a design takes focus or a click.
  - **Raw HTML is banned elsewhere** (D31), which the lint block did not
    do before: `innerHTML` and its kin in code, Angular's `[innerHTML]`,
    React's `dangerouslySetInnerHTML`, Vue's `v-html`. The rules skills
    say so (the chat panel builder's skill already did). Next.js's root
    layout keeps its theme script, the one exception.
  - **`smoke` was not refused** by the screen decision, though D36 said
    so; it is now.
  - **`check-pr` counts `src/app/preview/` as generated**, so a pull
    request that renormalizes the chat designs can carry the rerun.
  - **Older installs**: the shell's route table is the team's, so an app
    made before this release lacks `...previewRoutes`; `check-chat-preview`
    names the line to add, and `npx --no kit-tools chat-preview` writes
    the folder. The new setting is a shared input in `nx.json`, which the
    generator, run again, adds.
- 2026-12-03, review of build step 5g, third pull request (three Opus 5.5
  reviewers: correctness, enforcement and security, hygiene and docs):
  - **The allowlist lost the rest of a design** after a `<meta>`, `<link>`
    or other void element written without its slash: it waited for an end
    tag that never comes. Every HTML void element is now void.
  - **A browser's parser could move design markup out of the box.** In
    Next.js's server render, `<li><div><li>` closes the `div` early, so a
    later `</div>` closed the box and left a live button outside it. The
    allowlist now closes elements where the parser would (list items,
    paragraphs, headings, buttons, options) and drops table parts and
    select content the parser would move; a fuzz of 200,000 inputs against
    a spec-following parser gave the same tree every time.
  - **Classes could fetch or reach past the design**: `bg-[url(…)]`
    loaded a remote image, and `!transform-none` on the body undid the
    box. Classes that fetch, hold `&` or an arbitrary variant are dropped,
    and the body's classes go on an element inside the box.
  - **The raw-HTML ban had gaps**: template-literal and quoted keys,
    `Reflect.set`, Angular's `setProperty` and `[innerHtml]`, `setAttribute`,
    `DOMParser`, `document.write`, `.call` on `bypassSecurityTrust*`, a
    Blob of HTML, React's lowercase `srcdoc`, Vue's object `v-bind`,
    dynamic arguments and `.camel`. All fail lint now; a name held in a
    variable is in D31's list of what lint cannot see. Next.js's layout
    exemption took any identifier; it takes only `APPLY_STORED_THEME`, a
    constant string.
  - **The preview's code could be reused** to render other markup: lint
    refuses an import of the preview outside the settings module, and the
    designs are frozen.
  - **The flag could be bypassed**: the route-table check read comments
    and passed a missing or linked table, and a `redesign-env` target with
    `options.env` forced the setting on. Comments are ignored, a missing
    table fails, and the target takes only its command and cache.
  - **Smaller fixes**: an unknown framework in `kit-install.json` stopped
    `ci` midway, now a problem like any other; `chat-preview` refuses to
    write through a linked folder, and the check reports one; SVG
    `transform` survives; `<!-->` and `<script/>` read as a browser reads
    them; the route takes the design's key, as `/preview/chat/<key>`; the
    generated Angular page uses no RxJS; the designs spec no longer fails
    on harmless text; the Next.js end-to-end test checks a flag-off build
    answers 404, where it checked nothing; `status` passes on the check's
    own fix; the prompts that renormalize the chat designs rerun
    `chat-preview`, and the upgrade notes name it.
- 2026-12-03, the recorded converted app (build step 5g, fourth pull
  request):
  - **What is recorded.** The five approved screens as the
    `screen-builder` role writes them, in all four frameworks (the
    person's choice), and each screen's acceptance tests with the
    `acceptance-verifier` role's reading, under
    `examples/invoicing/recorded/redesign/app/`. Claude wrote them
    following the two skills, each framework in a real generated app,
    with a separate agent as the verifier, which had not seen how the
    tests were written.
  - **Layout.** `app/<framework>/<screen>/` holds one screen's pull
    request as files under `apps/redesign-web/`: the screen's folder, the
    `ui/` components it is the first to use, and the route table as it
    reads after that screen (in Next.js, the navigation). The acceptance
    tests and readings sit once, in `app/e2e/`, rather than in each
    framework's `e2e/src/` as the plan had it: every framework shows the
    same page by role and name, so the same tests and the same reading
    hold for all four.
  - **The replay** (`packages/nx-e2e`, a second test per framework, after
    the install test): the pipeline's records a conversion needs (the
    shaped 1.1 inventory, the 1.1 scenarios and their ids, the approved
    screens, the brief and the jobs) and the API client are committed;
    then each screen is a branch and a commit, in the brief's order, that
    passes `check-conversion` and `check-pr --base main` and is merged.
    Then lint, the unit tests, the build, ci's checks of the app, every
    acceptance test in both themes and `check-acceptance` once. Any change
    to a test after its reading fails `check-conversion`; the replay's
    change, to expect what the screen does not show, also fails Playwright
    and `check-acceptance`. It is the recording's drift alarm (the
    example's README says how to refresh it). It blocks for Angular only:
    React, Vue and Next.js run in the job that is not required yet (D30).
    The plan ran `status`, `check-conversion` and `check-pr` on each
    commit, then all of `ci`. Two departures: `status` is not run, because
    it walks every phase and the replay carries only what Phase 7's
    conversion reads (the graph package's end-to-end test holds `status`
    through Phase 7); and of `ci`'s checks the replay runs the app's
    (`check-redesign-web`, `check-api-client`, `check-chat-preview`,
    `check-conversion`), since `check-jobs` and `check-screens` need
    Phases 5 and 6's records. The replay copies whole route files, so a
    change to the shell's route template is overwritten there, not tested.
  - **Where the screens depart from their designs**, as the role reports
    it. The brief gives close-the-month only the lock endpoint, so it has
    no month picker or table of the month's invoices: the person locks an
    invoice by its id. Correct-a-closed-month has no read endpoint, so it
    names the invoice by its id; `CreditNoteRequest` has no reason field;
    and it gains a lock panel for its job's lock scenario.
    Explain-a-rejected-credit-note has only the endpoint that issues a
    credit note, and nothing reads a refused one, so it is a page that
    issues the credit note a customer asked for and explains a refusal in
    plain words (the person's choice over a page that only says what it
    lacks); its button says so. Buttons read "Look up" and "Credit" where
    the designs say "Check", "Find" and "Credit this invoice". The
    verifier marks five of the twelve tests `partial`, all on the three
    screens with no read endpoint: a Given about the invoice's status, or
    a Then about it after a lock or a credit, rests on the mock's answer
    rather than on anything the screen shows. Endpoints a design assumes
    but the backend lacks are on the roadmap.
  - **Per framework.** Angular's lint refuses a `<label>` around projected
    content, so its `Field` takes the control's id; Vue's components have
    two-word names (`ActionButton`, `TitledPanel`), as its lint requires;
    Next.js calls the API client only on the server (cached reads keyed by
    the address, server actions for writes), where the mock's answers
    live, and its route announcer has role `alert` on every page, so the
    tests look for a screen's alert or status inside `main`. The theme has
    no error colour, so errors use `status-bug`; a company theme should
    add one. Next.js's cached reads are keyed by the invoice id alone and
    its server actions call the backend for anyone who can reach the app:
    fine while the app has no sign-in, to revisit before a real backend
    with roles is attached.
- 2026-12-03, review of build step 5g, fourth pull request (three Opus 5.5
  reviewers at max effort: correctness, enforcement and security, hygiene
  and docs):
  - **A success answer for a write proved nothing**: it equalled the
    mock's own default, so a test passed if the screen sent the wrong id
    or amount, or no request. The generated mock now refuses a write no
    answer matches once a test has set answers (D36), and the skills say
    so; a wrong lock id now fails its test in both themes.
  - **The explain screen wrote to read**: to explain a refusal it sent
    the credit note again, and one the backend now accepted was issued.
    It now says it issues the credit note (above), and only a refusal
    (a 4xx) is explained; another failure is an alert.
  - **Screen bugs**: correct-a-closed-month let the lock and the credit
    note run together (two results, or a second credit note in Vue); now
    one action runs at a time. Angular's billing queries showed a late
    credit result against the invoice looked up since; React's look-up
    did nothing for the same id twice and could show two statuses; Vue's
    stores kept a screen's results across navigation; Next.js's error
    page never read again and its correction action turned a malformed
    request into a lock; Angular's panel title showed as a tooltip.
  - **Smaller fixes**: unit specs that could not fail; the skills'
    examples looked for an alert outside `main` and asserted the mock's
    own text; React and copied Next.js files used double quotes, unlike
    the shell; comments that described code that is not there; test data
    shaped like the example's Jira keys; the counts and the departures in
    the entry above; the end-to-end test's descriptions, its guard on the
    install test, and the README's refresh steps.
- 2026-12-06, Phase 8's API contract (build step 6a, first pull request;
  D40 and D41 added, D14 and D27 extended):
  - **Plan** (agreed with the person running the kit on 2026-12-05). 6a is
    three pull requests: this one, the API contract; the second, the data
    and runtime contracts from source with the extractor profiles'
    extensions and the example's release 1.2 (SQL Server tables, a view, a
    procedure and a trigger, and the repository that runs them; 1.0 and
    1.1 unchanged); the third, `kit-tools introspect-db`, read-only
    catalog reads merged into the data contract. There is no
    frontend-or-full-rewrite gate in 6a: Phase 8 always follows Phase 7,
    and the gate comes with 6b.
  - **Choices made here** (the person's, 2026-12-06): every response is
    `default`, since the inventory records no status code; every snapshot
    needs shapes before its contract, and `status` asks for them; ci
    recomputes the changelog with pinned oasdiff and buf rather than trust
    the committed one; a gRPC contract is the served services' `.proto`
    files and their imports, matched both ways with
    `detected.grpc_unimplemented`.
  - **Departures from the design agreed outside this repo on 2026-12-01**
    (contracts per release, with an OpenAPI document and a data
    contract). Validation rules, status
    codes and security schemes are not in the contract (the inventory has
    none; status codes may come with an inventory extension, security with
    the runtime contract). Non-HTTP entry points stay in
    `x-entry-points`, but gRPC services are their `.proto`, not
    OpenAPI. The design's "every table an endpoint touches" check waits
    for the data contract.
  - **One pull request for all snapshots**: the graph reads the contracts,
    so it reloads once after Phase 8, not once per snapshot.
  - **The example** gained `recorded/1.0/types/` (the same declarations as
    1.1, without the lock endpoint, which 1.1 adds); the graph end-to-end
    test adds 1.0's shapes with `extract-types`, writes and checks both
    contracts, renders the 1.1 changelog with oasdiff's "endpoint added",
    passes ci, refuses a hand edit, a missing operation, an uncited
    schema, a forged hash, a doctored changelog and a 3.0 document, and
    loads the contracts into the graph. gRPC, entry points, unresolved and
    library types and both changelog tools are unit tested.
- 2026-12-06, review of build step 6a, first pull request (three Opus 5.5
  reviewers at max effort: correctness, enforcement and security, hygiene
  and docs):
  - **A forged index ran code in ci.** `check-contracts` fed the committed
    `proto/index.json` and `openapi.yaml` to buf and oasdiff, so a path
    with `..` overwrote a file outside the temporary folder (the buf
    executable itself) before buf ran, and a `$ref` let oasdiff read a
    file or fetch a URL. The changelog tools now read only contracts built
    from the source (D41); paths that leave the folder are refused there,
    by the index schema and by `check-evidence`.
  - **A removed contract was not checked.** ci skipped a snapshot without
    `openapi.yaml`, so a forged `changes.json` beside no contract passed
    and was rendered. ci now checks every snapshot with `contracts/`, fails
    a contract the base branch had, counts files renamed out of a
    snapshot as touching it, and the changelog ignores `changes.json`
    without its contract.
  - **buf across repos and roots.** One workspace for every repo failed
    when the set of gRPC repos changed, paired the wrong repos, and refused
    one path in two repos; a root that moved when a file gained its first
    import reported every file deleted. buf now runs per repo, from the
    import folder, which the package gives when nothing is imported;
    buf's compile errors (also exit 100) fail instead of being recorded;
    a file buf finds deleted is named by its path.
  - **The .proto parser** read braces, `service`, `rpc` and `import`
    inside strings, so a string could hide rpcs from the both-ways check
    or add a service. Strings are now blanked before reading.
  - **Stable output.** Sorting used the machine's locale; oasdiff read its
    own settings file (which can change its language); CRLF sources made
    copies that git stores differently. Now code-unit order, English
    without the settings file, and copies with git's line endings.
  - **Crashes became problems.** A missing copy, a malformed index, an
    unparseable `openapi.yaml` or a type missing from `types` stopped all
    of ci with a stack trace; each is now a problem of its gate. A
    contract OpenAPI refuses (an optional path parameter) is no longer
    written. `TRACE` is an operation, not an entry point.
  - **status and the shipped agent workflow.** status ran the full check
    and so called a missing oasdiff or clone a failing contract; it now
    names a person's install or `clone-sources`. The agent workflow
    installs oasdiff too, and both workflows name it in `OASDIFF_BIN`, so
    a package's bin of that name, first on npx's PATH, is not used.
  - **Licence.** The vendored OpenAPI schema moved to
    `packages/tools/src/vendor/openapi-3.1/` with `LICENSE.upstream` and a
    NOTICE of the changes, shipped in the plugin; D39 says so. Its `$id`
    is the kit's, since the file differs from the published one.
  - **Reuse and smaller fixes.** The reachable-types walk is shared with
    the API client (`reachableTypes`), and `isGrpc`, `grpcMethod` and
    `sha256` come from the existing modules; the OpenAPI schema compiles
    on first use, not at every command's start; a gRPC endpoint's graph
    edge no longer claims it takes and returns nothing; the clash message
    names both types; the command's summary separates OpenAPI and `.proto`
    breaks. D40 and D41 were rewritten in shorter paragraphs and moved
    after D39; README, the capabilities repo's README and AGENTS.md,
    `.env.example`, the extractor and graph-load skills and the Phase 3
    prompt mention Phase 8.
  - **Accepted limits.** One OpenAPI document per snapshot, so one method
    and path served by two repos stops Phase 8 (the prompt says to stop);
    a `.proto` is read as UTF-8; the step from Phase 7 to Phase 8 inside
    `status` is one line that the end-to-end test does not reach, since
    it never converts all five screens. Outside this change and recorded
    for later: the shipped checks workflow runs `npm ci` with the pull
    request's own scripts, and inventory shapes can be edited by hand
    within D14's trust model; CODEOWNERS on `package.json`, `.github/` and
    `tools/` is the person's guard.
  - **Tests.** New unit tests cover two repos and a removed repo in buf,
    a deleted file buf reports, copies that do not compile, a path that
    leaves the folder, strings in a `.proto`, the root from the package,
    a name clash, an optional path parameter, copies re-read with CRLF
    sources and a forged index path, and a tool of another version; the
    graph end-to-end test removes a contract and forges its changelog.
- 2026-12-07, Phase 8's data and runtime contracts (build step 6a, second
  pull request; D42 and D43 added, D14, D27, D40 and D41 extended):
  - **Choices made here** (the person's, 2026-12-07): the facts come from
    new optional inventory sections (`database`, `runtime`) that the
    extractor fills, not from a kit parser; what the source does not say
    is unresolved with a reason, with no person-written input; the
    example gains release 1.2, walked through Phase 2; the kit's diff of
    both files goes into `changes.json` and the graph loads the database
    objects in this pull request, so the third only adds `introspect-db`.
  - **The example's release 1.2**: storage moves to SQL Server
    (`database/` with an SSDT project, three tables, an index, a view, two
    procedures and a trigger; `src/invoices/invoice.repository.ts` runs them;
    `src/config.ts`, `src/database.ts` and `src/auth.ts` give the runtime
    contract a connection, a JWT scheme and settings), and INV-17 caps the
    credit notes on an invoice at its total, checked by the procedure and
    repeated by the trigger. The first idea, "a locked invoice cannot be
    credited", was already true in 1.1 (locking sets the status, and only
    paid invoices are credited), so it would have changed nothing. The
    frontend's 1.2 is its 1.1 commit. 1.0 and 1.1 are unchanged; they gain
    `recorded/<label>/contract-facts/`, which says they define no database
    and leaves their auth and tenancy unresolved. 1.2 is walked after
    Phase 8 in the graph end-to-end test (a person adds it to the config
    and its tickets, `jira/1.2.csv`), so Phases 3 to 7 still end at 1.1.
  - **Departures from the design agreed outside this repo on 2026-12-01.**
    The runtime contract records no pooling settings read from a
    connection string (only what code writes) and no issuer, audience or
    JWKS values, only their setting names. Inline SQL in backend code is
    not captured yet: 6b, which runs the same SQL, adds it. The design's
    check that every table an endpoint touches is in the data contract is
    `unresolved` instead of a failure until `introspect-db` exists.
  - **Accepted limits.** Postgres overloaded functions keep the first
    overload (the profile lists the rest in `detected`); Phase 2's diff
    does not yet treat a changed procedure body as a change to the
    endpoints that run it (1.2's endpoints change through `db_objects`);
    the secret scan is a pattern check, so a profile must never cite a
    line that holds a secret.
  - **Tests.** Unit tests cover the checks the schema cannot make, the
    secret scan, the build with citations, definitions and users, a
    forged hash, re-reading citations, `mergeDataFacts` and both diffs;
    the graph end-to-end test adds the sections to 1.0 and 1.1 with
    `extract-data`, refuses a leaked value in `runtime.json`, walks 1.2,
    writes and checks its contracts and changelog, refuses a hand-edited
    `data.json` and a forged citation, and loads the objects into the
    graph.
- 2026-12-07, review of build step 6a, second pull request (three Opus 5.5
  reviewers: correctness, enforcement and security, docs and hygiene):
  - **A manifest removed hid every gate.** ci ran a snapshot's gates only
    while its manifest existed, so a pull request that deleted
    `snapshots/<label>/manifest.json` could rewrite `runtime.json` and
    pass. A removed manifest now fails ci (`check-pr manifests`), and the
    contracts are checked by what the diff touches, for every snapshot
    with contracts on disk or on the base branch, even one the config no
    longer names.
  - **Facts are held to their citations.** A citation was only re-hashed,
    so a frozen inventory could gain an invented column, or a setting or
    procedure pointed at any real lines. `contracts` and `check-data` now
    refuse a fact whose name is not in the lines it cites (D42, D43);
    `runtime.database` may not be `null` when an endpoint uses database
    objects. A value picked from a fixed list under a correct citation
    stays the extractor's word, as D14 accepts for types.
  - **The secret scan.** It refused ordinary repos (a long key, index or
    setting name read as "a long encoded value"; SQL such as
    `SET Password = HASHBYTES(...)` as a credential) and missed
    `DB_PASSWORD=...`, JSON and Postgres passwords, signed tokens and a
    credential under a pooling key; its URL pattern was quadratic on a
    long token. It now skips names, needs a literal after a credential
    keyword, knows signed tokens and common access key formats, bounds
    the URL scheme, and flags any value under a credential key.
    `contracts` scans what it would write before writing; a definition
    that holds a secret is withheld (`null`, still cited) rather than
    stopping the pipeline; `validate` scans the committed contracts.
  - **What profiles document now passes.** An index on an indexed or
    materialized view is accepted and written under the view; DDL and
    TRUNCATE-only triggers listed in `detected` are exempt from the
    both-ways rule, and those `detected` keys travel with `extract-data`;
    a repo with no endpoints whose `database` names an engine is read.
  - **The diff.** It ignores key order, calls a column type newly read
    from the source `info` (and no longer prints `[object Object]`), and
    makes a changed foreign or unique key `breaking`; D42 and D43 now list
    every level the code gives. A `changes.json` from the first pull
    request still validates (`data` and `runtime` are optional in its
    schema), and `check-contracts` asks for `contracts` to be run again.
  - **Docs.** The upgrade note says existing inventories need
    `extract-data`; the T-SQL profile's version is `160`; the profiles
    agree on when `sign_in` is `url`, qualify the names in their fixtures,
    and say a citation must contain its name; "API contract" became
    "contracts" where data and runtime are meant (README, prompts, the
    graph-load skill, the MCP tool, the CLI group).
  - **Hygiene.** One `citeLines`, `citedText` and `byCodeUnit` in
    `shapes.ts`, one column formatter shared with the graph; a dead check
    (`uncitedProblems`, which the schemas already enforce) and an unused
    table removed; `unresolved` no longer names a build step.
  - **Accepted limits.** A trigger or index in one repo on a table
    another repo defines is refused; when two repos define the same name,
    `used_by` credits both; a database that moves to another repo reads
    as removed and added; the scan is a pattern check and cannot see every
    secret format; inventories under `snapshots/*/inventory/` are, like
    `tools/`, best guarded by CODEOWNERS.
