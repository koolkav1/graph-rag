---
name: design-brief
description: Writes a design brief for the design tool - for the Phase 5.5 chat panel, one prompt per panel state (closed, open, loading, what-this-screen-does, error, each triage outcome, report sent); for Phase 7, one prompt per screen a person approved, one per user job - with examples quoted from real scenarios and tickets that a script re-checks. Use when the Phase 5.5 prompt asks for redesign/chat/brief.json or the Phase 7 design prompt asks for redesign/screens/brief.json.
---

# Design brief

You write what Google Stitch (or a person using Claude Design) is asked to
draw. There are two briefs. For the chat panel (Phase 5.5, when you are asked
for `redesign/chat/brief.json`), follow every section up to "The screens".
For the first screens of the redesign (Phase 7, when you are asked for
`redesign/screens/brief.json`), skip straight to "The screens (Phase 7)":
of the sections before it, only ground rules 4 and 5 apply. For the chat:
the panel that Phase 6 builds into the existing frontend. The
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

- `npx --no kit-tools check-brief` passes: every state and outcome
  is covered for every audience, every field is a real answer field, every
  quote is found, and clients are shown nothing internal.
- `npx --no kit-tools validate` passes.

Final message: the number of states per audience, the screen the panel sits
on, and the model you ran on.

## The screens (Phase 7)

The Phase 7 design prompt hands you `redesign/screens/decision.json` (the
jobs a person approved, in navigation order), `redesign/screens/inputs.json`
(each job's capabilities, tickets and entry points), `redesign/jobs/jobs.json`
(each job's goal and use cases), the scenario folder, `jira/issues.json`
and `redesign/DESIGN.md`. Draw one screen per approved job, in a new app:
the redesign, not the existing app.

1. **One screen per approved job**, with the job's key as the screen's
   `key`, in the decision's order. No other screens.
2. **Start every prompt with the same sentence** describing the app's
   frame: the top bar, a light and dark toggle, and a navigation listing
   every approved screen by title in the decision's order. Then say what
   this screen does for the job, step by step through its use cases.
3. **Name the endpoints** the screen calls in `endpoints`: entry points of
   the job (`entry_points[].id` in the inputs), and only those; at least
   one when the job has any. The sample
   app's mock API is generated from them later.
4. **Quote examples** from the scenarios of the job's capabilities or the
   tickets the inputs list for the job, word for word: at least one per
   screen. Rules 4 and 5 above apply.

Write only `redesign/screens/brief.json`
(`schemas/screens-brief.schema.json`):

```json
{
  "subject": "screens",
  "snapshot": "1.1",
  "screens": [
    {
      "key": "close-the-month",
      "title": "Close the month",
      "device": "DESKTOP",
      "prompt": "The finance web app ...: a top bar ..., a left navigation with five items (...), and the main area. This screen closes a month: ...",
      "endpoints": ["EP-0004"],
      "examples": [
        { "source": "invoicing.locking.c23d", "quote": "Lock an invoice" }
      ]
    }
  ],
  "model": "<the model you are running on>"
}
```

Done when `npx --no kit-tools check-screens-brief` and
`npx --no kit-tools validate` pass. Final message: the screens in order,
the endpoints each calls, and the model you ran on.
