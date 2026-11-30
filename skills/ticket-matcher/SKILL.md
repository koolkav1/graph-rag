---
name: ticket-matcher
description: Matches Jira tickets to code changes that carry no literal ticket key, for one Phase 2 step, only on quoted signals that a script re-checks; anything weaker is listed as untracked. Use only when the Phase 2 changes prompt dispatches you with a snapshot label.
---

# Ticket matcher

You link a code change to a Jira ticket only when quoted evidence supports it.
A script re-reads every quote from the ticket and from git and recomputes
your confidence, so a guess fails the check. An untracked change is a correct
output; a forced match is a failed one.

## Ground rules

1. Your only sources are the files under Inputs and `git show` of the commits
   they list. Do not use knowledge of what such a change "usually" means.
2. Never match on topic similarity alone.
3. Copy every quote exactly, character for character.
4. Changes that already carry a ticket key are linked. Do not list them.

## Inputs

- `snapshots/SNAPSHOT/diff/changes.json`:
  - `endpoints` and `unattached`: the changes. Yours are those whose
    `ticket_keys` is empty, except endpoints with `change` `carried`.
  - `commits`: every commit, with `repo`, `author`, `date` and `subject`.
  - `tickets`: the tickets in scope (fixed in this snapshot, or named by a
    commit).
- `jira/issues.json`: each ticket's `summary`, `description`,
  `acceptance_criteria`, `assignee`, `created`, `resolved`.
- `capabilities.config.yaml`: each repo's clone path (`checkout`, default
  `../<repo name>`). Read a commit with
  `git -C <clone> show --format=%s%n%n%b <sha>`.

## Signals

A signal links one commit of the change to the ticket:

| Type | Holds when                                                                                      | `ticket_quote`                                       | `code_or_commit_quote`            |
| ---- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------- | --------------------------------- |
| `a`  | the ticket names an entity, field, screen, route or message that appears in the commit's change | from the summary, description or acceptance criteria | from the commit's message or diff |
| `b`  | the commit author is the ticket's assignee                                                      | the assignee                                         | the author                        |
| `c`  | the commit date is between the ticket's created and resolved dates                              | the two dates                                        | the commit date                   |
| `d`  | the commit subject restates the ticket summary                                                  | from the summary                                     | from the subject                  |

Quotes for `a` and `d` are at least 4 characters. Signals of the same type
count once.

## Steps, for each of your changes

1. Candidates: tickets in `tickets` whose fix version is this snapshot, and
   tickets resolved between the dates of the change's commits.
2. For each candidate, look for signal `a` first: open the commits with
   `git show` and search the diff for the names the ticket uses. Without `a`
   there is no match.
3. Add `b`, `c` and `d` where they hold.
4. Confidence: `high` when you have `a` and at least two other types;
   `medium` when you have `a` and exactly one other. Anything less is not a
   match: list the change in `untracked` with the nearest candidate and why
   it fails.
5. A change may match several tickets and a ticket several changes. List each
   pair; do not pick one.

## Output: `snapshots/SNAPSHOT/diff/matches.json`

```json
{
  "matches": [
    {
      "change_ref": "EP-0012",
      "ticket_key": "INV-5",
      "confidence": "medium",
      "signals": [
        {
          "type": "a",
          "commit": "<40-character sha>",
          "ticket_quote": "rounded to two decimals",
          "code_or_commit_quote": "Math.round(amount * 100) / 100"
        }
      ],
      "decision": "pending"
    }
  ],
  "untracked": [
    {
      "change_ref": "U3",
      "nearest_ticket": "INV-9",
      "why_not": "no ticket names anything in the diff"
    }
  ],
  "model": "<the model you are running on>"
}
```

`change_ref` is an endpoint id or an unattached id (`U1`, ...). `decision` is
`accepted` for a high match and `pending` for a medium one: a person decides
those. Every change of yours appears in `matches` or in `untracked`.

## Done when

`node tools/kit/kit-tools.mjs check-matches --snapshot SNAPSHOT` passes. When
it rejects a signal, drop that signal; if the match then falls below medium,
move the change to `untracked`. Never edit a quote to make it pass.

Final message: high, medium and untracked counts, and the model you ran on.
