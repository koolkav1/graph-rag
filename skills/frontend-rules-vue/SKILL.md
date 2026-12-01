---
name: frontend-rules-vue
description: Rules for the Vue redesign app in apps/redesign-web - where views, stores and the API client live, script setup in TypeScript, Pinia, specs and marble tests, and which rules lint enforces. Use when writing, converting or reviewing code in apps/redesign-web while kit-install.json records redesignWeb.framework vue.
---

# Vue rules for apps/redesign-web

These rules hold in `apps/redesign-web` when `kit-install.json` records
`redesignWeb.framework` as `vue`. Everywhere else, the existing frontend
included, the code's own conventions hold.

They add to `vue-best-practices`, `vue-pinia-best-practices`,
`vue-router-best-practices` and `vue-testing-best-practices`. Inside
`apps/redesign-web` this skill wins where they differ:

- Their examples are mostly JavaScript, some in the Options API with
  runtime `defineProps`. Here every component is `<script setup
lang="ts">` with type-based props and emits (rule 3); read their
  examples for the idea, not the syntax.
- They call `fetch`, or provide an HTTP client to components, from
  components and store actions. Here only the API client does (rule 1).
- They style with `<style scoped>`, `:style` and CSS. Here rule 8 replaces
  that.
- They suggest packages (`@vueuse/*`, virtual scrollers, MSW) and global
  state through `createGlobalState`. Packages are a person's change:
  use what the app has, and report the need.
- They keep tests in a `tests/` tree as `*.test.js`. Here specs sit beside
  what they test (rule 10), and stand-ins replace the API client instead
  of mocking HTTP.
- Commands: this is an Nx workspace without `npm run` scripts for Vue;
  check with the commands under "Done when".
- `vue-best-practices` treats file length as a review signal. Here 200
  lines is a lint limit (rule 6).

`redesignWeb.state` in `kit-install.json` is `pinia` or `none` (see
"State").

## Where code lives

| Path                                        | Holds                                                                                                                                                  |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/app/<screen>/`                         | One folder per approved screen, named by its key in `redesign/screens/decision.json`: `<Screen>View.vue`, child components, `<screen>.store.ts`, specs |
| `src/app/ui/`                               | Reusable components: generic, styled with tokens, content through `<slot>`                                                                             |
| `src/app/api/`                              | The typed API client, entered through `index.ts`. Code generated for a transport is in `src/app/api/generated/`                                        |
| `src/router/index.ts`                       | One lazy route per approved screen, at `/<screen>`, with `meta.title` so it shows in the navigation                                                    |
| `src/main.ts`                               | Plugins (Pinia, the router)                                                                                                                            |
| `src/redesign-env.ts`                       | Build-time settings, rewritten before every build and gitignored; read it                                                                              |
| `src/app/App.vue` and the other shell files | The app shell, the team's to change: navigation, light/dark toggle, disclaimer banner                                                                  |

The layout is advice, except where a rule below names a lint id. The API
client's methods return Promises of the inventory's types, whatever the
transport (mock, REST or gRPC).

## Rules

`lint: <id>` means `npx nx run redesign-web:lint` fails on a violation.
`advice` means no tool fails: check it yourself before you finish. The
kit's lint block sets `noInlineConfig`, so an `eslint-disable` comment is
ignored: fix the code.

1. **Views and stores reach the backend through the API client**, by
   importing `src/app/api/index.ts`. Only `src/app/api/` uses a transport.
   - An HTTP, realtime or gRPC package, a generated stub (`*_pb`,
     `*_connect`, `*_connectquery`, `*ServiceClientPb`, `*.client`,
     `*.pb`), or a file inside `src/app/api/` other than its entry: lint:
     `no-restricted-imports`. The kit's block in `eslint.config.mjs` has
     the exact list.
   - The network globals (`fetch`, `XMLHttpRequest`, `WebSocket`,
     `EventSource`, `WebTransport`): lint: `no-restricted-globals`. A member
     with one of those names or `sendBeacon`, on any object, a declaration
     with one of those names, `require()`, `import()` of a package and an
     `import('…')` type: lint: `no-restricted-syntax`. So name no function
     of your own `fetch`.
   - Inside `src/app/api/`: no components, and no re-export of a
     transport: lint: `no-restricted-syntax`.
   - When `src/app/api/` is missing, or lacks an endpoint a view needs,
     stop and report it. The client is generated from the inventory's
     types, never written by hand.
2. **State follows `redesignWeb.state`** (see "State"). Other state
   libraries (Vuex, Vue Query, Redux and the like): lint:
   `no-restricted-imports`.
3. **`<script setup lang="ts">`**, with type-based `defineProps<…>()` and
   `defineEmits<…>()`: lint: `vue/block-lang`, lint:
   `vue/component-api-style`, lint: `vue/define-props-declaration` and
   lint: `vue/define-emits-declaration`.
4. **TypeScript only**: the app is `.ts` and `.vue` files: lint:
   `no-restricted-syntax`.
5. **Every value is typed**, with `unknown` where the type is not known:
   lint: `no-restricted-syntax` (`any`) and lint: `no-warning-comments`
   (`@ts-expect-error`, `@ts-ignore`, `@ts-nocheck`).
6. **At most 200 lines per file** (a `.vue` file counts whole), blank lines
   and comments not counted: lint: `max-lines`. Specs and `src/app/api/`
   are exempt. A view that grows splits into child components and
   composables in its folder.
7. **Vue reactivity first**: `ref`, `computed` and composables. RxJS only
   for streams (typeahead, live updates), inside a store or composable
   (advice).
8. **Style with theme tokens as Tailwind classes** (`tailwind-v4-tokens`
   has the tokens).
   - A colour outside the theme, or any unknown class: lint:
     `better-tailwindcss/no-unknown-classes`.
   - An arbitrary value (`[...]`, `(...)`): lint:
     `better-tailwindcss/no-restricted-classes`; in another binding: lint:
     `vue/no-restricted-syntax`; in a string in code: lint:
     `no-restricted-syntax`.
   - A `style` attribute: lint: `vue/no-static-inline-styles`; a `:style`
     binding: lint: `vue/no-restricted-v-bind`; a `<style>` block: lint:
     `vue/no-restricted-block`; a CSS module: lint: `no-restricted-imports`.
   - Fonts, radii and shadows from the tokens: advice.
9. **Reusable components in `src/app/ui/` are generic**: data comes in
   through props, content through `<slot>` (named and scoped slots typed
   with `defineSlots`): lint: `graph-rag-kit/ui-projection`. They know no
   view, store or API client (advice).
10. **A spec beside every unit**: each component, store, composable or
    other file with behaviour has `<Name>.spec.ts` next to it: lint:
    `graph-rag-kit/spec-file`. Specs run on Vitest with Vue Test Utils; a
    stand-in replaces the API client.
11. **Marble tests for RxJS streams**: the spec of a file that uses RxJS
    operators tests them with `TestScheduler` from `rxjs/testing`: lint:
    `graph-rag-kit/marble-tests`.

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

12. **Loading, empty and error states** for every call a view makes,
    from its store (advice).

## State

- `pinia`: one setup store per screen, `defineStore('<screen>', () => {
… })` in `<screen>.store.ts`, returning every ref it holds; actions are
  async functions that call the API client. Components read it with
  `storeToRefs`. Tests use `setActivePinia(createPinia())`.
- `none`: Vue's refs, `computed` and composables only, and `pinia` fails
  lint. `<screen>.store.ts` holds a composable, `use<Screen>()`, with the
  screen's refs and async functions that call the API client.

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
