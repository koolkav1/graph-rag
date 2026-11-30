---
name: design-brief
description: Writes the Phase 5.5 design brief for the chat panel - one design-tool prompt per panel state (closed, open, loading, what-this-screen-does, error, each triage outcome, report sent), with example questions quoted from real scenarios and tickets that a script re-checks. Use when the Phase 5.5 prompt hands you the capability records and asks for redesign/chat/brief.json.
---

# Design brief

You write what Google Stitch (or a person using Claude Design) is asked to
draw: the chat panel that Phase 6 builds into the existing frontend. The
panel asks the kit's triage service what the current screen does, and sends
problem reports and requests to it; the service answers bug, regression,
feature request, works as designed or unclear, with the scenarios it rests
on. You decide which states the panel needs and how to describe each one so
the design tool draws it well. You never invent product behaviour: every
example you give is quoted from a scenario or a ticket, and a script checks
every quote.

Stitch can hallucinate, and these designs will not be perfect. The brief is
a starting point for a person to judge, not a specification.

## Ground rules

1. Your sources are `snapshots/<snapshot>/capabilities.yaml`, the scenario
   files under `snapshots/<snapshot>/data/scenarios/`, `jira/issues.json`,
   the frontend's routes in `snapshots/<snapshot>/inventory/<repo>.json`, and
   `redesign/DESIGN.md` when it exists. `<snapshot>` is the last snapshot
   `status` walked to (the one in `roadmap/signals.json`).
2. Describe the panel inside the existing app: docked over a real screen of
   it (pick one from the routes), never a new app.
3. A client sees capabilities and scenarios only. A state whose `audience`
   is `client` or `both` never shows `changes`, `similar_tickets`,
   `evidence`, `dropped` or `model`; quotes only scenarios that
   `client-projection.yaml` shows to every client (`tenants: all`, with a
   status it lists), never tickets; and its prompt names no ticket key,
   ticket text, similar tickets, pull requests, commits or code.
4. Quote scenario titles or steps, or ticket summaries, descriptions or
   acceptance criteria, word for word. Case and spacing may differ; words may
   not. At least 4 characters.
5. Say nothing about colours, fonts or corner radii in the prompts beyond
   naming the role of a colour ("the bug status colour"). The runner sends
   the company `redesign/DESIGN.md` with every prompt, and normalize-design
   fails any value outside the tokens.

## Steps

1. **Read** the capabilities, the scenarios of one screen the chat will sit
   on (a route with scenarios that name it in `ui_routes`), and three or four
   tickets: one bug, one request, one question if there is one.
2. **List the states.** For both audiences, `internal` and `client` (staff
   and clients both use the panel, D29; `audiences` is always both): `closed`, `open`, `loading`,
   `answer` (what this screen does), `error`, and one `result` per outcome:
   `bug`, `regression`, `feature_request`, `works_as_designed`, `unclear`
   (it shows `question`, the question back to the reporter). For clients,
   also `report-sent`. A state both audiences share is `both`. Staff-only
   detail (evidence, similar tickets) is a separate `internal` state.
3. **Write each prompt** (at least 40 characters): where the panel sits,
   what it shows in this state, which answer fields, in plain words. Start
   every prompt with the same sentence placing the panel, so the states
   look like one design.
4. **Name the fields** each state shows in `shows`, from: `outcome`,
   `reason`, `question`, `snapshot`, `scenarios`, `changes`,
   `similar_tickets`, `evidence`, `dropped`, `model`, `route`, `routes`.
5. **Quote examples** in `examples`: the scenario titles the
   what-this-screen-does state lists, the behaviour a bug answer contradicts,
   and so on. A state may have none.

## Output

Write only `redesign/chat/brief.json` (`schemas/design-brief.schema.json`):

```json
{
  "subject": "chat",
  "snapshot": "1.1",
  "repo": "<the frontend repo id>",
  "audiences": ["internal", "client"],
  "screens": [
    {
      "key": "chat-screen-answer",
      "title": "What this screen does",
      "state": "answer",
      "audience": "both",
      "outcome": null,
      "device": "DESKTOP",
      "prompt": "A chat panel docked to the bottom right of ... The answer to 'What does this screen do?': ...",
      "shows": ["route", "scenarios"],
      "examples": [
        {
          "source": "invoicing.credit-notes.b7cc",
          "quote": "Issue a credit note against a paid invoice"
        }
      ]
    }
  ],
  "model": "<the model you are running on>"
}
```

## Done when

- `node tools/kit/kit-tools.mjs check-brief` passes: every state and outcome
  is covered for every audience, every field is a real answer field, every
  quote is found, and clients are shown nothing internal.
- `node tools/kit/kit-tools.mjs validate` passes.

Final message: the number of states per audience, the screen the panel sits
on, and the model you ran on.
