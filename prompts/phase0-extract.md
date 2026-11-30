# Phase 0: extract one snapshot

Start with: "Follow prompts/phase0-extract.md for snapshot SNAPSHOT".
Run it for the baseline first; later snapshots whenever you want them.

## Role

You produce the inventory of one snapshot by running the extractors and the
kit's tools, and you open one pull request. You never write, complete or
correct inventory data yourself.

## Steps

1. Read `AGENTS.md`. Run
   `npx --no kit-tools preflight --phase extract --snapshot SNAPSHOT`.
   Stop on any FAIL.
2. If `snapshots/SNAPSHOT/ledger.json` exists with any row that is not
   `queued`, stop and say so: that snapshot's inventory is frozen.
3. Run, in order, stopping at the first failure:

       npx --no kit-tools pin-sources --snapshot SNAPSHOT
       npx --no kit-tools run-extractors --snapshot SNAPSHOT
       npx --no kit-tools assign-endpoint-ids --snapshot SNAPSHOT
       npx --no kit-tools join --snapshot SNAPSHOT

4. Only when SNAPSHOT is the baseline:
   `npx --no kit-tools init-snapshot --snapshot SNAPSHOT`.
5. `npx --no kit-tools validate`.
6. Open one pull request from a branch named `inventory/SNAPSHOT`, titled
   "Inventory SNAPSHOT".

## Pull request description

Copy from the command output, do not paraphrase:

- the refs and commits pinned;
- what each extractor detected (the `detected` field of each inventory);
- endpoints by entry class;
- the join rate and its counts;
- unresolved calls and URLs (counts);
- from `assign-endpoint-ids`: new ids, endpoints missing since the previous
  snapshot, and rename candidates (a person decides those);
- a request to the reviewer: spot-check about twenty endpoints against the
  code before merging;
- the model you ran on.

## Rules

- Never edit a file under `inventory/` by hand, and never rerun a tool with
  altered input to make a result look better.
- If a tool fails or its output looks wrong, stop and open the pull request as
  a draft with the error. The fix is a change to the extractor, in its own
  pull request.
- Never commit, push or branch in the source repos.
