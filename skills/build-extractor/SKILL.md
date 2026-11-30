---
name: build-extractor
description: Builds a deterministic extractor program for one source repo that writes its inventory (entry points, routes, HTTP calls, database objects) in the kit's inventory schema using a compiler or parser, with tests. Use when prompt 0.2 asks for an extractor for a repo.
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
  then the profile for each of the repo's languages and frameworks. If no
  profile fits, say so in the pull request and stop.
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
   - backend: `endpoints` (including non-HTTP entry points) and `symbols`
   - frontend: `routes` and `http_calls`
   - database or SQL in the repo: `db_objects`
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

## Rules

- Never modify the source repo. Package restore there is allowed only when the
  profile says it is unavoidable for symbol resolution; afterwards
  `git status --porcelain` must be empty.
- No sample data outside `tests/fixtures/`.
- Output must be deterministic: same input, same bytes. Sort lists.

## Done when

The extractor's tests pass, its trial output validates against the schema,
and `extractor` is set in the config. The pull request description lists
detected versions, counts by entry class, unresolved counts and anything the
extractor cannot handle yet.
