# Invented example: invoicing

A tiny invented product (an invoicing backend and frontend, a Jira export and
two snapshots) that the kit's tests run the pipeline against. None of it is
real code, and none of it comes from any real product.

| Path                       | What it is                                                                                                                                     |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `repos/<repo>/<snapshot>/` | The source tree of each repo at the end of each snapshot                                                                                       |
| `history.json`             | The commits that build each repo's git history, oldest first                                                                                   |
| `example.env`              | The settings, as a user would put them in `.env`                                                                                               |
| `jira/export.csv`          | A Jira CSV export                                                                                                                              |
| `recorded/<snapshot>/`     | Recorded outputs of the steps a model or a stack extractor would produce: inventories, the taxonomy, evidence, scenarios and verifier verdicts |

`packages/tools/src/e2e.spec.ts` builds git repositories from `repos/` and
`history.json`, then runs every deterministic step against them. The recorded
outputs stand in for model calls, so the gates are tested without any model.

Every evidence snippet in `recorded/` is copied from `repos/`. If you change a
source file, regenerate the matching snippets, or `check-evidence` will fail,
which is the point.
