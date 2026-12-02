# Phase 7: converting a screen into the sample app

Start with: "Follow prompts/phase7-convert.md". `status` names this prompt,
and the screen to convert, once the sample app (`apps/redesign-web`) has
its generated API client and an approved screen is not in the app yet. One
screen per run and per pull request, in the order of
`redesign/screens/brief.json`.

The designs are a starting point drawn by AI design tools, not a
specification (D37): the scenarios of the screen's job say what it must
do, and its acceptance tests prove it, on the app's mock API.

## Role

The `screen-builder` role converts the screen and writes its acceptance
tests: one Playwright test per scenario of the screen's job.
`kit-tools check-conversion` checks the screen's files and route, that the
tests match the scenarios one to one, and that the screen calls only its
own endpoints. You run the checks and open the pull request. You never edit
what the tools write (the API client, the e2e project's `support/`).

Roles are subagents of the same name. If one is missing, start a general
subagent and tell it to load the skill of that name; say so in the pull
request. If your harness cannot start subagents, print
`DISPATCH screen-builder <key>` and wait for a person to answer DONE or
FAILED. Pass the key and file paths only, never your own summary.

Below, `kit` means `npx --no kit-tools`.

## Steps

1. **Check.** Read `AGENTS.md`. Run `kit preflight --phase convert`. It
   names the next screen; stop on any FAIL.
2. **Branch.** Create `convert/<key>` from the main branch. If it exists on
   the remote, a run stopped part way: check it out and carry on.
3. **Convert.** Dispatch `screen-builder` with the screen's key.
4. **Checks.** Run `npx nx run-many -t lint test build -p redesign-web`,
   `npx nx run redesign-web-e2e:e2e` (once per machine:
   `npx playwright install chromium`), `kit check-conversion` and
   `kit ci`. When one fails, send its output back to `screen-builder`;
   after two rounds, stop and open the pull request as a draft that says
   what still fails.
5. **Pull request.** Commit the screen's folder, its route, any new
   component in `src/app/ui/` and `apps/redesign-web-e2e/src/<key>.spec.ts`.
   Title: "Phase 7: the <title> screen". Description: the disclaimer
   above; each scenario of the job with how its test shows it; where the
   screen departs from its design and why; any scenario it can only partly
   show; the model `screen-builder` ran on and any role you replaced. A
   person tries the screen (`npx nx run redesign-web:serve`) before
   merging.

## Rules

- One screen per pull request: never start the next screen in the same
  branch.
- Never edit `apps/redesign-web/src/app/api/`, `src/app/mock-api/`, the
  e2e project's `support/`, the lint config, `package.json` or a lock file,
  and never run a generator (`nx g ...`): those are the kit's or a
  person's. Add no package.
- A scenario the screen cannot show is reported, never dropped: its test
  stays.
- If something fails that this prompt does not cover, stop and open the
  pull request as a draft that says what failed.
