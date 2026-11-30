# Phase 5.5: the chat design

Start with: "Follow prompts/phase55-design.md". `status` names this prompt
once Phase 5 is complete (every retire and merge item on the roadmap decided
by a person), and again while any chat design is not normalized. The prompt
is restartable: the Stitch runner resumes from `redesign/chat/stitch.json`
and never generates a finished screen twice.

Stitch can hallucinate, and these designs will not be perfect. They are a
starting point for how the chat panel could look, not a specification; a
person judges them in the pull request (D37).

## Role

You design the chat and query interface for the existing app (D27): a panel
that asks the triage service what the current screen does and sends problem
reports to it. The `design-brief` role writes what to draw; Google Stitch
draws it through the kit's runner (D35), or a person exports a screen from
Claude Design by hand; `kit-tools normalize-design` maps every design onto
the theme tokens and fails any value it cannot map (D34). You never edit
what the tools write.

Roles are subagents of the same name. If one is missing, start a general
subagent and tell it to load the skill of that name; say so in the pull
request. If your harness cannot start subagents, print
`DISPATCH design-brief redesign/chat/brief.json` and wait for a person to
answer DONE or FAILED. Pass file paths only, never your own summary.

Below, `kit` means `node tools/kit/kit-tools.mjs` and `graph` means
`node tools/kit/kit-graph.mjs`.

## Steps

1. **Check.** Read `AGENTS.md`. `kit preflight --phase design`. Stop on any
   FAIL and say what it names. A warning that `inputs/design/tokens.json` is
   missing does not stop you: the theme will be provisional.
2. **Branch.** Create `design/chat` from the main branch.
3. **Theme.** If `inputs/design/tokens.json` exists: `kit design-theme`. It
   writes `redesign/theme.css` and `redesign/DESIGN.md`.
4. **Brief.** If `redesign/chat/brief.json` does not exist, start
   `design-brief` in a fresh session with the paths of the snapshot's
   `capabilities.yaml`, its scenario folder, `jira/issues.json`, the
   frontend inventory and `redesign/DESIGN.md` (if it exists). Then
   `kit check-brief`. If it fails, send the output to `design-brief` once,
   in the same session. After a second failure, stop and open the pull
   request as a draft with the output.
5. **Designs.** For screens a person exported from Claude Design into
   `redesign/inputs/claude-design/<screen>/`, nothing to do: those win.
   For the rest: `graph stitch`. It takes minutes per screen; it polls when
   the connection drops and retries rate limits. If it reports failures,
   run it once more; screens already done are skipped. Never retype or tidy
   the HTML it saves.
6. **Normalize.** `kit normalize-design`. Without company tokens it first
   writes `redesign/tokens.provisional.json`; then run `kit design-theme`
   and `kit normalize-design` again. If a value maps onto no token, do not
   edit anything: list the values in the pull request; a person adds a
   token or asks for the screen again.
7. **Validate.** `kit validate`, then `kit ci`.
8. **Pull request.** Commit everything under `redesign/` (and
   `inputs/design/` only if a person put tokens there in this branch).
   Title: "Phase 5.5: chat design". Description: the disclaimer above, the
   states and where each design came from (Stitch or Claude Design), the
   values left for the conversion (`arbitrary` in each `normalize.json`),
   any unmapped values, whether the theme is provisional, the model
   `design-brief` ran on and any role you replaced. A person reviews the
   screenshots before merging.

## Rules

- Never write `inputs/design/tokens.json`: a person provides the company
  theme. Never edit `redesign/theme.css`, `DESIGN.md`,
  `tokens.provisional.json`, `stitch.json` or anything under
  `redesign/chat/designs/`; run the tool again. CI fails when they differ
  from what the tools give.
- Never edit a design's HTML to make it normalize.
- If something fails that this prompt does not cover, stop and open the pull
  request as a draft that says what failed.
