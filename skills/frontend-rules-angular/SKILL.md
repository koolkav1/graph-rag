---
name: frontend-rules-angular
description: Rules for the Angular redesign app in apps/redesign-web, and which of them lint enforces. Use when writing, converting or reviewing code in apps/redesign-web while kit-install.json records redesignWeb.framework angular.
---

# Angular rules for apps/redesign-web

These rules hold in `apps/redesign-web` when `kit-install.json` records
`redesignWeb.framework` as `angular`. Everywhere else, the existing
frontend included, the code's own conventions hold.

They add to `angular-developer` (Angular itself) and `ngrx-signalstore`
(stores). Inside `apps/redesign-web` this skill wins where they differ:

- `angular-developer` reaches the backend with `HttpClient`,
  `httpResource`, or `fetch` in a `resource()` loader, and reads
  observables with the `async` pipe. Here rules 1 and 3 replace that.
- `angular-developer` runs the Angular CLI (`ng build`, `ng generate`,
  `ng test`). This is an Nx workspace without `angular.json`: write the
  files yourself and check with the commands under "Done when".
- `angular-developer` adds packages (`ng add`, `npm install`,
  `@angular/cdk` for harnesses). Packages are a person's change: use what
  the app has, and report the need.
- `angular-developer` keeps build-time settings in `src/environments/`;
  here they come from `src/redesign-env.ts`.
- `angular-developer` allows inline templates and component styles; here
  rules 6 and 11 replace that.

## Where code lives

| Path                                       | Holds                                                                                                                                                                              |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/app/<screen>/`                        | One folder per approved screen, named by its key in `redesign/screens/decision.json`: the routed component `<screen>.ts` and `.html`, child components, `<screen>.store.ts`, specs |
| `src/app/ui/`                              | Reusable components that take projected content (rule 12)                                                                                                                          |
| `src/app/api/`                             | The typed API client, entered through `index.ts`. Written by `api-client`, never by hand (see "The API client")                                                                    |
| `src/app/preview/`                         | The chat designs preview, served at `/preview/chat` when `REDESIGN_PREVIEW_CHAT` is true; not a screen. Written by `chat-preview`, never by hand                                   |
| `src/app/app.config.ts`                    | Providers; the API client needs none (`API_CLIENT` is `providedIn: 'root'`, and its REST transport uses `fetch`, not `HttpClient`); it exports `appConfig` only                    |
| `src/app/app.routes.ts`                    | One lazy route per approved screen, at `/<screen>`, with a `title` so it shows in the navigation, before `...previewRoutes` (the chat designs preview, last)                       |
| `src/app/devtools.ts`                      | Under `ngrx-signalstore`: the kit's DevTools switch (rule 2); `ci` fails when it is edited                                                                                         |
| `src/redesign-env.ts`                      | Build-time settings, rewritten before every build and gitignored; read it                                                                                                          |
| `src/app/app.ts` and the other shell files | The app shell, the team's to change: navigation, light/dark toggle, disclaimer banner. Screens render in its `<router-outlet />`                                                   |

The layout is advice, except where a rule below names a lint id, and
except that `npx --no kit-tools ci` (`check-conversion`) fails a folder
of `src/app/` that is neither an approved screen nor `api`, `ui`,
`mock-api` or `preview`, and a converted screen without its entry file or route. The API
client's methods return Promises of the inventory's types, whatever the
transport (mock, REST or gRPC).

## Rules

`lint: <id>` means `npx nx run redesign-web:lint` fails on a violation;
`advice` means no tool checks it. The kit's lint block sets
`noInlineConfig`, so an `eslint-disable` comment is ignored: fix the code.

1. **Screens and stores reach the backend through the API client**, by
   importing `src/app/api/index.ts`. Only `src/app/api/` and
   `src/app/app.config.ts` use a transport.
   - An HTTP, realtime, Node network or gRPC package, `XhrFactory`, the
     toolkit's `httpMutation`, a generated stub (`*_pb`, `*_connect`,
     `*_connectquery`, `*ServiceClientPb`, `*.client`, `*.pb`), or a file
     inside `src/app/api/` other than its entry: lint:
     `no-restricted-imports`. The kit's block in `eslint.config.mjs` has
     the exact list.
   - The network globals (`fetch`, `XMLHttpRequest`, `WebSocket`,
     `EventSource`, `WebTransport`): lint: `no-restricted-globals`. A member
     with one of those names or `sendBeacon` on any object, a declaration
     or import with one of those names, `require()`, `import()` of a
     package and an `import('…')` type: lint: `no-restricted-syntax`. Name
     your own methods for what they do (`loadInvoices`): one called `fetch`
     fails lint.
   - Inside `src/app/api/`: no components or stores, no re-export of a
     transport or of `generated/`, since the client hands out the
     inventory's types: lint: `no-restricted-syntax`.
   - When `src/app/api/` is missing, or lacks an endpoint a screen needs,
     stop and report it. `npx --no kit-tools api-client` generates it
     from the inventory's types (see "The API client"); nobody writes it
     by hand.
2. **State follows `redesignWeb.state`** (see "State"). Other state
   libraries: lint: `no-restricted-imports`. Under `ngrx-signalstore`,
   every `signalStore(...)` includes `withDevtools('<store name>')`
   imported from `src/app/devtools.ts`: lint: `no-restricted-syntax` (a
   store without it) and lint: `no-restricted-imports` (from the toolkit
   directly). The DevTools are for development only: the production build
   replaces that file with a stub.
3. **Signals first.** Components read signals; an RxJS import or a
   `.subscribe()` in a component file, or the `async` pipe in a template,
   fails lint: `no-restricted-syntax`. RxJS belongs in stores and
   services, for streams only (`rxMethod`, debounced input); `toSignal()`
   bridges one into a component. A read that belongs to one child
   component, not to the screen's store, uses Angular's `resource()` with
   a loader that calls the API client (advice).
4. **Standalone components, directives and pipes**: lint:
   `@angular-eslint/prefer-standalone`.
5. **Signal inputs, outputs and queries, held in `readonly` properties**
   (`readonly total = input.required<number>()`,
   `readonly saved = output<Invoice>()`); every `signal()` and `computed()`
   property is `readonly` too: lint: `@angular-eslint/prefer-signals`,
   lint: `@angular-eslint/prefer-output-emitter-ref`, lint:
   `@angular-eslint/no-inputs-metadata-property` and lint:
   `@angular-eslint/no-queries-metadata-property`.
6. **Every template is an `.html` file beside its component**
   (`templateUrl: './invoices.html'`), and decorator metadata is written
   out, with Angular's names imported as they are: lint:
   `no-restricted-syntax`. Code under `src/` is `.ts`, with `.html`
   templates; any other script, or code outside `src/`, fails lint:
   `no-restricted-syntax`.
7. **Built-in control flow** (`@if`, `@for`, `@switch`): lint:
   `@angular-eslint/template/prefer-control-flow`.
8. **OnPush**: leave `changeDetection` unset (OnPush is Angular 22's
   default) or set it to `OnPush`; `Eager` fails: lint:
   `@angular-eslint/prefer-on-push-component-change-detection`.
9. **Every value is typed**, with `unknown` where the type is not known:
   lint: `no-restricted-syntax` (`any`), lint:
   `@angular-eslint/template/no-any` (`$any()`) and lint:
   `no-warning-comments` (`@ts-expect-error`, `@ts-ignore`, `@ts-nocheck`,
   in any comment form). Implicit `any` fails the build, since the app
   compiles in strict mode.
10. **At most 200 lines per `.ts` file and per template** (stores and
    services included), blank lines and comments not counted: lint:
    `max-lines`. Specs and `src/app/api/` are exempt. A screen that grows
    splits into child components in its folder.
11. **Style with theme tokens as Tailwind classes in templates**
    (`tailwind-v4-tokens` has the tokens).
    - A colour outside the theme, or any unknown class: lint:
      `better-tailwindcss/no-unknown-classes`; conflicting, duplicate or
      deprecated classes: lint: `better-tailwindcss/no-conflicting-classes`,
      lint: `better-tailwindcss/no-duplicate-classes`, lint:
      `better-tailwindcss/no-deprecated-classes`.
    - An arbitrary value (`[...]`, `(...)`): lint:
      `better-tailwindcss/no-restricted-classes`, and in a string in code
      (`host`, a computed class): lint: `no-restricted-syntax`.
    - Inline styles (`style="…"`, `[style.x]`, `[ngStyle]`): lint:
      `@angular-eslint/template/no-inline-styles`; component `styles` and
      `styleUrl`, a `style` host binding, `@HostBinding('style…')` and
      writing `element.style`: lint: `no-restricted-syntax`.
    - Fonts, radii and shadows from the tokens: advice.
12. **Reusable components in `src/app/ui/` take projected content**: every
    template there has `<ng-content>` (named slots with `select`): lint:
    `graph-rag-kit/ui-projection`. A component with nothing to project (a
    spinner, an input) lives in the screen folder that uses it. They depend
    only on their inputs and projected content (advice).
13. **A spec beside every unit**: each file with a function or a class
    (arrow functions included) has `<name>.spec.ts` next to it, and the
    spec has a test with an assertion: lint: `graph-rag-kit/spec-file`.
    Entry points, routes, the app config and `src/testing/` helpers need
    none. Specs run on Vitest with `TestBed`; a stand-in replaces the API
    client. Each spec drives its unit through its public surface: every
    input and output, and the loading, empty and error states it shows
    (advice).
14. **Marble tests for RxJS**: the spec of a file that imports anything
    from `rxjs` other than `firstValueFrom`, `lastValueFrom` or a type, or
    imports `rxMethod` or `toObservable` (also through a local module that
    re-exports it), creates a `TestScheduler` from `rxjs/testing` itself:
    lint: `graph-rag-kit/marble-tests`.

    ```ts
    new TestScheduler((actual, expected) =>
      expect(actual).toEqual(expected),
    ).run(({ cold, expectObservable }) => {
      const doubled = cold('a-b|', { a: 1, b: 2 }).pipe(map((n) => n * 2));
      expectObservable(doubled).toBe('a-b|', { a: 2, b: 4 });
    });
    ```

15. **One store per screen**, in `<screen>.store.ts`; `ngrx-signalstore`
    says how it is provided (advice).
16. **Loading, empty and error states** for every call a screen makes,
    drawn from its store's signals (advice).
17. **Text, never raw HTML**: no `[innerHTML]`, `[outerHTML]` or
    `[srcdoc]` binding, no `innerHTML` or `insertAdjacentHTML` in code, no
    `bypassSecurityTrust*`: answers carry what users typed. Lint:
    `no-restricted-syntax`. The chat designs preview in `src/app/preview/`
    is the kit's and the only exception; never
    import from it (lint refuses it).

## The API client

`npx --no kit-tools api-client` writes `src/app/api/` from the endpoints
`redesign/screens/brief.json` names and their request and response shapes
in the inventory; `npx --no kit-tools ci` (`check-api-client`) fails when
a file there is edited, added or removed. Its `index.ts` exports:

- One view per screen of the brief, an `InjectionToken` of only the
  methods of that screen's endpoints: `CHECK_AN_INVOICE_API` for the
  screen `check-an-invoice`. Inject it where a store's methods are made
  (`api = inject(CHECK_AN_INVOICE_API)`), or in a service. A screen's code
  imports only its own view, `ApiError` and types (`import type`), and
  nothing else in the app imports any of it: lint:
  `graph-rag-kit/screen-api`.
- `API_CLIENT`, the whole client the views call through; a spec provides a
  stand-in for it or for a view.
- `ApiClient`: one method per endpoint, named after its action
  (`getInvoice`), taking one object of its parameters and, for a request
  body, `body`; it returns a Promise of the response type. Each method's
  comment names its verb, route and endpoint id.
- The request and response types (`Invoice`, `InvoiceStatus`).
- `ApiError`, which a refused call rejects with: `status`, `endpoint` and
  the answer's `body`.
- `createMockApi(overrides)`: the mock, with stand-ins for the methods
  given. Each method of the mock answers with the same sample every time.

The app gets the mock until a person sets `REDESIGN_API_URL` (in `.env`)
to a backend's URL.

In a spec, provide a stand-in:

```ts
{
  provide: CLOSE_THE_MONTH_API,
  useValue: createMockApi({
    lockInvoice: () =>
      Promise.reject(new ApiError(409, 'EP-0004', 'already locked')),
  }),
}
```

A method that is not in a screen's view means the brief does not name
its endpoint for that screen, or the inventory lacks the endpoint or its shapes (`api-client` lists the
endpoints it left out): stop and report it (rule 1).

## State

`redesignWeb.state` in `kit-install.json` is `ngrx-signalstore` or `none`:

- `ngrx-signalstore`: each store is a `signalStore`; follow the
  `ngrx-signalstore` skill, and rule 2 for the DevTools.
- `none`: Angular's signals and services only, and `@ngrx/signals` fails
  lint. `<screen>.store.ts` holds a service written as `angular-developer`
  describes (creating services), with `@Service({ autoProvided: false })`
  so the screen's routed component provides it; its async methods call
  the API client.

## The lint configuration

`apps/redesign-web/eslint.config.mjs` ends with the kit's block, between
its `graph-rag kit` marker comments. The block belongs to the kit:
`npx --no kit-tools ci` (`check-redesign-web`) fails when it is edited,
moved, followed by another entry, or not in effect. Add the team's own
rules in entries before it; for every rule the block sets, its setting
replaces the team's. A person puts the block back with
`npx nx g @graph-rag-kit/nx:redesign-web`.

## Done when

- `npx nx run-many -t build lint test -p redesign-web` passes.
- `npx nx run redesign-web-e2e:e2e` passes (once per machine:
  `npx playwright install chromium`).
- `npx --no kit-tools ci` reports `ok    check-redesign-web`,
  `ok    check-api-client`, `ok    check-chat-preview` and
  `ok    check-conversion`.
- Every advice rule above holds in the files you changed.
