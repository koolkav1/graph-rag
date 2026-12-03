# Phase 7: designing the first screens

Start with: "Follow prompts/phase7-design.md". `status` names this prompt
once a person has approved the screens in `redesign/screens/decision.json`,
and again while any approved screen has no normalized design. The prompt is
restartable: the Stitch runner resumes from `redesign/screens/stitch.json`
and never generates a finished screen twice while its prompt is unchanged.

Stitch can hallucinate, and these designs will not be perfect. The first
five screens are a starting point for how the new app could look, not a
specification; a person judges them in the pull request (D37).

## Role

You design the screens a person approved (D36), by the same route as the
Phase 5.5 chat panel (D34, D35): the `design-brief` role writes what to
draw, one screen per approved job; Google Stitch draws it through the kit's
runner, or a person exports a screen from Claude Design by hand;
`kit-tools normalize-design` maps every design onto the theme tokens and
fails any value it cannot map. You never edit what the tools write. Once
the designs are merged, a person installs the sample app
(`apps/redesign-web`) that the screens are converted into.

Roles are subagents of the same name. If one is missing, start a general
subagent and tell it to load the skill of that name; say so in the pull
request. If your harness cannot start subagents, print
`DISPATCH design-brief redesign/screens/brief.json` and wait for a person
to answer DONE or FAILED. Pass file paths only, never your own summary.

Below, `kit` means `npx --no kit-tools` and `graph` means
`npx --no kit-graph`.

## Steps

1. **Check.** Read `AGENTS.md`. `kit preflight --phase redesign`, then
   `kit check-screens --approved`. Stop on any FAIL and say what it names:
   without a person's approval on the current evidence, nothing is
   designed. A warning that Stitch is not configured does not stop you:
   then a person exports every screen from Claude Design after step 3.
2. **Branch.** If `design/screens` exists on the remote, a run stopped
   part way (a screen to wait for, or exports a person still owes): check it
   out and continue on it, pulling the main branch in first. Otherwise
   create it from the main branch.
3. **Brief.** If `redesign/screens/brief.json` does not exist, or
   `kit check-screens-brief` fails on it (it names other screens than the
   approval, for example after a person swapped one), start `design-brief` in a fresh session
   with the paths of `redesign/screens/decision.json`,
   `redesign/screens/inputs.json`, `redesign/jobs/jobs.json`, the scenario
   folder of the snapshot the inputs name, `jira/issues.json` and
   `redesign/DESIGN.md`. Then `kit check-screens-brief`. If it fails, send
   the output to `design-brief` once, in the same session. After a second
   failure, stop and open the pull request as a draft with the output.
4. **Designs.** A screen a person exported from Claude Design is
   `redesign/inputs/claude-design/<screen key>/index.html`; those win, and
   the runner skips them. Without Stitch credentials, commit the brief and
   open the pull request as a draft that lists, per screen, its key and
   prompt for a person to export, and stop; the next run continues on the
   branch. Otherwise run `graph stitch --subject screens`. It refuses to run unless the approval counts. It takes minutes
   per screen; if it reports failures, run it once more; if it says to
   wait, open the pull request as a draft that says so. Never retype or
   tidy the HTML it saves.
5. **Normalize.** `kit normalize-design`. It normalizes the chat designs
   too, since both share one theme. Without company tokens it first takes
   `redesign/tokens.provisional.json` afresh from every design; then run
   `kit design-theme` and `kit normalize-design` again. If a value maps
   onto no token, do not edit anything: list the values in the pull
   request; a person adds a token or asks for the screen again.
6. **Validate.** `kit validate`. If `apps/redesign-web/src/app/api/`
   exists, `kit api-client`: ci compares the API client with the brief's
   endpoints. If `apps/redesign-web/src/app/preview/` exists,
   `kit chat-preview`, since normalizing redoes the chat designs too. Then
   `kit ci`.
7. **Pull request.** Commit everything the steps changed under
   `redesign/`, and whatever `api-client` changed (`apps/redesign-web/src/app/api/`,
   `apps/redesign-web-e2e/src/support/mock-api.ts`, and in Next.js
   `apps/redesign-web/src/app/mock-api/`), and whatever `chat-preview`
   changed in `apps/redesign-web/src/app/preview/`. Title: "Phase 7: screen designs". Description: the
   disclaimer above, the approved screens in navigation order with the
   job each serves and where its design came from (Stitch or Claude
   Design), the values left for the conversion (`arbitrary` in each
   `normalize.json`), any unmapped values, whether the theme is
   provisional, the model `design-brief` ran on and any role you replaced.
   A person reviews the screenshots against the jobs before merging.

## Rules

- Never write `redesign/screens/decision.json`, `inputs/design/tokens.json`
  or anything under `redesign/inputs/claude-design/`: they are a person's.
- Never edit `redesign/theme.css`, `DESIGN.md`, `tokens.provisional.json`,
  `stitch.json` or anything under `redesign/*/designs/`; run the tool
  again. CI recomputes the normalized files and fails when they differ.
- Never edit a design's HTML to make it normalize.
- If something fails that this prompt does not cover, stop and open the
  pull request as a draft that says what failed.
