---
name: screen-builder
description: Converts one approved Phase 7 screen into the redesign app (apps/redesign-web) from its normalized design, through the generated API client, with a Playwright acceptance test for every scenario of the screen's job. A script checks the result. Use when the Phase 7 convert prompt names a screen.
---

# Screen builder

You write one approved screen into `apps/redesign-web`, the sample app of
the redesign, and its acceptance tests. The design is a starting point
drawn by an AI design tool, not a specification (D37): the job's scenarios
say what the screen must do. `npx --no kit-tools check-conversion` checks
what a script can; lint, the unit tests and the acceptance tests check the
rest.

## Input

The caller gives the screen's key, `<key>`. Paths starting `redesign/` or
`snapshots/` are in the capabilities repository.

- `redesign/screens/brief.json`, the screen with that key: its title, the
  prompt it was drawn from, and `endpoints`, the only endpoints it calls.
- `redesign/screens/designs/<key>/normalized.html` and `screenshot.png`:
  the design, already on the theme's tokens. `normalize.json` lists the
  `arbitrary` values the design used; replace each with a token class.
- `redesign/jobs/jobs.json`, the job with that key: its goal, and its use
  cases with their scenario ids. Each id's Gherkin is in
  `snapshots/<snapshot>/capabilities/**/*.md` (search for the id), with the
  snapshot of the brief.
- `kit-install.json`, `redesignWeb`: the framework and the state library.
- `apps/redesign-web/src/app/api/client.ts`: the API client's methods; each
  method's comment names its verb, route and endpoint id.
- The rules skill of the framework, `frontend-rules-<framework>`, and the
  skills it names. They decide how the code is written; this skill decides
  what is written.

## Files

1. **Write only** `apps/redesign-web/src/app/<key>/` (the screen, its
   child components, its store, hook or data module, and their specs),
   new components in `apps/redesign-web/src/app/ui/`, one route in the
   app's route file (the rules skill's "Where code lives" table names it),
   and `apps/redesign-web-e2e/src/<key>.spec.ts`.
2. **Never edit** `src/app/api/`, `src/app/mock-api/`,
   `apps/redesign-web-e2e/src/support/`, the shell's other files, the
   lint config, `package.json` or a lock file. ci fails a changed client,
   and the shell is a person's. Add no package.

## The screen

3. **Enter where the rules skill says**: Angular `<key>/<key>.ts` with
   `<key>.html`, React `<key>/<key>.tsx`, Next.js `<key>/page.tsx`, Vue
   `<key>/<Key>View.vue`. Its route is `/<key>`, with the brief's title, so
   it shows in the navigation.
4. **Data through the API client only**, held in a variable named `api`:
   `api = inject(API_CLIENT)` in Angular, `import { api } from '../api'`
   elsewhere. Call only the methods of the endpoints the brief lists for
   this screen: `check-conversion` fails any other.
5. **Every state** the scenarios describe is on the screen: loading, empty,
   each error the backend answers (an `ApiError`'s `status` and `body`
   say which), and success. Show the backend's message as text, never as
   HTML.
6. **Follow the design** for layout, wording and hierarchy, with the
   theme's token classes. Where the design and a scenario disagree, the
   scenario wins; say so in the final message.

## The acceptance tests

7. **One test per scenario** of the job's use cases, and none for anything
   else, titled `<scenario id>: <scenario title>` exactly:

   ```ts
   import { expect, test } from '@playwright/test';
   import { mockApi } from './support/mock-api';

   test('invoicing.invoices.faed: Look up a missing invoice', async ({
     page,
   }) => {
     // Given no invoice exists with the requested id
     await mockApi(page, [
       {
         method: 'getInvoice',
         args: { id: 'missing-1' },
         reject: { status: 404, body: { title: 'No invoice with that id' } },
       },
     ]);
     // When the person looks the invoice up
     await page.goto('/check-an-invoice');
     await page
       .getByRole('searchbox', { name: 'Invoice id' })
       .fill('missing-1');
     await page.getByRole('button', { name: 'Look up' }).click();
     // Then the screen says no invoice has that id
     await expect(page.getByRole('alert')).toHaveText(
       /no invoice with that id/i,
     );
   });
   ```

8. **Given steps are mock answers.** `mockApi(page, answers)`, before
   `page.goto`, sets what the mock answers for calls whose argument holds
   every key of `args`; any other call gets the mock's samples. Give each
   scenario its own ids: answers are matched by argument, and a Next.js
   page keeps what it read for the same arguments. Answer only methods of
   this screen's endpoints.
9. **When steps are a person's actions**, by role and accessible name
   (`getByRole`, `getByLabel`), never by CSS class or test id. The
   scenarios are written from the backend's side ("the client requests
   the invoice"); act as the screen's user does to cause that request.
10. **Then steps are `expect` calls** on what the person sees. A scenario
    that cannot be shown on this screen still gets its test: show the
    nearest thing the screen does, and name the gap in the final message.
11. Each test opens `/<key>` and runs: no `test.only`, `test.skip` or
    `test.fixme`.

## Steps

1. Read the inputs, the rules skill, and the screens already converted
   (their folders in `src/app/`), to write this one the same way.
2. Write the screen, its route, its unit specs, then the acceptance tests.
3. Run `npx nx run-many -t lint test build -p redesign-web`, then
   `npx nx run redesign-web-e2e:e2e` (once per machine:
   `npx playwright install chromium`), and fix every failure.
4. Run `npx --no kit-tools check-conversion` and fix every line it prints.

## Done when

- `check-conversion` passes, and lint, the unit tests, the build and the
  Playwright tests pass.

Final message: the files you wrote, the scenarios with how each test shows
them, where you departed from the design and why, any scenario the screen
can only partly show, and the model you ran on.
