---
name: frontend-rules-vue
description: Rules for the Vue redesign app in apps/redesign-web, and which of them lint enforces. Use when writing, converting or reviewing code in apps/redesign-web while kit-install.json records redesignWeb.framework vue.
---

# Vue rules for apps/redesign-web

These rules hold in `apps/redesign-web` when `kit-install.json` records
`redesignWeb.framework` as `vue`. Everywhere else, the existing frontend
included, the code's own conventions hold.

They add to `vue-best-practices`, `vue-pinia-best-practices`,
`vue-router-best-practices` and `vue-testing-best-practices`. Inside
`apps/redesign-web` this skill wins where they differ:

- Their examples are mostly JavaScript, some in the Options API with
  runtime `defineProps`. Here every component is
  `<script setup lang="ts">` with type-based props and emits (rule 3):
  read their examples for the idea, not the syntax.
- Their examples call `fetch` from components and store actions, and inject
  an `apiClient` into composables. Here only the API client reaches the
  network (rule 1).
- They style with `<style scoped>`, `:style` and CSS. Here rule 8 replaces
  that.
- They suggest packages (`@vueuse/*`, virtual scrollers, MSW,
  `@pinia/testing`, `@testing-library/vue`) and global state through
  `createGlobalState`. Packages are a person's change: use what the app
  has, and report the need.
- `vue-best-practices` treats slots as optional. Here every component in
  `src/app/ui/` takes its content through `<slot>` (rule 9).
- `vue-best-practices` treats file length as a review signal. Here 200
  lines is a lint limit (rule 6).
- They keep tests in a `tests/` tree as `*.test.js`, and run them with
  `npm` scripts. Here specs sit beside what they test (rule 10), and the
  commands are under "Done when".

## Where code lives

| Path                                        | Holds                                                                                                                                                           |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/app/<screen>/`                         | One folder per approved screen, named by its key in `redesign/screens/decision.json`: `<Screen>View.vue`, child components, `<screen>.store.ts`, specs          |
| `src/app/ui/`                               | Reusable components that take content through `<slot>` (rule 9)                                                                                                 |
| `src/app/api/`                              | The typed API client, entered through `index.ts`. Written by `api-client`, never by hand (see "The API client")                                                 |
| `src/app/preview/`                          | The chat designs preview, served at `/preview/chat` when `REDESIGN_PREVIEW_CHAT` is true; not a screen. Written by `chat-preview`, never by hand                |
| `src/router/index.ts`                       | One lazy route per approved screen, at `/<screen>`, with `meta.title` so it shows in the navigation, before `...previewRoutes` (the chat designs preview, last) |
| `src/main.ts`                               | Plugins (Pinia, the router) and the one stylesheet import                                                                                                       |
| `src/redesign-env.ts`                       | Build-time settings, rewritten before every build and gitignored; read it                                                                                       |
| `src/app/App.vue` and the other shell files | The app shell, the team's to change: navigation, light/dark toggle, disclaimer banner                                                                           |

The layout is advice, except where a rule below names a lint id, and
except that `npx --no kit-tools ci` (`check-conversion`) fails a folder
of `src/app/` that is neither an approved screen nor `api`, `ui`,
`mock-api` or `preview`, and a converted screen without its entry file or route. The API
client's methods return Promises of the inventory's types, whatever the
transport (mock, REST or gRPC).

## Rules

`lint: <id>` means `npx nx run redesign-web:lint` fails on a violation;
`advice` means no tool checks it. The kit's lint block sets
`noInlineConfig` and turns `vue/comment-directive` off, so an
`eslint-disable` comment, in script or template, is ignored: fix the code.

1. **Views and stores reach the backend through the API client**, by
   importing `src/app/api/index.ts`. Only `src/app/api/` uses a transport.
   - An HTTP, realtime, Node network or gRPC package, VueUse's `useFetch`,
     `useWebSocket` and `useEventSource`, a generated stub (`*_pb`,
     `*_connect`, `*_connectquery`, `*ServiceClientPb`, `*.client`,
     `*.pb`), or a file inside `src/app/api/` other than its entry: lint:
     `no-restricted-imports`. The kit's block in `eslint.config.mjs` has
     the exact list.
   - The network globals (`fetch`, `XMLHttpRequest`, `WebSocket`,
     `EventSource`, `WebTransport`): lint: `no-restricted-globals`. A member
     with one of those names or `sendBeacon` on any object, a declaration
     or import with one of those names, `require()`, `import()` of a
     package and an `import('…')` type: lint: `no-restricted-syntax`. Name
     your own functions for what they do (`loadInvoices`): one called
     `fetch` fails lint.
   - Inside `src/app/api/`: no components or stores, no re-export of a
     transport or of `generated/`: lint: `no-restricted-syntax`.
   - When `src/app/api/` is missing, or lacks an endpoint a view needs,
     stop and report it. `npx --no kit-tools api-client` generates it
     from the inventory's types (see "The API client"); nobody writes it
     by hand.
2. **State follows `redesignWeb.state`** (see "State"). Other state
   libraries (Vuex, Vue Query, Redux and the like): lint:
   `no-restricted-imports`.
3. **`<script setup lang="ts">`**, with type-based `defineProps<…>()` and
   `defineEmits<…>()`: lint: `vue/block-lang`, lint:
   `vue/component-api-style`, lint: `vue/define-props-declaration` and
   lint: `vue/define-emits-declaration`. A component is a `.vue` file:
   `defineComponent` fails lint: `no-restricted-syntax`.
4. **TypeScript under `src/`**: the app is `.ts` and `.vue` files there;
   any other script, or code outside `src/`, fails lint:
   `no-restricted-syntax`.
5. **Every value is typed**, with `unknown` where the type is not known:
   lint: `no-restricted-syntax` (`any`) and lint: `no-warning-comments`
   (`@ts-expect-error`, `@ts-ignore`, `@ts-nocheck`, in any comment form).
6. **At most 200 lines per file** (a `.vue` file counts whole, template
   comments included), blank lines and script comments not counted: lint:
   `max-lines`. Specs and `src/app/api/` are exempt. A view that grows
   splits into child components and composables in its folder.
7. **Vue reactivity**: `ref`, `computed` and composables. This app does not
   install RxJS; a stream that needs it is a person's change: report the
   need (advice).
8. **Style with theme tokens as Tailwind classes** (`tailwind-v4-tokens`
   has the tokens).
   - A colour outside the theme, or any unknown class: lint:
     `better-tailwindcss/no-unknown-classes`; conflicting, duplicate or
     deprecated classes: lint: `better-tailwindcss/no-conflicting-classes`,
     lint: `better-tailwindcss/no-duplicate-classes`, lint:
     `better-tailwindcss/no-deprecated-classes`.
   - An arbitrary value (`[...]`, `(...)`): lint:
     `better-tailwindcss/no-restricted-classes`; in another binding: lint:
     `vue/no-restricted-syntax`; in a string in code: lint:
     `no-restricted-syntax`.
   - A `style` attribute: lint: `vue/no-static-inline-styles`; a `:style`
     binding: lint: `vue/no-restricted-v-bind`; `style` in an object
     `v-bind`: lint: `vue/no-restricted-syntax`; a `<style>` block: lint:
     `vue/no-restricted-block`; a stylesheet import outside `src/main.ts`,
     a CSS module included: lint: `no-restricted-imports`; writing
     `element.style` or a `style` in `h()`: lint: `no-restricted-syntax`.
   - Fonts, radii and shadows from the tokens: advice.
9. **Reusable components in `src/app/ui/` take content through `<slot>`**
   (named and scoped slots typed with `defineSlots`): lint:
   `graph-rag-kit/ui-projection`. A component with nothing to project (a
   spinner, an input) lives in the screen folder that uses it. They depend
   only on their props and slots (advice).
10. **A spec beside every unit**: each component, and each file with a
    function or a class (arrow functions included), has `<Name>.spec.ts`
    next to it, and the spec has a test with an assertion: lint:
    `graph-rag-kit/spec-file`. Entry points, `src/router/index.ts` and
    `src/testing/` helpers need none. Specs run on Vitest with Vue Test
    Utils; a stand-in replaces the API client. Each spec drives its unit
    through its public surface: every prop, emit and slot, and the
    loading, empty and error states it shows (advice).
11. **Loading, empty and error states** for every call a view makes, from
    its store (advice).
12. **Text, never raw HTML**: no `v-html`, no `:innerHTML`,
    `:outerHTML` or `:srcdoc`, no `innerHTML` or `insertAdjacentHTML` in
    code: answers carry what users typed. Lint: `vue/no-v-html`,
    `vue/no-restricted-v-bind`, `no-restricted-syntax`. The chat designs
    preview in `src/app/preview/` is the kit's and the only exception; never
    import from it (lint refuses it).

## The API client

`npx --no kit-tools api-client` writes `src/app/api/` from the endpoints
`redesign/screens/brief.json` names and their request and response shapes
in the inventory; `npx --no kit-tools ci` (`check-api-client`) fails when
a file there is edited, added or removed. Its `index.ts` exports:

- One view per screen of the brief, holding only the methods of that
  screen's endpoints: `checkAnInvoiceApi` for the screen
  `check-an-invoice`. Stores and composables call it. A screen's code
  imports only its own view, `ApiError` and types (`import type`), and
  nothing else in the app imports any of it: lint:
  `graph-rag-kit/screen-api`.
- `api`, the whole client the views call through; only specs use it.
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

In a spec, replace one method with `vi.spyOn(checkAnInvoiceApi,
'getInvoice').mockResolvedValue(invoice)`, and call `vi.restoreAllMocks()`
after each test; `createMockApi()` gives sample values to start from.

A method that is not in a screen's view means the brief does not name
its endpoint for that screen, or the inventory lacks the endpoint or its shapes (`api-client` lists the
endpoints it left out): stop and report it (rule 1).

## State

`redesignWeb.state` in `kit-install.json` is `pinia` or `none`:

- `pinia`: one setup store per screen, `defineStore('<screen>', () => { … })`
  in `<screen>.store.ts`; its actions call the API client. Store and
  component specs use `setActivePinia(createPinia())`, since
  `@pinia/testing` is not installed.
- `none`: Vue's refs, `computed` and composables only, and `pinia` fails
  lint. `<screen>.store.ts` holds a composable, `use<Screen>()`, with the
  screen's refs and async functions that call the API client.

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
