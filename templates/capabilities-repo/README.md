# Capability catalogue

A catalogue of what the product does, generated from its source code, git
history and Jira, with every behaviour scenario linked to the source lines it
came from. Built with the graph-rag kit (`@graph-rag-kit/nx`); see `kit-install.json`
for the version.

## Read it

Open `snapshots/<label>/index.md` for the capability list of a release, then
any file under `snapshots/<label>/capabilities/`. Each scenario links to the
exact source lines that support it. Scenarios marked `observed` describe what
the code does, which is not necessarily what was intended; `intended` ones
also quote the ticket that asked for them.

`CHANGELOG.md` explains every release after the first, ticket by ticket:
scenarios added, changed and removed, code changes no ticket explains,
tickets closed with no code, and where a ticket and the code disagree.

## How it is built

1. Extractors (one per source repo, in `tools/extract-<repo>/`) list every
   entry point, screen and database object. They are programs, not models.
2. Agents collect verbatim evidence per entry point, write scenarios from it,
   and a second agent audits each scenario against the evidence.
3. `kit-tools` checks every snippet against git, every verdict against the
   evidence, and renders the Markdown. Pull requests cannot merge unless the
   `capabilities-checks` workflow passes.
4. For each later release, `kit-tools diff` finds what changed and which
   commits did it. Ticket keys in branches, commits and pull requests link
   changes to tickets; an agent proposes the rest on quoted evidence only,
   and a person decides the uncertain ones. Agents then rewrite only the
   scenarios of changed entry points; unchanged ones are carried forward.
5. People approve the taxonomy and review a sample of every batch.
6. `kit-graph load` puts these records, and nothing else, into a knowledge
   graph (Neo4j) with vector and full-text search. Its MCP server answers
   agents; its triage service sorts a report into bug, regression, feature
   request, works as designed or unclear, with the evidence. A model only
   reads the report against the scenarios; code decides, and
   `triage/eval/report.md` measures it against Jira history.
7. `kit-graph gaps` reads the graph for gaps: asks several clients repeat,
   declined or parked tickets nothing answers, things that can be created but
   never read back, capabilities only one client asked for, UI endpoints no
   screen calls and no traffic reaches, and near-identical scenarios. An agent
   proposes roadmap items from them with quoted evidence, `kit-tools` checks
   every quote, and `roadmap/roadmap.json` holds each item with a person's
   decision. Nothing downstream retires or merges anything a person has not
   accepted.
8. Google Stitch (or a person with Claude Design) draws a chat panel for the
   existing app from a brief whose examples are quoted from the scenarios;
   `kit-tools normalize-design` maps every design onto the company theme
   tokens and fails any value it cannot map.
9. The panel is built into a clone of the frontend in that app's own
   conventions, checked by `kit-tools check-chat`, and offered as one draft
   pull request that a person merges. It asks the triage service what a
   screen does and sends problem reports to it. Separately, an agent groups
   the capabilities into user jobs per role, with quoted evidence a script
   re-checks.
10. An agent ranks the user jobs by Jira ticket volume, the clients asking
    and the entry points they cover, and proposes the first five screens of
    a redesign, one per job. A person approves them or swaps other jobs in,
    in `redesign/screens/decision.json`; nothing is designed until then.
    The approved screens are drawn and normalized by the same route as the
    chat panel. A person then installs the sample app, `apps/redesign-web`,
    with the kit's `redesign-web` generator: Angular, React, Next.js or Vue
    through the framework's own Nx plugin, Tailwind on the company theme,
    lint rules that allow only the theme's colours and no arbitrary
    values, plus the app's code rules (a spec per unit among them) and a
    ban on reaching the network outside its API client, a light/dark toggle
    and a disclaimer banner. The extractors add
    the request and response shapes of the endpoints, and
    `kit-tools api-client` generates the app's API client and its mock API
    from them.

AI design tools can hallucinate: the chat designs and the first screens are
a starting point for how the app could look, not a specification.

## Run it

`npx --no kit-tools status` says what to do next. Agents follow
`AGENTS.md` and the prompt that `status` names.

## Set up once

- Secrets: `APP_REPOS_TOKEN` (read access to the source repos) for the checks
  workflow. For unattended agent runs also `ANTHROPIC_API_KEY` and
  `AGENT_GITHUB_TOKEN`, and set the variable `AGENT_RUNS_ENABLED` to `true`.
- Protect the main branch and make the `checks` workflow a required check.
- Turn on automatic deletion of merged branches; `next-batch` treats an open
  `batch/*` branch as a batch waiting for review.
- Before Phase 5: set the repository variable `ROADMAP_DECIDERS` to the
  logins of the people who decide the roadmap, comma-separated, and add
  `roadmap/roadmap.json` to `CODEOWNERS` with them, with code-owner review
  required on the main branch. `check-pr` makes sure a decision is set in a
  pull request of its own, signed by its author, who must be a decider; only
  branch protection makes sure a person, not an agent's account, opened it.
- Before Phase 7: optionally set the repository variable `SCREEN_DECIDERS`
  to the logins of the people who approve the screens of the redesign
  (`ROADMAP_DECIDERS` is used when it is not set), and add
  `redesign/screens/decision.json` to `CODEOWNERS` with them.
- Before Phase 8: install [oasdiff](https://github.com/oasdiff/oasdiff)
  1.42.0 where agents run, on the `PATH` or named in `OASDIFF_BIN`. buf
  comes with the kit (`@bufbuild/buf`). Both shipped workflows install
  oasdiff themselves.
- Phase 7's sample app: set `REDESIGN_FRAMEWORK` (`angular`, `react`,
  `next` or `vue`) in `.env`, and `REDESIGN_STATE` to change the state
  management. When `status` asks, run
  `npx nx g @graph-rag-kit/nx:redesign-web`, check it with
  `npx nx run-many -t build lint test -p redesign-web` and
  `npx nx run redesign-web-e2e:e2e` (once:
  `npx playwright install chromium`), and commit it in a pull request of
  its own. `REDESIGN_FRAMEWORK` and `REDESIGN_STATE` are read when the app
  is first made. `REDESIGN_SHOW_DISCLAIMER_BANNER=false` removes the banner
  at the next build. The app's data comes from a mock API until
  `REDESIGN_API_URL` names the backend; `npx --no kit-tools api-client`
  writes the API client when `status` asks, and again after a kit upgrade
  or a change to the screens brief or the type shapes. The generator, run again, puts the kit's wiring back;
  so does the migration of a kit upgrade. Then the screens are converted
  one per pull request (`prompts/phase7-convert.md`); try each screen with
  `npx nx run redesign-web:serve` (in Next.js `redesign-web:dev`) before
  merging. The capabilities-checks
  workflow runs the app's Playwright tests, so it installs a browser.
  To review the chat panel's designs (Phase 5.5) in the app's theme, build
  or serve it with `REDESIGN_PREVIEW_CHAT=true` and open `/preview/chat`;
  `npx --no kit-tools chat-preview` writes those pages from the normalized
  designs, and `status` asks for a rerun when they change, or after a kit
  upgrade. An app made before the preview also needs
  `import { previewRoutes } from '../redesign-env';` in its route table and
  `...previewRoutes` as the last route. Leave the setting off where the
  app is deployed.
- Optionally, export requests per endpoint from your logs or API gateway into
  `inputs/traffic.json` (`schemas/traffic.schema.json`) before Phase 5, so
  endpoints in use are never offered for retirement.
- Before Phase 5.5: put the company theme in `inputs/design/tokens.json`
  (W3C Design Tokens JSON; a token's dark value goes in
  `$extensions.mode.dark`), or accept a provisional theme taken from the
  design tool. Set `STITCH_API_KEY` for the agent, or export each screen
  from Claude Design yourself, as
  `redesign/inputs/claude-design/<screen key>/index.html` (the `key` of each
  screen in `redesign/chat/brief.json`, and for Phase 7 in
  `redesign/screens/brief.json`, where the key is the job's).
- Before Phase 6: set `chat.repo` (the frontend's repo id) and
  `chat.targetBranch` (the frontend branch the draft pull request targets)
  in `capabilities.config.yaml`, and give the agent `gh` signed in with a
  token that may push one branch to the frontend repo. `chat-pr` pushes
  with `gh`'s sign-in, never with `APP_REPOS_TOKEN`, which stays read-only. To
  use the panel, the triage service needs `CHAT_ALLOWED_ORIGINS` (the app's
  origin) and must accept the app's sign-in.
