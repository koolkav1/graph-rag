# Invented example: invoicing

A tiny invented product (an invoicing backend and frontend, a Jira export and
three releases, the third walked after Phase 8) that the kit's tests run the
pipeline against. None of it is real code, and none of it comes from any
real product.

| Path                       | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `repos/<repo>/<snapshot>/` | The source tree of each repo at the end of each snapshot                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `history.json`             | The commits that build each repo's git history, oldest first. A commit with `edits` changes those lines; the last commit of a snapshot copies its tree                                                                                                                                                                                                                                                                                                                                                                                               |
| `example.env`              | The settings, as a user would put them in `.env`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `jira/export.csv`          | A Jira CSV export                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `jira/1.2.csv`             | The ticket of release 1.2 (INV-17), which the graph end-to-end test imports when a person adds 1.2 after Phase 8                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `jira/later.csv`           | Two tickets filed after the Phase 4 evaluation, which the Phase 5 test imports before the gap analysis                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `traffic.json`             | Requests per endpoint for one month, as a person would export them from the logs into `inputs/traffic.json`                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `design/tokens.json`       | An invented company theme in W3C Design Tokens JSON, with dark values, as a person would put it in `inputs/design/tokens.json`                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `recorded/<snapshot>/`     | Recorded outputs of the steps a model or a stack extractor would produce: inventories, the taxonomy, evidence, scenarios and verifier verdicts; for 1.1 and 1.2 also the ticket matches, deltas and delta verdicts; in `contract-facts/` the database and runtime sections; in `triage/` the triage labels and judgements; in `roadmap/` the gap analyst's proposals; in `redesign/` the design brief, Stitch's screens, the chat panel builder's files, the job analyst's jobs, and the Phase 7 ranking, approval, brief, screens and converted app |

`packages/tools/src/e2e.spec.ts` builds git repositories from `repos/` and
`history.json`, then runs every deterministic step against them;
`packages/graph/src/e2e.spec.ts` continues through the graph load, the MCP
tools, the HTTP server and the triage evaluation. The recorded
outputs stand in for model calls, so the gates are tested without any model.

`recorded/triage/` holds a person's hand labels and the triage judge's
recorded judgements for the Phase 4 evaluation. Four bug reports in the Jira
export (INV-11 to INV-14) exist for it: one for each outcome Jira cannot
express on its own. A judgement names scenario versions by key, which hashes
the scenario's content and embedding text; if the graph model or a scenario
changes, regenerate the judgements from the new contexts.

Every evidence snippet in `recorded/` is copied from `repos/`. If you change a
source file, regenerate the matching snippets, or `check-evidence` will fail,
which is the point.

Between 1.0 and 1.1 the example has one change of each kind Phase 2 must
explain: a new endpoint from a ticket whose key is only in the pull request's
branch (INV-7, which also says "after month end" while the code checks no
date), a reworded error message with no ticket, commits that touch no
endpoint, and a ticket closed as done with no code (INV-10).

For Phase 5, `jira/later.csv` adds a parked request for a spreadsheet of
invoices (INV-15, a second client asking what INV-9 asked) and a parked
request to lock only after month end (INV-16, the same expectation INV-12
reported). With `traffic.json`, the gap analysis finds a repeated ask, a
declined and a parked ticket, credit notes that are issued but never read
back, invoice locking asked for by one client, and a lock endpoint no screen
calls and no request reached. The health check and the invoice lookup, which
the logs show in use, stay off the retire list. The example has no duplicate
scenarios; `packages/graph/src/gaps.spec.ts` covers them.

For Phases 5.5 and 6, `recorded/redesign/chat/` holds a design brief with
twelve panel states, the HTML Stitch would return for each (Tailwind v3
classes, the CDN script and an inline config, all invented), and the files a
chat panel builder would write into the Angular frontend. The frontend trees
gained a `package.json`, `angular.json`, a root component, an app config and
an environment file, identical in both snapshots, so convention detection
and the panel have an app to work on; the 1.0 to 1.1 diff is unchanged.
`recorded/redesign/jobs/jobs.json` groups the three capabilities into six
user jobs (a capability may serve several). The end-to-end test stands in for Stitch with these screens, for
`gh` with a script, and pushes the panel's branch to a local bare remote.

For Phase 7, `recorded/redesign/screens/` holds the screen ranker's ranking
of the six jobs (it puts closing the month above correcting a closed month,
which beats it on every measure, and says why), a person's approval that
keeps four proposed jobs and swaps the sixth in, the design brief for the
five approved screens, and the HTML Stitch would return for each (invented,
in the same v3 form as the chat's). `decision.json` names the evidence hash
of the example's jobs; if the jobs or their capabilities change, the
end-to-end test says so and the hash must be copied again. The test shows
that nothing is designed before the approval, that only the person's own
pull request can approve, and that the approval lapses when the jobs
change.

For the sample app, `repos/backend/<snapshot>/src/invoices/invoice.ts`
declares the invoice an endpoint returns (the same in both snapshots, so
the diff is unchanged), and `recorded/1.1/types/invoicing-backend.json`
holds the shapes an extractor extended for types would add. The stand-in
extractor adds them once `tools/extract-invoicing-backend/writes-types`
exists in the capabilities repo (or with `--types`). The end-to-end test
installs the app, shows that the old extractor's run is refused, adds the
shapes with `extract-types`, and shows that ci re-reads each declaration
and that no other fact of the frozen 1.1 inventory may change. Then
`api-client` writes the app's API client for the brief's three endpoints
(EP-0001, EP-0002 and EP-0004), and ci fails a hand edit to it.

For Phase 8, `recorded/1.0/types/invoicing-backend.json` holds the 1.0
shapes (the same declarations as 1.1, without the lock endpoint, which 1.1
adds). The graph end-to-end test adds them with `extract-types`, writes the
API contract of 1.0 and 1.1 (`kit-tools contracts`), checks both, renders
oasdiff's "endpoint added" for the lock endpoint into the 1.1 changelog,
and loads the contracts into the graph. The example has no gRPC service;
`packages/tools/src/contracts.spec.ts` covers the `.proto` copies.
`recorded/<snapshot>/contract-facts/invoicing-backend.json` holds the
database and runtime sections an extractor extended for them would add
(once `tools/extract-invoicing-backend/writes-data` exists, or with
`--data`); in 1.0 and 1.1 the backend keeps invoices in memory, so it
defines no database and its auth and tenancy are unresolved.

Release 1.2 comes after Phase 8: a person adds it to the config and
`jira/1.2.csv` to the inputs, and the graph end-to-end test walks it
(`exampleWalk12` in `packages/tools/src/testing.ts`), then writes its
contracts. In 1.2 storage moves to SQL Server: `database/` is an SSDT
project with three tables, an index, a view, two procedures and a
trigger, and `src/invoices/invoice.repository.ts` runs them, with
`src/config.ts`, `src/database.ts` and `src/auth.ts` for the runtime
contract. INV-17 caps the credit notes on an invoice at its total: the
procedure sums the notes already issued, and the trigger repeats the
check. Phase 2 sees three changed endpoints (their `db_objects`); the
lookup and the lock keep their scenarios, and the credit note gains one.
The frontend's 1.2 is its 1.1 commit. Phases 3 to 7 still end at 1.1.

`recorded/redesign/app/` is the converted app: the five approved screens as
the `screen-builder` role writes them, in each of the four frameworks.
`app/<framework>/<screen>/` holds one screen's pull request, as files under
`apps/redesign-web/`: the screen's folder, the `ui/` components it is the
first to use, and the route table as it reads after that screen (in
Next.js, the navigation in `src/app/screens.ts`). `app/e2e/` holds each
screen's Playwright acceptance tests, one per scenario of its job, and the
`acceptance-verifier` role's reading of them; both serve all four
frameworks, since every framework shows the same page.

The plugin's end-to-end test (`packages/nx-e2e`) replays them in the app
its install test generated, for each framework: one screen per pull
request in the brief's order, each passing `check-conversion` and
`check-pr`, then lint, the unit tests, the build, ci's checks of the app,
every acceptance test in both themes and `check-acceptance` once; and a
test changed after its reading fails. It is the recording's drift alarm:
a change to the kit (the client, the lint rules, the app's shell) or to
the example (its scenarios, jobs, brief or types) that breaks a converted
screen fails it. On CI it blocks for Angular; React, Vue and Next.js run
in a job that is not required yet (D30), so read its result.

To refresh the recording:

1. Run `KEEP_E2E=1 KIT_E2E_FRAMEWORKS=<framework> npx nx run nx-e2e:e2e`.
   The workspace stays in `$TMPDIR/graph-rag-kit-e2e-*/app-<framework>`,
   as the replay left it.
2. Fix the screen there until `npx nx run-many -t lint test build -p
redesign-web` and `npx nx run redesign-web-e2e:e2e` pass.
3. Copy each changed file into the folder of the screen whose pull request
   first wrote it. A change to the route table goes into that screen's
   route file and every later screen's.
4. A changed test needs a new reading: have the `acceptance-verifier` role
   read it, copy the spec and its `.verify.json` into `app/e2e/`, and
   replay all four frameworks (the reading binds to the spec's hash).
