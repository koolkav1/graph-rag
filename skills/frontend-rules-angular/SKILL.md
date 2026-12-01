---
name: frontend-rules-angular
description: Rules for the Angular redesign app in apps/redesign-web - where screens, stores and the API client live, signals first, specs and marble tests, and which rules lint enforces. Use when writing, converting or reviewing code in apps/redesign-web while kit-install.json records redesignWeb.framework angular.
---

# Angular rules for apps/redesign-web

These rules hold in `apps/redesign-web` when `kit-install.json` records
`redesignWeb.framework` as `angular`. Everywhere else, the existing
frontend included, the code's own conventions hold.

They add to `angular-developer` (Angular itself) and `ngrx-signalstore`
(stores). Inside `apps/redesign-web` this skill wins where they differ:

- `angular-developer` calls the backend with `HttpClient` and
  `httpResource`; here rule 1 replaces that.
- `angular-developer` runs the Angular CLI (`ng build`, `ng generate`,
  `ng add`, `ng test`). This is an Nx workspace without `angular.json`:
  write the files yourself and check with the commands under "Done when".
- `angular-developer` keeps build-time settings in `src/environments/`;
  here they come from `src/redesign-env.ts`.
- `angular-developer` allows inline templates and component styles; here
  rules 6 and 11 replace that.

`redesignWeb.state` in `kit-install.json` is `ngrx-signalstore` or `none`,
and decides how a screen holds its data (see "State").

## Where code lives

| Path                                       | Holds                                                                                                                                                                              |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/app/<screen>/`                        | One folder per approved screen, named by its key in `redesign/screens/decision.json`: the routed component `<screen>.ts` and `.html`, child components, `<screen>.store.ts`, specs |
| `src/app/ui/`                              | Reusable components: generic, styled with tokens, content projected by the caller                                                                                                  |
| `src/app/api/`                             | The typed API client, entered through `index.ts`. Code generated for a transport is in `src/app/api/generated/`                                                                    |
| `src/app/app.config.ts`                    | Providers, including the client's transport (`provideHttpClient()`, a gRPC transport)                                                                                              |
| `src/app/app.routes.ts`                    | One lazy route per approved screen, at `/<screen>`, with a `title` so it shows in the navigation                                                                                   |
| `src/app/devtools.ts`                      | The kit's switch for the Redux DevTools (see rule 2); production builds replace it with `devtools.prod.ts`                                                                         |
| `src/redesign-env.ts`                      | Build-time settings, rewritten before every build and gitignored; read it                                                                                                          |
| `src/app/app.ts` and the other shell files | The app shell, the team's to change: navigation, light/dark toggle, disclaimer banner. Screens render in its `<router-outlet />`                                                   |

The layout is advice, except where a rule below names a lint id. The API
client's methods return Promises of the inventory's types, whatever the
transport (mock, REST or gRPC).

## Rules

`lint: <id>` means `npx nx run redesign-web:lint` fails on a violation.
`advice` means no tool fails: check it yourself before you finish. The
kit's lint block sets `noInlineConfig`, so an `eslint-disable` comment is
ignored: fix the code.

1. **Screens and stores reach the backend through the API client**, by
   importing `src/app/api/index.ts`. Only `src/app/api/` and
   `src/app/app.config.ts` use a transport.
   - An HTTP, realtime or gRPC package, `XhrFactory`, the toolkit's
     `httpMutation`, a generated stub (`*_pb`, `*_connect`,
     `*_connectquery`, `*ServiceClientPb`, `*.client`, `*.pb`), or a file
     inside `src/app/api/` other than its entry: lint:
     `no-restricted-imports`. The kit's block in `eslint.config.mjs` has
     the exact list.
   - The network globals (`fetch`, `XMLHttpRequest`, `WebSocket`,
     `EventSource`, `WebTransport`): lint: `no-restricted-globals`. A member
     with one of those names or `sendBeacon`, on any object, a declaration
     with one of those names, `require()`, `import()` of a package and an
     `import('…')` type: lint: `no-restricted-syntax`. So name no method of
     your own `fetch`.
   - Inside `src/app/api/`: no components, and no re-export of a
     transport, since the client hands out the app's types: lint:
     `no-restricted-syntax`.
   - When `src/app/api/` is missing, or lacks an endpoint a screen needs,
     stop and report it. The client is generated from the inventory's
     types, never written by hand.
2. **State follows `redesignWeb.state`** (see "State"). Other state
   libraries: lint: `no-restricted-imports`. Under `ngrx-signalstore`,
   every `signalStore(...)` includes `withDevtools('<store name>')`
   imported from `src/app/devtools.ts`: lint: `no-restricted-syntax` (a
   store without it) and lint: `no-restricted-imports` (from the toolkit
   directly). The DevTools are for development only: the production build
   replaces that file with a stub, and `ci` checks the replacement.
3. **Signals first.** Components read signals: no RxJS import in a
   component file and no `async` pipe in a template: lint:
   `no-restricted-syntax`. RxJS belongs in stores and services, for
   streams only (`rxMethod`, debounced input); `toSignal()` bridges one
   into a component. A component that reads without a store uses Angular's
   `resource()` with a loader that calls the API client (advice).
4. **Standalone components, directives and pipes**: lint:
   `@angular-eslint/prefer-standalone`.
5. **Signal inputs and queries, held in `readonly` properties**
   (`readonly total = input.required<number>()`); every `signal()` and
   `computed()` property is `readonly` too: lint:
   `@angular-eslint/prefer-signals`, lint:
   `@angular-eslint/no-inputs-metadata-property` and lint:
   `@angular-eslint/no-queries-metadata-property`.
6. **Every template is its own `.html` file**, named in `templateUrl`:
   lint: `no-restricted-syntax`. The app is `.ts` and `.html` files only:
   lint: `no-restricted-syntax`.
7. **Built-in control flow** (`@if`, `@for`, `@switch`): lint:
   `@angular-eslint/template/prefer-control-flow`.
8. **OnPush**: leave `changeDetection` unset (OnPush is Angular 22's
   default) or set it to `OnPush`; `Eager` fails: lint:
   `@angular-eslint/prefer-on-push-component-change-detection`.
9. **Every value is typed**, with `unknown` where the type is not known:
   lint: `no-restricted-syntax` (`any`), lint:
   `@angular-eslint/template/no-any` (`$any()`) and lint:
   `no-warning-comments` (`@ts-expect-error`, `@ts-ignore`,
   `@ts-nocheck`). Implicit `any` fails the build, since the app compiles
   in strict mode.
10. **At most 200 lines per `.ts` file and per template** (stores and
    services included), blank lines and comments not counted: lint:
    `max-lines`. Specs and `src/app/api/` are exempt. A screen that grows
    splits into child components in its folder.
11. **Style with theme tokens as Tailwind classes in templates**
    (`tailwind-v4-tokens` has the tokens).
    - A colour outside the theme, or any unknown class: lint:
      `better-tailwindcss/no-unknown-classes`.
    - An arbitrary value (`[...]`, `(...)`): lint:
      `better-tailwindcss/no-restricted-classes`, and in a string in code
      (`host`, a computed class): lint: `no-restricted-syntax`.
    - Inline styles (`style="…"`, `[style.x]`, `[ngStyle]`): lint:
      `@angular-eslint/template/no-inline-styles`; component `styles` and
      `styleUrl`: lint: `no-restricted-syntax`.
    - Fonts, radii and shadows from the tokens: advice.
12. **Reusable components in `src/app/ui/` are generic**: data comes in
    through inputs, content through `<ng-content>` (named slots with
    `select`): lint: `graph-rag-kit/ui-projection`. They know no screen,
    store or API client (advice).
13. **A spec beside every unit**: each component, service, store or other
    file with behaviour has `<name>.spec.ts` next to it: lint:
    `graph-rag-kit/spec-file`. Specs run on Vitest with `TestBed`; stand-ins
    replace the API client.
14. **Marble tests for RxJS streams**: the spec of a file that uses RxJS
    operators or `rxMethod` tests them with `TestScheduler` from
    `rxjs/testing`: lint: `graph-rag-kit/marble-tests`.

    ```ts
    const scheduler = new TestScheduler((actual, expected) =>
      expect(actual).toEqual(expected),
    );
    scheduler.run(({ cold, expectObservable }) => {
      expectObservable(cold('a-b|').pipe(map((n) => n * 2))).toBe('a-b|', {
        a: 2,
        b: 4,
      });
    });
    ```

15. **One store per screen**, in `<screen>.store.ts`; `ngrx-signalstore`
    says how it is provided (advice).
16. **Loading, empty and error states** for every call a screen makes,
    drawn from its store's signals (advice).

## State

- `ngrx-signalstore`: each store is a `signalStore`; follow the
  `ngrx-signalstore` skill, and rule 2 for the DevTools.
- `none`: Angular's signals and services only, and `@ngrx/signals` fails
  lint. `<screen>.store.ts` holds a service written as `angular-developer`
  describes (creating services), with `@Service({ autoProvided: false })`
  so the screen's routed component provides it; its async methods call
  the API client.

Everything else in this skill holds for both.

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
- `npx nx run redesign-web-e2e:e2e` passes.
- `npx --no kit-tools ci` reports `ok    check-redesign-web`.
- Every advice rule above holds in the files you changed.
