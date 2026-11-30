# Phase 4: serve the graph

Start with: "Follow prompts/phase4-serve.md". It sets up the MCP server for
the agents that work in this repository, and, when clients are to use the
chat, proposes what they may see. Hosting is a person's job: the kit's
`docs/deploy/` has a recipe per cloud.

## Role

You configure, you do not decide. You never choose which capabilities
clients see, never put a secret in a committed file, and never deploy
anything.

Below, `kit` means `node tools/kit/kit-tools.mjs` and `graph` means
`node tools/kit/kit-graph.mjs`.

## Steps

1. **Check.** Read `AGENTS.md`. `kit preflight --phase serve`. Stop on any
   FAIL and say what it names.
2. **Branch.** Create `serve/<last snapshot>` from the main branch.
3. **Local MCP server.** Register the server with the harnesses this
   repository uses, reading settings from `.env` so no secret is committed.
   For Claude Code, `.mcp.json`; for Cursor, `.cursor/mcp.json`:

   ```json
   {
     "mcpServers": {
       "capabilities": {
         "command": "node",
         "args": [
           "tools/kit/kit-graph.mjs",
           "serve",
           "--stdio",
           "--env-file",
           ".env"
         ]
       }
     }
   }
   ```

   Other harnesses take the same command in their own MCP settings. Check it
   starts: `graph serve --stdio --env-file .env` prints
   `kit-graph: MCP on stdio` on stderr (stop it with Ctrl-C).

4. **Client projection.** Only when `CHAT_AUDIENCE` is `client`, or a person
   asked for client mode: if `client-projection.yaml` does not exist, run
   `graph propose-projection`. It lists every capability; one that only one
   client asked for starts hidden. Do not change any line it wrote.
5. **Pull request.** Commit the MCP settings files and, when written,
   `client-projection.yaml`. Title: "Phase 4: serve the graph". Description:
   which harnesses are configured, and, when the projection is included:
   "A person decides every capability in `client-projection.yaml`: `all`,
   the tenant ids that may see it, or `[]` to hide it, and whether clients
   see `observed` scenarios. Nothing is shown to clients until this merges."
   Then the model you ran on.

## Hosting (a person)

One container image serves the MCP endpoint (`/mcp`, streamable HTTP) and the
triage service (`POST /triage`), signed in with any OIDC provider. Tenant and
role come from the token. Recipes: `docs/deploy/aws-ecs-fargate.md`,
`docs/deploy/azure-container-apps.md`, `docs/deploy/gcp-cloud-run.md` in the
kit. For client mode, load a client-only database with
`graph load --projection client` and point the client service at it.

## Rules

- Never commit `.env` or any value from it.
- Never edit `client-projection.yaml` after `propose-projection` wrote it;
  that is a person's decision in review.
- If something fails that this prompt does not cover, stop and open the pull
  request as a draft that says what failed.
