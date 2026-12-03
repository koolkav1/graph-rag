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
tests: one Playwright test per scenario of the screen's job. The
`acceptance-verifier` role, which did not write them, reads the tests
against the scenarios and quotes, for every step, the lines that carry it
out. `kit-tools check-conversion` checks the screen's files and route, the
tests against the scenarios one to one, and every quote against the
tests; lint holds the screen to its own view of the API client;
`kit-tools check-acceptance` reads what the Playwright run proved. You
run the checks and open the pull request. You never edit what the tools
write (the API client, the e2e project's `support/`, Next.js's
`mock-api` route, the chat designs preview).

Roles are subagents of the same name. If one is missing, start a general
subagent and tell it to load the skill of that name; say so in the pull
request. If your harness cannot start subagents, print
`DISPATCH screen-builder <key>` (then `DISPATCH acceptance-verifier
<key>`) and wait for a person to answer DONE or FAILED. Pass the key and
file paths only, never your own summary; never give the verifier the
builder's final message.

Below, `kit` means `npx --no kit-tools`.

## Steps

1. **Check.** Read `AGENTS.md`. Run `kit preflight --phase convert`. It
   names the next screen; stop on any FAIL, and stop without changes when
   it warns that every approved screen is converted. When `status` names
   a converted screen to fix, that is the screen.
2. **Branch.** Create `convert/<key>` from the main branch. If it exists on
   the remote, its pull request waits for review: stop, unless a person
   asked you to carry on with it; then check it out and merge the main
   branch in first.
3. **Convert.** Dispatch `screen-builder` with the screen's key.
4. **Read the tests.** Dispatch `acceptance-verifier` with the key. When
   it finds a test that does not carry out its scenario (`fails`), send
   its note to `screen-builder`, then dispatch `acceptance-verifier`
   again: every change to the tests needs a new reading.
5. **Checks.** Run these (once per machine first:
   `npx playwright install chromium`):

   ```sh
   npx nx run-many -t lint test build -p redesign-web
   PLAYWRIGHT_JSON_OUTPUT_FILE=/tmp/results.json \
     npx nx run redesign-web-e2e:e2e --reporter=line,json
   npx --no kit-tools check-acceptance --results /tmp/results.json
   npx --no kit-tools check-conversion
   npx --no kit-tools ci
   ```

   When one fails, send its output to the role it concerns; after two
   rounds, stop and open the pull request as a draft that says what still
   fails.

6. **Pull request.** Commit the screen's folder, its route, any new
   component in `src/app/ui/`, `apps/redesign-web-e2e/src/<key>.spec.ts`
   and `<key>.verify.json`, and nothing under `redesign/`.
   Title: "Phase 7: the <title> screen". Description: the disclaimer
   above; each scenario of the job with how its test shows it; where the
   screen departs from its design and why; any scenario it can only partly
   show, with the verifier's notes; the models `screen-builder` and
   `acceptance-verifier` ran on and any role you replaced. A person tries
   the screen (`npx nx run redesign-web:serve`, in Next.js
   `redesign-web:dev`) before merging.

## Rules

- One screen per pull request: never start the next screen in the same
  branch.
- Never edit `apps/redesign-web/src/app/api/`, `src/app/mock-api/`,
  `src/app/preview/`, the
  e2e project's `support/`, the lint config, `package.json` or a lock file,
  and never run a generator (`nx g ...`): those are the kit's or a
  person's. Add no package.
- A scenario the screen cannot show is reported, never dropped: its test
  stays.
- If something fails that this prompt does not cover, stop and open the
  pull request as a draft that says what failed.
