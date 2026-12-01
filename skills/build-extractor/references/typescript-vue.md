# Profile: TypeScript / Vue 3 and Nuxt

Read the shared contract in [README.md](README.md) first, especially
"Frontend URLs".

## 1. When this profile applies

- `vue` in `package.json`; Nuxt when `nuxt` is present or `nuxt.config.*`
  exists. `.vue` single-file components (SFCs).
- `detected`: `vue`, `vue_router`, `nuxt` major versions; `api_style`
  (`composition`, `options` or both); `file_routing` (`nuxt`, `vue-router`
  plugin, or none); `base_urls`.

## 2. Parser and runtime

| Package (npm)              | Licence | Use                                                                                |
| -------------------------- | ------- | ---------------------------------------------------------------------------------- |
| `@vue/compiler-sfc` 3.5.46 | MIT     | `parse()` an SFC into `script`, `scriptSetup`, `template` blocks with locations    |
| `ts-morph` 28.0.0          | MIT     | Type checker over `.ts` files and extracted script blocks (bundles TypeScript 6.0) |

Runtime: Node 24. Do not run `npm install`; match Vue, Nuxt and router APIs by
import specifier, and Nuxt auto-imports by name (see traps).

SFC handling:

1. `parse(source, { filename })` from `@vue/compiler-sfc`. Take
   `descriptor.script` and `descriptor.scriptSetup` content and their
   `loc.start.line`.
2. Add each as a virtual file `<path>.vue.ts` (or `.vue.js` without
   `lang="ts"`) to the ts-morph project. Keep a line offset map so `lines`
   point into the `.vue` file.
3. Resolve `import X from './X.vue'` to that virtual file: add a module
   resolution host, or rewrite the specifier in the virtual text and keep the
   offset map.
4. `<script setup>` top-level bindings are the component's members; the
   component symbol is the file name without extension (`CreditNoteForm`),
   path-qualified when two files share a name.

## 3. Entry points

Frontend routes:

- vue-router: arrays passed to `createRouter({ routes })`. Join nested
  `children` paths; strip the leading `/`. `component: () => import('./X.vue')`
  gives component `X` and `module` = the file path.
- Route guards: `beforeEnter` on a route (function names); global
  `router.beforeEach` guards go into every route's `guards` with their names.
- File-based routing (Nuxt `pages/`, or the file routing built into Vue Router
  5 via `vue-router/vite`, formerly `unplugin-vue-router`): `index.vue` is the
  folder path; `[id].vue` gives `:id`; `[...slug].vue` a catch-all; folders in
  parentheses `(group)` add nothing. Nuxt `[[id]]` is optional and gives two
  routes. Guards: `definePageMeta({ middleware: ['auth'] })` and global
  middleware files `middleware/*.global.ts`.

Backend entries (Nuxt server, Nitro):

- `server/api/**`: route `api/<path>`; `server/routes/**`: route `<path>`.
- A verb suffix in the file name sets the verb (`[id].get.ts`, `index.post.ts`);
  no suffix gives `ANY` unless the handler branches on `getMethod(event)` or
  `event.method` literals.
- `server/middleware/*` runs on every request: collect auth checks and add
  them to every endpoint's `auth`.
- `defineEventHandler` / `eventHandler` callback is the action;
  action symbol `<file path without extension>:default`.
- A Nuxt repo is fullstack: set `detected.fullstack = true` (see
  "Full-stack repos" in README.md).
- Types and parameters (README, "types and params") for Nuxt server
  routes: as in `typescript-node.md`, through the type checker. The
  response type is the handler's return type; the request type is the
  type argument of `readBody<T>()` or `readValidatedBody`. Path params come
  from the `[name]` file segments, query params from `getQuery<T>()`.

## 4. Call chain resolution

- Composition API: follow composables (`use*`) and Pinia store actions
  (`defineStore` with `actions` or setup-store functions) to the HTTP call.
  Stores and composables are intermediate symbols, not callers.
- Options API: `methods`, `created`, `mounted`, `watch` handlers; `this.x()`
  resolves to the component's own option or to a mixin when the mixin is
  imported in `mixins: [...]`.
- `provide`/`inject` of an API client: resolve when the `provide` key is a
  literal or symbol and exactly one `provide` exists.
- Template handlers (`@click="save"`) make the component a caller of `save`.
  Read the template AST only for event bindings to script members.
- Nuxt server handlers: follow calls like a Node backend
  ([typescript-node.md](typescript-node.md)).

## 5. Data access and flags

Nuxt server handlers: data access and flags as in
[typescript-node.md](typescript-node.md). `useRuntimeConfig().x` in server code
gives `config:runtimeConfig.x`.

## 6. Frontend

HTTP call sites:

- `$fetch(url, { method, baseURL })` and `$fetch.create({ baseURL })`
  instances (ofetch). Default `GET`.
- `useFetch(url, opts)` and `useLazyFetch`: the URL may be a string, a ref or
  a getter ``() => `...` ``; resolve the getter body.
- `useAsyncData(key, () => $fetch(...))`: the inner `$fetch` is the call; the
  key is not a URL.
- `axios` and `axios.create({ baseURL })`, `fetch`: as in the React profile.
- Base URL from `useRuntimeConfig().public.apiBase` gives `{apiBase}`;
  `import.meta.env.VITE_X` gives `{VITE_X}`. List `runtimeConfig` defaults
  from `nuxt.config` in `detected.base_urls`.
- Relative `/api/...` in a Nuxt repo targets its own `server/api` handlers.
- gRPC clients ([grpc.md](grpc.md)): a client from
  `createClient(InvoiceService, transport)`, often `provide`d by a plugin
  and `inject`ed in composables and stores, and TanStack Query options
  from `@connectrpc/connect-query-core`
  (`createQueryOptions(getInvoice, input, { transport })`). Resolve
  `inject` as for any API client; the plugin that builds the transport is
  configuration.
- `service_symbol`: the composable, store action or method containing the
  call. `callers`: SFC components reaching it.

## 7. Known traps

- Nuxt auto-imports `$fetch`, `useFetch`, `useRuntimeConfig`, composables in
  `composables/` and stores without import statements. Treat these names as
  Nuxt APIs when unbound, and resolve `composables/` and `utils/` exports by
  name.
- A `.vue` file can have both `<script>` and `<script setup>`; both are one component.
- `<script setup lang="ts" generic="T">` and `defineProps<...>()` macros are
  compile-time only; ignore them.
- `.vue` files with `<script src="./x.ts">`: read the external file.
- Line numbers: add the block's start line minus one to every virtual-file line.
- Nuxt layers (`extends: ['../base']`) add pages and server routes from
  another folder; follow them if inside the repo, else record in `detected`.

## 8. Test fixtures

| Fixture                                                                                                               | Expected fragment                                                                          |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| SFC `<script setup lang="ts">` calling `api.getInvoice(id)` -> axios instance `baseURL: import.meta.env.VITE_API_URL` | `GET {VITE_API_URL}/api/invoices/{id}`, caller `InvoiceView`, lines inside the `.vue` file |
| Options API component, `methods.save()` -> `this.$http.post(...)` (global property)                                   | call found, or `resolved: false` when the base is unknown                                  |
| Pinia store action `issueCreditNote` used by two SFCs                                                                 | one call, two callers                                                                      |
| `createRouter` with nested `invoices` and `:id/credit`                                                                | route `invoices/:id/credit`                                                                |
| Nuxt `pages/invoices/[id]/index.vue` with `definePageMeta({ middleware: 'auth' })`                                    | route `invoices/:id`, guards `["auth"]`                                                    |
| Nuxt `server/api/invoices/[id].get.ts`                                                                                | endpoint `GET api/invoices/{id}`                                                           |
| ``useFetch(() => `/api/invoices/${route.params.id}`)``                                                                | `GET api/invoices/{id}`                                                                    |
| `$fetch(endpoints[kind])` with a runtime map                                                                          | `resolved: false`                                                                          |
| Pinia store calling an injected Connect client's `getInvoice` and axios `post('/api/auth/login')`                     | `GRPC invoicing.v1.InvoiceService/GetInvoice` and `POST api/auth/login`                    |

## 9. Done when

- [ ] Every fixture passes and the output validates against the schema.
- [ ] Lines inside `.vue` files are correct (spot-check three).
- [ ] Nuxt server handlers appear as endpoints and `detected.fullstack` is set.
- [ ] Auto-imported APIs are recognised without `node_modules`.
- [ ] Every generated gRPC client method call is a `GRPC` call named from
      the generated code, or `resolved: false`.
