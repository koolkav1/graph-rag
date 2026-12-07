---
name: graph-load
description: Loads the capabilities repo (including each snapshot's contracts from Phase 8: openapi.yaml for what endpoints take and return, data.json for the database objects each endpoint uses) into the graph store (Neo4j) with kit-graph, embeds new text, and reads the result; explains the settings, a local Neo4j, incremental reloads and what each failure means. Use in the Phase 3 prompt, and whenever status says the graph is behind the files.
---

# Load the graph

The graph is built only from the records in this repository (taxonomy,
ledgers, scenarios, evidence, ids, Jira, history and each snapshot's
`changelog.json`), by `kit-graph load`. You run it and read what it says.
You never write nodes, edges or Cypher yourself, and nothing you read in
prose becomes part of the graph.

Below, `graph` means `npx --no kit-graph`.

## Settings

| Setting                                     | Meaning                                                                                                                       |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `GRAPH_STORE`                               | `neo4j`, the only adapter today                                                                                               |
| `NEO4J_URI`, `NEO4J_USER`, `NEO4J_PASSWORD` | The database; `NEO4J_DATABASE` picks one other than the default                                                               |
| `EMBEDDING_PROVIDER`                        | `bedrock`, `azure-foundry`, `vertex`, `openai-compatible` or `local`. **No default**: if it is missing, stop and ask a person |
| `EMBEDDING_MODEL`                           | The embedding model id at that provider                                                                                       |
| `EMBEDDING_ENDPOINT`, `EMBEDDING_API_KEY`   | Where needed by the provider (see the kit's `.env.example`)                                                                   |
| `EMBEDDING_TEXT`                            | `summary` (default) or `gherkin`: what a scenario is embedded as                                                              |

`npx --no kit-graph ping --embed` checks all of them in one go.

## A local Neo4j

When a person has no database for you, a local one is enough for Phases 3
and 4 (tens of thousands of nodes fit easily):

    docker run -d --name capabilities-neo4j -p 7687:7687 -p 7474:7474 \
      -e NEO4J_AUTH=neo4j/<a password> -v capabilities-neo4j:/data neo4j:5.26-community

Then `NEO4J_URI=bolt://localhost:7687`, `NEO4J_USER=neo4j` and the password.
Neo4j 5.13 or newer is needed for the vector indexes.

## Steps

1. `graph ping --embed`. Every line must be `ok`, except `triage model`, which
   may warn.
2. `graph load`. It loads the global records, then each snapshot in order.
   A unit whose files did not change since the last load is skipped; a
   changed one is replaced whole; only new or changed text is embedded.
3. Read the output: one line per unit, then the totals. Copy any `warning:`
   line into the pull request description.
4. `npx --no kit-tools status` no longer names Phase 3.

## Failures

| Output                                         | What to do                                                                                   |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `EMBEDDING_PROVIDER is not set`                | Stop. A person chooses the provider and model; there is no default                           |
| `NEO4J_URI, ... not set` or a connection error | Start a database (above) or ask for the hosted one's settings                                |
| `HTTP 401` or `403` from the provider          | The key or identity has no access to the model                                               |
| `returned N dimensions, expected M`            | The model changed during the load; run `graph load --force`                                  |
| `warning: ... no scenario id`                  | `kit-tools register-ids` was not run for that snapshot; the scenario is left out until it is |
| `warning: ... no changelog.json`               | `kit-tools render` was not run for that snapshot                                             |
| `snapshot X is not loadable yet`               | That snapshot has no taxonomy or ledger; finish its Phase 1 or 2 work first                  |

## Rules

- Never edit `graph/loaded.json`; `graph load` writes it.
- `graph load --force` reloads every unit; use it only when told to, or after
  changing `EMBEDDING_TEXT`.
- `graph load --projection client` loads only what clients may see, into a
  database of its own. Run it only against the client database a person
  names, never against the internal one.

## Done when

`graph load` exits 0, `graph/loaded.json` lists every snapshot, and
`npx --no kit-tools status` names Phase 4.
