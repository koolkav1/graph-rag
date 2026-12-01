# Profile: TypeScript / SvelteKit

Read the shared contract in [README.md](README.md) first, especially
"Frontend URLs".

## 1. When this profile applies

- `@sveltejs/kit` in `package.json`, `svelte.config.js`, and a `src/routes`
  folder. Plain Svelte without Kit: routes come from the router library in use
  (record it in `detected.router`); HTTP rules below still apply.
- `detected`: `svelte` and `sveltekit` major versions, `remote_functions`
  (true when `experimental.remoteFunctions` is set), `base_urls`,
  `paths_base` (from `kit.paths.base`).

## 2. Parser and runtime

| Package (npm)       | Licence | Use                                                                                      |
| ------------------- | ------- | ---------------------------------------------------------------------------------------- |
| `svelte` 5.59.2     | MIT     | `parse(source, { modern: true })` from `svelte/compiler`: script blocks and template AST |
| `ts-morph` 28.0.0   | MIT     | Type checker over `.ts`/`.js` files and extracted script blocks (bundles TypeScript 6.0) |
| `svelte2tsx` 0.7.63 | MIT     | Optional: whole-component TSX with source maps, when you need template expressions typed |

Runtime: Node 24. Do not run `npm install`. `$app/*`, `$env/*` and `$lib`
are Kit aliases: map `$lib` to `src/lib` (or `kit.alias` entries) and treat
`$app/*` and `$env/*` imports as framework APIs.

Components: take `instance` and `module` script content from the parse result,
add it to ts-morph as a virtual `<path>.svelte.ts` file, and keep a line
offset map (as in the Vue profile). The component symbol is the file name
without extension, path-qualified for duplicates; for route files use the route
(`routes/invoices/[id]/+page`).

## 3. Entry points

Route path from `src/routes` folders: `[id]` gives `{id}` (endpoints) or `:id`
(routes); `[...rest]` gives `{*rest}`; `[[lang]]` is optional and gives two
entries; matchers `[id=integer]` give `{id}`; groups `(app)` add nothing.
Prefix with `kit.paths.base`.

Frontend routes: every `+page.svelte`. `component` is the route file symbol.
`guards`: names of functions in `+layout.server.ts`/`+page.server.ts`/`+layout.ts`
`load` that `redirect()` or `error(401|403)`, and the `handle` hook in
`src/hooks.server.ts` when it checks auth (name `hooks.server:handle`).

Backend entries:

- `+server.ts|js`: each exported `GET`, `POST`, `PUT`, `PATCH`, `DELETE`,
  `OPTIONS`, `HEAD`, `QUERY` is an endpoint. `fallback` gives `ANY`.
- `+page.server.ts` `load`: verb `GET`, route = page route, action symbol
  `<route file>:load`. It runs for page navigation, so entry_class comes from
  the rules file (usually `ui`).
- Form actions: `export const actions = { default, create }` in
  `+page.server.ts`. Verb `POST`; route = page route; named actions add
  `?/name` (`invoices/{id}?/create`). The join treats `?/name` as a final
  path segment, so each named action links to its own form.
- Remote functions (experimental, Kit 2.27+): exports of `*.remote.ts` files
  wrapped in `query`, `command`, `form` or `prerender` from `$app/server`.
  Verb `ACTION`, route `_action/<module path>/<export>`.
- `src/hooks.server.ts` `handle`: not an endpoint. Its auth checks apply to
  the routes it covers; when it branches on `event.url.pathname.startsWith`
  literals, apply only to those prefixes.
- A Kit repo is fullstack: set `detected.fullstack = true`.
- Types and parameters (README, "types and params") for `+server.ts`
  handlers and form actions: as in `typescript-node.md`, through the type
  checker. The response type is the argument of `json()` when the checker
  can name it; the request type is what `request.json()` is asserted or
  parsed to, else `{ "unresolved": "..." }`. Path params come from the
  `[name]` folders.

## 4. Call chain resolution

- `load` in `+page.ts` runs on server and client; `+page.server.ts` only on
  the server. Both are the source of most HTTP calls.
- Follow imports into `$lib` modules, `.svelte.ts` rune modules (classes with
  `$state` fields) and stores.
- Component event handlers (`onclick={save}`) make the component a caller of
  `save`; read the template AST only for handler references.
- Server code: data access follows [typescript-node.md](typescript-node.md).

## 5. Data access and flags

Server modules (`+server.ts`, `+page.server.ts`, `$lib/server/**`): data
access as in [typescript-node.md](typescript-node.md). `$env/static/private`
and `$env/dynamic/private` reads give `config:<NAME>`; public ones too.

## 6. Frontend

HTTP call sites:

- `fetch` inside `load` uses the `fetch` passed in the event argument; treat
  it like global `fetch`. Relative URLs target the repo's own `+server`
  routes.
- `fetch` in components and `$lib` modules; `axios` and generated clients as
  in the React profile.
- `<form method="POST" action="?/create">` in `+page.svelte`: emit a `POST`
  call to `<page route>?/create` (no `action` attribute: the page route).
  `use:enhance` does not change this.
- Remote function calls from components: verb `ACTION`, same `_action/...`
  route as the endpoint.
- Base URLs: `PUBLIC_API_URL` from `$env/static/public` gives `{PUBLIC_API_URL}`.
- gRPC clients ([grpc.md](grpc.md)): `createClient(InvoiceService, transport)`
  in a `$lib` module, called from `load` or components. Calls from
  `+page.server.ts` to a gRPC backend are calls too. The transport module is
  configuration.
- `service_symbol`: the function containing the call (`load`, a `$lib`
  function). `callers`: components or route files reaching it. A `+page.ts`
  `load` lists its own `+page.svelte` as caller.

## 7. Known traps

- `+page.ts` and `+page.server.ts` can both exist; both run.
- `+layout` load functions run for every child route; their calls have each
  child page as a caller only if you can enumerate them; else the layout file.
- Content negotiation: `GET`/`POST` with both `+page` and `+server` in one
  folder go to the page for HTML requests. Emit both.
- Svelte 4 syntax (`export let`, `on:click`) and Svelte 5 runes coexist in
  mixed repos; handle both handler forms.
- Line numbers in `.svelte` files need the script block offset.

## 8. Test fixtures

| Fixture                                                                                                                       | Expected fragment                                                       |
| ----------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `routes/api/invoices/[id]/+server.ts` exporting `GET`, `DELETE`                                                               | endpoints `GET api/invoices/{id}`, `DELETE api/invoices/{id}`           |
| `routes/invoices/[id]/+page.server.ts` with `actions = { credit }`                                                            | endpoint `POST invoices/{id}?/credit`                                   |
| Matching `<form method="POST" action="?/credit">`                                                                             | `http_calls` `POST invoices/{id}?/credit`                               |
| `routes/invoices/[id]/+page.ts` `load` calling ``fetch(`${PUBLIC_API_URL}/api/invoices/${params.id}`)``                       | `GET {PUBLIC_API_URL}/api/invoices/{id}`, caller the page               |
| `routes/(app)/invoices/+page.svelte`                                                                                          | route `invoices`                                                        |
| `invoices.remote.ts` exporting `getInvoice = query(...)`                                                                      | endpoint `ACTION _action/src/lib/invoices.remote/getInvoice`            |
| `hooks.server.ts` `handle` redirecting when no session under `/invoices`                                                      | `guards` on `invoices/*` routes include `hooks.server:handle`           |
| `fetch(urls[kind])`                                                                                                           | `resolved: false`                                                       |
| `$lib/invoices.ts` calling a Connect client's `getInvoice` from `load`, beside `fetch('/api/auth/login', { method: 'POST' })` | `GRPC invoicing.v1.InvoiceService/GetInvoice` and `POST api/auth/login` |

## 9. Done when

- [ ] Every fixture passes and the output validates against the schema.
- [ ] `+server` handlers, server `load`, form actions and remote functions
      appear as endpoints.
- [ ] Lines inside `.svelte` files are correct (spot-check three).
- [ ] `detected.fullstack` is set.
- [ ] Every generated gRPC client method call is a `GRPC` call named from
      the generated code, or `resolved: false`.
