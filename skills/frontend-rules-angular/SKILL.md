---
name: frontend-rules-angular
description: The kit's rules for the Angular redesign app in apps/redesign-web - where screens, stores and the API client live, which rules lint enforces and which are advice, and what changes under REDESIGN_STATE=none. Use when writing, converting or reviewing code in apps/redesign-web.
---

# Angular rules for apps/redesign-web

These rules hold in `apps/redesign-web` only. The existing frontend keeps
its own conventions, even when this skill is installed beside it.

They add to two skills: `angular-developer` (Angular itself) and
`ngrx-signalstore` (stores). Inside `apps/redesign-web` this skill wins
where they differ:

- `angular-developer` calls the backend with `HttpClient` and
  `httpResource`. Here they live only in the API client (`src/app/api/`);
  screens and stores call the API client.
- `angular-developer` runs `ng build` and `ng generate`. This is an Nx
  workspace without `angular.json`: write the files yourself and check
  with the commands under "Done when".

Read `kit-install.json` first: `redesignWeb.state` is `ngrx-signalstore`
or `none`, and decides how a screen holds its data.

## Where code lives

| Path                        | Holds                                                                                                                                                   |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/app/<screen>/`         | One folder per approved screen, named by its screen key: the routed component `<screen>.ts` (and `.html`), child components, `<screen>.store.ts`, specs |
| `src/app/api/`              | The typed API client. Screens and stores import its entry, `index.ts`. Code generated for a transport goes in `src/app/api/generated/`                  |
| `src/app/app.config.ts`     | Providers, including the client's transport (`provideHttpClient()`, a gRPC transport)                                                                   |
| `src/app/app.routes.ts`     | One lazy route per approved screen, at `/<screen>`, with a `title` so it shows in the navigation                                                        |
| `src/redesign-env.ts`       | Build-time settings, written before every build; read it, never commit it                                                                               |
| `app.ts`, `app.html`, shell | The kit's shell: navigation, light/dark toggle, disclaimer banner. Screens render inside its `<router-outlet />`                                        |

The API client's methods return Promises of the app's own types. Over the
mock API, REST or gRPC the screens and stores stay the same, so the
transport's types (`HttpResponse`, protobuf messages) stay inside
`src/app/api/` (advice). File names in `src/app/api/` avoid the generated
stub suffixes below, so screens can import them.

## Rules

`lint: <id>` means `npx nx run redesign-web:lint` fails on a violation;
`advice` means review checks it. A comment in the code cannot turn a lint
rule off here: the kit's lint block sets `noInlineConfig`, so
`eslint-disable` comments have no effect.

1. **The API client is the only way to the backend.** Screens and stores
   import from `src/app/api/`; only that folder and `src/app/app.config.ts`
   import a transport.
   - Imports: lint: `@typescript-eslint/no-restricted-imports`. Covered:
     `@angular/common/http`, `rxjs/ajax`, `rxjs/fetch`, `axios`, `ky`,
     `ofetch`, `@connectrpc/*`, `@bufbuild/*`, `@protobuf-ts/*`,
     `grpc-web`, `google-protobuf`, generated stubs (`*_pb`, `*_connect`,
     `*_connectquery`, `*ServiceClientPb`, `*.client`) and
     `src/app/api/generated/`.
   - Network globals: lint: `no-restricted-globals` (`fetch`,
     `XMLHttpRequest`, `WebSocket`, `EventSource`) and lint:
     `no-restricted-properties` (the same on `window`, `globalThis` and
     `self`, and `navigator.sendBeacon`).
   - Dynamic imports take a relative path: lint: `no-restricted-syntax`.
     Lazy routes stay as they are: `loadComponent: () =>
import('./invoices/invoices').then((m) => m.Invoices)`.
   - When the client lacks an endpoint a screen needs, stop and report the
     endpoint; the client is regenerated from the inventory's types.
2. **State follows `redesignWeb.state`** (see the next section). Other
   state libraries (`@ngrx/store`, `@ngrx/effects`, every `@ngrx/*` but
   `@ngrx/signals` and `@ngrx/operators`, `@ngxs/*`, Akita, Elf): lint:
   `@typescript-eslint/no-restricted-imports`.
3. **Standalone components, directives and pipes**: lint:
   `@angular-eslint/prefer-standalone`.
4. **Signal inputs and queries** (`input()`, `input.required()`,
   `model()`, `viewChild()`): lint: `@angular-eslint/prefer-signals` and
   lint: `@angular-eslint/no-inputs-metadata-property`.
5. **Built-in control flow** (`@if`, `@for`, `@switch`), in template files
   and inline templates: lint: `@angular-eslint/template/prefer-control-flow`.
6. **OnPush**, Angular's default since version 22. A component that opts
   out (`ChangeDetectionStrategy.Eager`) fails: lint:
   `@angular-eslint/prefer-on-push-component-change-detection`.
7. **No `any`**: lint: `@typescript-eslint/no-explicit-any`, and `$any()`
   in templates: lint: `@angular-eslint/template/no-any`. Implicit `any`
   fails the build, since the app compiles in strict mode.
8. **Size: at most 200 lines** in a component's class file and in its
   template, each, blank lines and comments not counted: lint:
   `max-lines`. Specs and `src/app/api/` are exempt. A screen that grows
   splits into child components in its folder.
9. **Colours, fonts, radii and shadows come from the theme tokens**; no
   arbitrary values. Unknown classes: lint:
   `better-tailwindcss/no-unknown-classes`; arbitrary values: lint:
   `better-tailwindcss/no-restricted-classes`. The `tailwind-v4-tokens`
   skill has the details.
10. **One store per screen**, in `<screen>.store.ts`, provided by the
    screen's routed component; state several screens share is
    `providedIn: 'root'` (advice).
11. **Loading, empty and error states** are drawn for every call a screen
    makes, from the store's signals (advice).

## State

- `ngrx-signalstore`: each store is a `signalStore`; follow the
  `ngrx-signalstore` skill.
- `none`: Angular's own signals and services only; `@ngrx/signals` fails
  lint like any other state library. `<screen>.store.ts` holds an
  `@Injectable()` service, provided by the screen's routed component, with
  private `signal()` fields, public read-only views (`.asReadonly()`,
  `computed()`), and async methods that call the API client and `set` or
  `update` the signals. Everything else in this skill holds unchanged.

## The lint configuration

`apps/redesign-web/eslint.config.mjs` ends with the kit's block, between
its `graph-rag kit` marker comments. The block belongs to the kit:
`npx --no kit-tools ci` (`check-redesign-web`) fails when it is edited,
moved or followed by another entry. Add the team's own rules in entries
before it. A person puts it back with
`npx nx g @graph-rag-kit/nx:redesign-web`.

## Done when

- `npx nx run-many -t build lint test -p redesign-web` passes.
- `npx --no kit-tools ci` reports `ok    check-redesign-web`.
- Every advice rule above holds in the files you changed.
