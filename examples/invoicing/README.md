# Invented example: invoicing

A tiny invented product (an invoicing backend and frontend, a Jira export and
two snapshots) that the kit's tests run the pipeline against. None of it is
real code, and none of it comes from any real product.

| Path                       | What it is                                                                                                                                                                                                 |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `repos/<repo>/<snapshot>/` | The source tree of each repo at the end of each snapshot                                                                                                                                                   |
| `history.json`             | The commits that build each repo's git history, oldest first. A commit with `edits` changes those lines; the last commit of a snapshot copies its tree                                                     |
| `example.env`              | The settings, as a user would put them in `.env`                                                                                                                                                           |
| `jira/export.csv`          | A Jira CSV export                                                                                                                                                                                          |
| `recorded/<snapshot>/`     | Recorded outputs of the steps a model or a stack extractor would produce: inventories, the taxonomy, evidence, scenarios and verifier verdicts; for 1.1 also the ticket matches, deltas and delta verdicts |

`packages/tools/src/e2e.spec.ts` builds git repositories from `repos/` and
`history.json`, then runs every deterministic step against them. The recorded
outputs stand in for model calls, so the gates are tested without any model.

Every evidence snippet in `recorded/` is copied from `repos/`. If you change a
source file, regenerate the matching snippets, or `check-evidence` will fail,
which is the point.

Between 1.0 and 1.1 the example has one change of each kind Phase 2 must
explain: a new endpoint from a ticket whose key is only in the pull request's
branch (INV-7, which also says "after month end" while the code checks no
date), a reworded error message with no ticket, commits that touch no
endpoint, and a ticket closed as done with no code (INV-10).
