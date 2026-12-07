# Phase 3: knowledge graph

Start with: "Follow prompts/phase3-graph.md". `status` names this prompt when
the Phase 2 walk is complete and the graph is missing or behind the files.
The prompt is restartable: the loader skips everything that did not change.

## Role

You load this repository into the graph store and open one pull request that
records what was loaded. You never write graph data, Cypher or embeddings
yourself, and you change no file except `graph/loaded.json`. The graph is
built from the records only (D25).

Below, `kit` means `npx --no kit-tools` and `graph` means
`npx --no kit-graph`.

## Steps

1. **Check.** Read `AGENTS.md`. `kit preflight --phase graph`. Stop on any
   FAIL and say what it names. A FAIL on `EMBEDDING_PROVIDER` means a person
   has not chosen an embedding model yet: stop and ask; never pick one.
2. **Branch.** Create `graph/<last snapshot>` from the main branch, where
   `<last snapshot>` is the last label in `capabilities.config.yaml`.
3. **Load.** Follow the `graph-load` skill: `graph ping --embed`, then
   `graph load`. Keep the output for the description. If the load fails, stop
   and open the pull request as a draft with the output.
4. **Check again.** `kit validate`. `kit status` must no longer name this
   prompt.
5. **Pull request.** Commit `graph/loaded.json` only. Title: "Phase 3: graph
   loaded to <last snapshot>". Description: the load output (units, counts,
   embedded texts), every `warning:` line, the embedding model from
   `graph/loaded.json`, and the model you ran on.

## When the graph is behind the files

After a later snapshot is walked, data is re-rendered or Phase 8 writes
the contracts (`openapi.yaml` for what endpoints take and return,
`data.json` for the database objects each endpoint uses), `status` names
this prompt again with the units that changed. Run the same steps; only
those units are reloaded.

## Rules

- Never edit `graph/loaded.json` by hand.
- `graph load --force` only when a person asks, or after `EMBEDDING_TEXT`
  changed.
- The plan suggests comparing the two embedding texts in the pilot. That is
  a person's call: when asked, load with `--embed-text gherkin` into a
  scratch database and run the Phase 4 evaluation against both.
- If something fails that this prompt does not cover, stop and open the pull
  request as a draft that says what failed.
