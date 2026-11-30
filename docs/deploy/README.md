# Hosting the MCP server and triage service

One container image serves both (D26). Build it from the kit's root:

```sh
docker build -f packages/graph/Dockerfile -t graph-rag-kit/graph:<kit tag> .
```

It runs `kit-graph serve --http` on port 8080 (`PORT` overrides):

| Path           | What                                                                                |
| -------------- | ----------------------------------------------------------------------------------- |
| `POST /mcp`    | The MCP tools over streamable HTTP, stateless                                       |
| `POST /triage` | `{"report": "...", "snapshot": "1.1"}` returns the outcome, its reason and evidence |
| `GET /healthz` | Liveness, no sign-in; point the load balancer's health check here                   |

Every request except `/healthz` needs an OIDC bearer token. The server finds
the provider's keys through `<OIDC_ISSUER_URL>/.well-known/openid-configuration`,
so any provider works: Entra ID, Cognito, Google Identity Platform, Okta,
Auth0. The tenant and roles come from the token's claims and nothing else; no
tool takes them as input.

The graph is loaded separately, from wherever the capabilities repo is
checked out (a laptop, CI): `kit-graph load` with the same `NEO4J_*` and
`EMBEDDING_*` settings as the service. The service only reads.

Recipes: [AWS ECS Fargate](aws-ecs-fargate.md),
[Azure Container Apps](azure-container-apps.md),
[Google Cloud Run](gcp-cloud-run.md). They are starting points, written for a
person to adapt; the kit's CI builds the image but deploys nothing.

## Settings

Secrets (marked) belong in the cloud's secret store, never in the image.

| Setting                                   | Value                                                                                                |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `NEO4J_URI`                               | e.g. `neo4j+s://<id>.databases.neo4j.io` (AuraDB in the same region) or a self-hosted Neo4j 5.13+    |
| `NEO4J_USER`, `NEO4J_PASSWORD` (secret)   | A database user; the service only reads                                                              |
| `NEO4J_DATABASE`                          | Optional; the default database otherwise                                                             |
| `EMBEDDING_PROVIDER`, `EMBEDDING_MODEL`   | The same as the load used: queries must be embedded by the model that embedded the graph             |
| `EMBEDDING_ENDPOINT`, `EMBEDDING_API_KEY` | Where the provider needs them; with the cloud's identity, no key                                     |
| `LLM_PROVIDER`, `LLM_MODEL`, `LLM_*`      | The triage judge. Without them `/triage` answers 503 and agents judge through MCP instead            |
| `OIDC_ISSUER_URL`, `OIDC_AUDIENCE`        | The provider and this API's audience                                                                 |
| `OIDC_ROLE_CLAIM`, `OIDC_ALLOWED_ROLES`   | The claim holding roles, and the roles let in. Required for the internal audience (staff roles only) |
| `OIDC_TENANT_CLAIM`                       | The claim naming the caller's tenant. Required for the client audience                               |
| `CHAT_AUDIENCE`                           | `internal` (staff, the whole graph) or `client` (the projection, one tenant at a time)               |
| `CLIENT_PROJECTION_PATH`                  | Client audience: where `client-projection.yaml` is mounted                                           |
| `REPORT_WEBHOOK_URL`                      | Client audience: where client reports go for internal triage; a JSON line on stderr when unset       |
| `TRIAGE_MIN_SCORE`                        | Optional; below this vector score retrieval counts as weak (default 0.6)                             |

## Client mode (D29)

Run a second service with `CHAT_AUDIENCE=client`. Two layers keep clients to
what a person approved in `client-projection.yaml`:

1. Its database holds only the projection. Load it from the capabilities repo
   with the client database's `NEO4J_*` settings:
   `kit-graph load --projection client` (it writes `graph/loaded.client.json`).
2. The server filters every read through the same projection, for the
   caller's tenant only, whatever the database holds.

Mount `client-projection.yaml` (from the merged capabilities repo) as a file
and set `CLIENT_PROJECTION_PATH`, or build a small image on top:

```dockerfile
FROM graph-rag-kit/graph:<kit tag>
COPY client-projection.yaml /app/client-projection.yaml
ENV CHAT_AUDIENCE=client CLIENT_PROJECTION_PATH=/app/client-projection.yaml
```

Client reports never write to the graph: `submit_report` and `/triage` pass
them to `REPORT_WEBHOOK_URL` (for example a function that opens a Jira
ticket) with the tenant and subject from the token.
