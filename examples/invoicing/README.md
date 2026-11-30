# Invented example: invoicing

A tiny invented product (an invoicing backend and frontend, a Jira export and
two snapshots) that the kit's tests run the pipeline against. None of it is
real code, and none of it comes from any real product.

| Path                       | What it is                                                                                                                                                                                                                                                                                           |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `repos/<repo>/<snapshot>/` | The source tree of each repo at the end of each snapshot                                                                                                                                                                                                                                             |
| `history.json`             | The commits that build each repo's git history, oldest first. A commit with `edits` changes those lines; the last commit of a snapshot copies its tree                                                                                                                                               |
| `example.env`              | The settings, as a user would put them in `.env`                                                                                                                                                                                                                                                     |
| `jira/export.csv`          | A Jira CSV export                                                                                                                                                                                                                                                                                    |
| `jira/later.csv`           | Two tickets filed after the Phase 4 evaluation, which the Phase 5 test imports before the gap analysis                                                                                                                                                                                               |
| `traffic.json`             | Requests per endpoint for one month, as a person would export them from the logs into `inputs/traffic.json`                                                                                                                                                                                          |
| `recorded/<snapshot>/`     | Recorded outputs of the steps a model or a stack extractor would produce: inventories, the taxonomy, evidence, scenarios and verifier verdicts; for 1.1 also the ticket matches, deltas and delta verdicts; in `triage/` the triage labels and judgements; in `roadmap/` the gap analyst's proposals |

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
