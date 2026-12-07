# Phase 8: the contracts of every snapshot

Start with: "Follow prompts/phase8-contracts.md". `status` names this prompt
once Phase 7 is complete, and again whenever a snapshot's contract no
longer passes `check-contracts`. It writes, for the baseline and every
walked snapshot, `snapshots/<label>/contracts/`: `openapi.yaml` (OpenAPI
3.1) for the HTTP endpoints and other entry points, a copy of the `.proto`
files of every gRPC service, `data.json` (the database objects the repos
define and what uses them), `runtime.json` (how each backend connects,
signs callers in and keeps tenants apart, without secrets), and from the
second snapshot on `changes.json`, what changed since the snapshot before
(D40 to D43).

## Role

A tool writes the contract from the inventories, the taxonomy and the
source; you run it. You never write or edit a contract file, and you never
fill a field the inventory lacks: when the inventory has no shapes, or no
database or runtime section, you extend the extractor, as in Phase 7, and
add them with `kit-tools extract-types` or `kit-tools extract-data`. A
part the compiler could not resolve, or a fact the source does not say,
stays unresolved: the contract says so (`x-unresolved` in `openapi.yaml`,
`unresolved` in `data.json` and `runtime.json`).

Below, `kit` means `npx --no kit-tools`.

## Steps

1. **Sources.** Read `AGENTS.md`. Run `kit clone-sources`.
2. **Check.** Run `kit preflight --phase contracts`. It lists the
   snapshots that get a contract, a clone per repo, each repo whose
   inventory lacks shapes in a snapshot (`shapes <repo>@<label>`) or its
   database and runtime sections (`data <repo>@<label>`), and the pinned
   `oasdiff` and `buf`. Stop on any FAIL: a person installs
   `oasdiff`.
3. **Branch.** Create `contracts` from the main branch.
4. **Shapes.** For each `shapes <repo>@<label>` warning, in snapshot order:
   `kit pin-sources --snapshot <label>`, then
   `kit extract-types --snapshot <label> --repo <repo>`. If the extractor
   writes no shapes yet, or fails on that snapshot's code, load the
   `build-extractor` skill and follow its section "Types and parameters"
   in `tools/extract-<repo>/`, as `prompts/phase7-types.md` says, then run
   `extract-types` again. Never change an inventory any other way.
5. **Database and runtime.** For each `data <repo>@<label>` warning, in
   snapshot order: `kit pin-sources --snapshot <label>`, then
   `kit extract-data --snapshot <label> --repo <repo>`. If the extractor
   writes no `database` or `runtime` section, load the `build-extractor`
   skill and follow its section "Database and runtime" in
   `tools/extract-<repo>/`, then run `extract-data` again. Record what the
   source does not say as unresolved with the reason; never a value from
   a deployment, a person or a guess, and never a setting's value.
6. **Contracts.** For each snapshot preflight listed, in that order (each
   is compared with the one before it):
   `kit contracts --snapshot <label>`. It prints how many operations,
   other entry points, schemas, `.proto` files, database objects and
   runtime entries it wrote, every unresolved part, and from the second
   snapshot on how many OpenAPI, data and runtime changes there are since
   the one before, how many of them are breaking, and how many breaking
   `.proto` changes. If it refuses (two endpoints on one method and path,
   even in two repos, a gRPC service without its `.proto`, an rpc that is
   neither an endpoint nor in `detected.grpc_unimplemented`, a contract
   OpenAPI 3.1 refuses, a database object missing from `db_objects`, a
   citation whose hash is not the source's, anything that looks like a
   secret), stop
   and open a draft pull request that quotes the message: the extractor or
   the inventory may be wrong, or the product may need what the contract
   cannot say yet.
7. **Changelog.** For each snapshot after the baseline:
   `kit render --snapshot <label>`, which adds the contract changes to its
   `changelog.md` and to `CHANGELOG.md`.
8. **Validate.** `kit validate`, then for each snapshot
   `kit check-contracts --snapshot <label>` and
   `kit check-evidence --snapshot <label>`, then `kit status`: it should
   name the graph load (Phase 3), since the graph reads the contracts.
   Then `kit ci`.
9. **Pull request.** One pull request, titled "Phase 8: contracts",
   with every snapshot's `contracts/`, the changed inventories, the
   extractor changes and their tests, and the rendered changelogs.
   Description: per snapshot, the operations, entry points, `.proto`
   files, database objects and runtime entries; the unresolved parts with
   their reasons; the breaking changes from each `changes.json`; the model
   you ran on.

## Rules

- Never edit a file under `snapshots/*/contracts/` or
  `snapshots/*/inventory/` by hand. ci compares every contract file with
  what `contracts` writes now, re-reads every citation from the source,
  and runs `oasdiff`, `buf` and the kit's diff again.
- A contract holds setting names, never their values: no connection
  string, password, key or token, and no citation of a line that holds
  one.
- Never add or upgrade packages, and never install `oasdiff` or `buf`
  yourself: if preflight fails on them, stop; a person installs them.
- The inventory records no status codes, media types or validation rules,
  so the contract states none: every response is `default`, every body
  JSON. Do not add them.
- If something fails that this prompt does not cover, stop and open the
  pull request as a draft that says what failed.
