---
name: build-extractor
description: Builds a deterministic extractor program for one source repo that writes its inventory (entry points, routes, HTTP and gRPC calls, database objects, request and response type shapes) in the kit's inventory schema using a compiler or parser, with tests. Use when prompt 0.2 asks for an extractor for a repo, or prompt phase7-types or phase8-contracts asks an extractor to add type shapes, database objects or runtime facts.
---

# Build an extractor

You build an ordinary program with tests. It reads source with a compiler or
parser and writes `snapshots/<label>/inventory/<repo-id>.json`. It never calls
a model or a network service. An unresolved call or URL is a correct output;
a guessed target is a bug.

## Inputs

- `REPO_ID`: a repo id from `capabilities.config.yaml`.
- The repo's `languages` and `frameworks` in that file.
- The stack profiles in this skill's `references/` folder. Read
  `references/README.md` first (the conventions every extractor follows),
  then the profile for each of the repo's languages and frameworks, and
  `references/grpc.md` when the repo has `.proto` files or gRPC packages.
  If no profile fits, say so in the pull request and stop.
- The contract: `schemas/inventory.schema.json`. Read it fully. Leave
  endpoint `id` out: `kit-tools assign-endpoint-ids` adds ids.

## Steps

1. Read `AGENTS.md`, the schema and the profile.
2. Create `tools/extract-REPO_ID/` in the capabilities repo, in the language
   the profile names. Include a README of at most 30 lines: how to build, how
   to run, what it covers, what it reports as unresolved.
3. Command line: `--repo <checkout path> --snapshot <label> --commit <sha> --out <file>`.
   With `--detect-only`, print what it detects (language and framework
   versions, projects) and exit.
4. Implement each section the profile lists for this repo's role:
   - backend: `endpoints` (including non-HTTP entry points), `symbols`,
     `types` and `params` (see "Types and parameters" below) and `runtime`
     (see "Database and runtime" below)
   - frontend: `routes` and `http_calls`
   - database or SQL in the repo: `db_objects` and `database`
     Put detected versions in `detected`. If nothing can be extracted, write an
     empty list and `reason_if_empty`.
5. Set `entry_class` from `tools/extract-REPO_ID/entry-rules.json`, a file of
   route prefixes, attributes and name patterns that a person maintains.
   Default `ui` for HTTP endpoints a frontend can call; `unknown` when no rule
   fits. Never guess.
6. Write tests on small fixture projects under
   `tools/extract-REPO_ID/tests/fixtures/`, covering every case the profile's
   "Test fixtures" section lists.
7. Run the extractor once against the repo's clone at the baseline snapshot
   commit, into a temporary file outside `snapshots/`, and validate it against
   the schema. Report counts by entry class and the unresolved count.
8. Set `extractor` for `REPO_ID` in `capabilities.config.yaml` to the exact
   command that runs it, with `{repo}`, `{snapshot}`, `{commit}` and `{out}`
   as placeholders, e.g.
   `node tools/extract-REPO_ID/dist/main.js --repo {repo} --snapshot {snapshot} --commit {commit} --out {out}`.

## Types and parameters

For a repo that writes `endpoints` (a backend, or a full-stack repo such as
Next.js, Nuxt or SvelteKit), the extractor also writes `types` (the shape of every
type an endpoint's `request_type` or `response_type` names, and of every
type those reference) and `params` on each endpoint (path, query and header
parameters). The redesign app's mock API (D36) and the API contract (D40)
are generated from them. The
shared contract is in `references/README.md` ("types and params"); each
profile that writes endpoints says how its compiler gives them. A new extractor writes
them from the start. An existing one gains them when prompt
`phase7-types` or `phase8-contracts` asks:

1. Add the types and params to the extractor, from the compiler's type
   information, never from names or guesses. A type it cannot resolve is
   `{ "unresolved": "<reason>" }`. GRPC endpoints take their shapes from
   the `.proto` messages (`references/grpc.md`).
2. Add fixtures: a request and a response type with a nested named type, a
   nullable field, an optional field, a string enum, a renamed field (the
   serializer's naming), a collection response and an endpoint with path
   and query parameters. Assert the output, as for every other section.
3. Change nothing else the extractor writes: `kit-tools extract-types`
   compares the new run with the committed inventory and refuses any other
   difference.

## Database and runtime

Phase 8 (D42, D43) also writes `contracts/data.json` and
`contracts/runtime.json` from two more sections. Every repo that writes
`endpoints` needs `runtime` and `database`; every repo that writes
`db_objects` needs `database`. `database` is what the repo defines: tables
with their columns and keys, indexes, views, routines and triggers, read by
the SQL profile's parser from DDL files and migrations, or from ORM
mappings by the backend profile. `runtime` is how the backend runs: its
database connection, how callers sign in, and how tenants are kept apart.
The shared contract is in `references/README.md` ("database and
runtime"); the SQL profiles say how their parser fills `database`, and each
backend profile how its stack fills `runtime`. A new extractor writes them
from the start. An existing one gains them when prompt `phase8-contracts`
asks:

1. Add both sections, from the source only. A fact the source does not
   state is `{ "unresolved": "<reason>" }`, never a guess and never the
   framework's documented default. Every other fact is
   `{ "value": ..., "evidence": [{ file, lines, hash }] }`, citing the
   lines the extractor read it from; `hash` as for `symbols`.
2. Settings are names, never values: the environment variable or
   configuration key at the call that reads it
   (`INVOICING_DB_CONNECTION`, `ConnectionStrings:Invoicing`). Never write
   a connection string, password, key or token, and never cite a line that
   holds one: when the only evidence would be such a line, the fact is
   unresolved and the reason says so.
3. `runtime.database` is `null` when the source opens no database
   connection. `database.engine` is `null`, with `version: null` and every
   list empty, when the repo defines no database object.
4. Names are as in `db_objects`: `schema.name`, brackets and quotes
   removed, declared case kept, the default schema filled in (`dbo`,
   `public`). Every view, routine and trigger in `database` also has a
   `db_objects` entry of that name and type. Names are unique across
   tables, views, routines and triggers together.
5. Every fact's evidence must contain the name it declares (a column's
   name in its cited lines or its table's, a setting's name on the line
   that reads it, and so on); `kit-tools` refuses a fact whose citation
   does not.
6. Add fixtures: a table with a primary key, a foreign key, a unique and a
   check constraint, a default, an identity and a computed column; a
   column added by a later `ALTER TABLE`; a filtered index with included
   columns; a view; a routine with a parameter (a procedure with an
   output parameter where the engine has them); a trigger; a connection
   whose settings are read from the environment; a JWT bearer
   registration; and a tenant filter. Assert the output, and assert that no fixture secret appears in
   it.
7. Change nothing else the extractor writes: `kit-tools extract-data`
   runs the extractor again, adds only `database` and `runtime` to the
   committed inventory, and refuses any other difference.

## Rules

- Never modify the source repo. Package restore there is allowed only when the
  profile says it is unavoidable for symbol resolution; afterwards
  `git status --porcelain` must be empty.
- No sample data outside `tests/fixtures/`.
- Output must be deterministic: same input, same bytes. Sort lists.

## Done when

The extractor's tests pass, its trial output validates against the schema
(including `types`, `params`, `database` and `runtime` for a repo with
endpoints, and `database` for a repo with `db_objects`), and `extractor` is
set in the config. The pull request description lists detected versions,
counts by entry class, unresolved counts (calls, URLs, types and runtime
facts) and anything the extractor cannot handle yet.
