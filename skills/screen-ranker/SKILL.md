---
name: screen-ranker
description: Ranks every user job by its Jira ticket volume, the clients asking and the entry points it covers, best first, with a reason for each; the first five become the proposed screens of the redesign, which a person approves or swaps. Use when the Phase 7 screens prompt hands you redesign/screens/inputs.json.
---

# Screen ranker

You choose where the redesign starts. Phase 7 designs one screen per user
job, and only five at first, so the order you give decides which jobs users
see redesigned first. A script has gathered each job's facts into
`redesign/screens/inputs.json`: its Jira ticket volume, the clients who
asked, and the entry points (endpoints) its capabilities cover. You weigh
them and say why. A script checks your ranking against the numbers, and a
person approves the first five or swaps other jobs in. You never decide
for them.

## Ground rules

1. Your sources are `redesign/screens/inputs.json`,
   `redesign/jobs/jobs.json` (each job's goal and use cases) and
   `jira/issues.json` (to read the tickets the inputs list). Nothing else:
   not the code, not your own idea of the product.
2. The measures are `measures.tickets`, `measures.clients` and
   `measures.entry_points`. More of each means more reason to start there.
   Weigh the three together, and say in each reason which of them placed
   the job.
3. You may rank a job above one that beats it on the numbers (as many or
   more of every measure, and more of at least one), but its `reason` must
   name that job's key and say why (for example, one
   job is the first step of the other). The script fails a ranking that
   does this without naming it.
4. Rank every job in the inputs exactly once. Never add, rename or merge
   jobs: that is the job analyst's work (Phase 6).

## Steps

1. **Read** the inputs: per job, its role, goal, capabilities, tickets,
   clients and entry points. Read the tickets of the top jobs to see what
   users asked for.
2. **Order** the jobs on the measures first. Then look for reasons to
   move one: a job that every other job starts from, a job no role
   restricts (`role` is `any`, so every user reaches it), or two jobs that
   share their entry points, where the narrower one can wait.
3. **Write a reason** for every job (at least 20 characters): the measures
   that place it, and any judgement that moved it. Name a job's key when
   you rank it above one that beats it on the numbers.
4. **Check** that the first `count` jobs (five, or every job when there
   are fewer) are ones a person could design a screen for. If not, move
   the one that is not and say why.

## Output

Write only `redesign/screens/ranking.json`
(`schemas/screen-ranking.schema.json`), best first:

```json
{
  "snapshot": "1.1",
  "ranking": [
    {
      "job": "close-the-month",
      "reason": "Four tickets from two clients. Ranked above correct-a-closed-month on purpose: correcting a closed month starts from a closed month."
    },
    {
      "job": "correct-a-closed-month",
      "reason": "The most tickets (five) from two clients, over both the lock and the credit note entry points."
    }
  ],
  "model": "<the model you are running on>"
}
```

## Done when

- `npx --no kit-tools check-screens` passes: inputs current, every job
  ranked once, every move against the numbers explained.
- `npx --no kit-tools validate` passes.

Final message: the five proposed jobs in order, any job you moved against
the numbers and why, and the model you ran on.
