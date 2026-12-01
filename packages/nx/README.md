# @graph-rag-kit/nx

The graph-rag kit as an Nx plugin. It sets up a private _capabilities repo_:
an evidence-backed catalogue of what your product does, built from your
source repos and Jira by agents and checked by scripts, which then feeds a
Graph RAG, a triage assistant, a gap analysis and redesign samples.

The package carries the kit's prompts, skills, schemas and templates, and two
commands: `kit-tools` (the checks, ids, ledger, rendering, history and Jira)
and `kit-graph` (graph loading, the MCP server, triage, gap signals and the
Stitch runner).

## Set up a capabilities repo

Create an empty private repository (no README, licence or `.gitignore`), then:

```sh
npx create-nx-workspace@24 capabilities --preset=apps --nxCloud=skip --defaultBase=main
cd capabilities
npx nx add @graph-rag-kit/nx
git add -A && git commit -m "Add graph-rag kit"
git remote add origin <empty repo url>
git push -u origin main
```

A person runs this, not an agent: `create-nx-workspace` builds something else
when it detects an agent. Then ask an agent to "Follow
prompts/0.1-bootstrap.md". npm and pnpm are tested; yarn and bun are not.

`nx add` runs the `init` generator with its defaults: Nx does not pass
options through `nx add`. To choose, run it again before committing, as
`npx nx g @graph-rag-kit/nx:init` with these options:

| Option             | Default                       | What it does                                                               |
| ------------------ | ----------------------------- | -------------------------------------------------------------------------- |
| `--harnesses`      | `agents,claude,cursor,github` | Agent harnesses that get the skills and role wrappers                      |
| `--frameworks`     | none                          | Framework skill sets: `angular`, `react`, `next`, `vue`, `svelte`, `astro` |
| `--design`         | `false`                       | The Phases 5.5 to 7 design skills                                          |
| `--packageManager` | the workspace's               | What the CI workflows install with                                         |
| `--force`          | `false`                       | Replace skills or role files of the same name the kit did not write        |

Running it again keeps the earlier choices unless you pass new ones. The
role wrappers take their models from `MODEL_*` in the environment or in
`.env`, so run it again once `.env` is filled in. It
writes the kit-owned files (`AGENTS.md`, `CLAUDE.md`, `prompts/`, `schemas/`,
the skills, `.github/workflows/capabilities-*.yml`), a `capabilities:ci`
target and `kit-install.json`, and adds the rest only when missing.

## Upgrade

In a pull request of its own:

```sh
npx nx migrate @graph-rag-kit/nx@latest
npx nx migrate --run-migrations
```

Every release replaces the kit-owned files with its own. `kit-tools ci` (and
`nx run capabilities:ci`) fails when one of them differs from the installed
version.

MIT licensed. Source, decisions and the full flow: the graph-rag kit
repository.
