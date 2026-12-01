# Profile: TypeScript / React and Next.js

Read the shared contract in [README.md](README.md) first, especially
"Frontend URLs".

## 1. When this profile applies

- `react` in `package.json` dependencies. Next.js when `next` is present or
  `next.config.*` exists. React Router when `react-router` or
  `react-router-dom` is present; TanStack Router when `@tanstack/react-router`.
- `detected`: `react`, `next`, `react_router` or `tanstack_router` major
  versions from `package.json`; `next_routers`: `["app"]`, `["pages"]` or both;
  `http_libraries` seen (`fetch`, `axios`, `@tanstack/react-query`, `swr`,
  generated clients); `base_urls`.

## 2. Parser and runtime

| Package (npm)     | Licence | Use                                               |
| ----------------- | ------- | ------------------------------------------------- |
| `ts-morph` 28.0.0 | MIT     | Project and type checker (bundles TypeScript 6.0) |

Runtime: Node 24. Do not use the `typescript@7` package API (only `unstable/*`
exports). Plain `.js`/`.jsx` repos: load with `allowJs: true` and `jsx:
preserve`. Do not run `npm install`; identify library APIs by import
specifier and exported name.

## 3. Entry points

A Next.js repo has both frontend and backend content. Fill `routes` and
`http_calls` and also `endpoints`. The `join` tool reads endpoints and calls
from every repo whatever its role, so fill both halves and record
`detected.fullstack = true`.

Backend entries (Next.js):

- App Router route handlers: `app/**/route.ts|js` exporting `GET`, `POST`,
  `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS`. Route = folder path.
- Pages Router API routes: `pages/api/**` default export. Verb from
  `req.method === 'POST'` comparisons or a `switch (req.method)`; one endpoint
  per literal verb; no comparison gives `ANY`.
- Server actions: exported async functions in files starting with
  `'use server'`, and inline functions with a `'use server'` directive. Verb
  `ACTION`, route `_action/<module path without extension>/<export name>`.
  Inline actions use `<enclosing component>:<function name>`.
- Proxy (`proxy.ts`, formerly `middleware.ts` before Next.js 16): not an
  endpoint. Read its `config.matcher` and auth checks; add the auth names to
  `auth` of every endpoint whose route the matcher covers.

Route path from folders, for routes and endpoints alike:

- `[id]` gives `{id}` (endpoints) or `:id` (routes); `[...slug]` gives
  `{*slug}`; `[[...slug]]` gives two entries, with and without.
- Drop route groups `(group)`, parallel slots `@slot` and private folders
  `_x`. Skip intercepting routes `(.)x`, `(..)x` as routes, but keep their
  component in `detected.intercepting_routes`.
- `basePath` in `next.config.*` prefixes everything; `i18n` locales do not.

Frontend routes:

- App Router: each `page.tsx` is a route; `component` is its default export
  name. Pages Router: each file in `pages/` except `_app`, `_document`, `api/`.
- React Router: `createBrowserRouter([...])`, `<Route path element>` JSX trees,
  `routes.ts` with `route("invoices/:id", "./routes/invoice.tsx")`, `index()`,
  `layout()`, `prefix()`. Nested paths join. `lazy` resolves to its module.
- TanStack Router: `createFileRoute('/invoices/$id')`; `$id` gives `:id`.
- `guards`: `loader`/`beforeLoad` functions that redirect, and wrapper
  elements listed in the rules file's `frontend_guards`.
- Types and parameters (README, "types and params") for Next.js route
  handlers and server actions: as in `typescript-node.md`, through the type
  checker. A route handler's response type is the argument of
  `NextResponse.json<T>()` or `Response.json()` when the checker can name
  it, else `{ "unresolved": "..." }`; its request type is what the body is
  parsed or asserted to. Path params come from the `[name]` folders.

## 4. Call chain resolution

- Components: functions or arrow consts with a capitalised name returning JSX,
  plus `React.memo`/`forwardRef` wrappers (record the inner name).
- Hooks (`use*`) and stores (Zustand, Redux thunks, RTK `createAsyncThunk`) are
  intermediate symbols, never callers.
- TanStack Query: `useQuery({ queryFn })`, `useMutation({ mutationFn })`,
  `queryOptions(...)`: follow the function reference to the HTTP call.
- SWR: `useSWR(key, fetcher)`: the key is the URL when the fetcher passes it
  to `fetch`; trace that.
- Route handlers and server actions: follow calls like any Node backend
  ([typescript-node.md](typescript-node.md) section 4 and 5 for data access).
- Props-passed callbacks (`onSave={save}`) resolve when the prop is a direct
  reference; otherwise unresolved.

## 5. Data access and flags

Route handlers and server actions: apply the data-access and flag rules of
[typescript-node.md](typescript-node.md) (Prisma, Drizzle, TypeORM, `pg`).
`process.env.X` reads give `config:X`.

## 6. Frontend

HTTP call sites:

- `fetch(url, { method })`; default `GET`. `new Request(url, init)`.
- `axios.get|post|...`, `axios({ method, url })`, and instances from
  `axios.create({ baseURL })`: `baseURL` becomes the leading part.
- `ky`, `ofetch`: same shape as axios.
- Generated clients (orval, `@hey-api/openapi-ts`, openapi-generator): the
  generated function holds the literal path; process it as a wrapper.
- Server actions called from client components: emit an `http_calls` entry
  with verb `ACTION` and the same `_action/...` route, so the join can match.
- gRPC clients (README, "gRPC"): `createClient(InvoiceService, transport)`
  in a module or a hook, and Connect-Query hooks whose first argument names
  the generated method (`useQuery(getInvoice, { id })`,
  `useMutation(createInvoice)`). `TransportProvider` and the transport factory are
  configuration. In Next.js, server components and route handlers calling a
  gRPC backend are calls too; their `callers` follow the same rules.
- Server components that `fetch` their own route handlers: normal calls.

URL rules: README. React specifics: `import.meta.env.VITE_*` and
`process.env.NEXT_PUBLIC_*` bases become `{VITE_X}` / `{NEXT_PUBLIC_X}`.
Relative URLs in a Next.js repo target its own route handlers.
`service_symbol` is the function containing the call; `callers` are the
components that reach it.

## 7. Known traps

- `'use client'` / `'use server'` directives must be the first statement.
- `[[...slug]]` optional catch-all yields two routes; `[...slug]` yields one.
- `export const GET = handler` and `export { handler as GET }` both define handlers.
- Server actions passed as props to client components; the caller is the
  component that receives and calls the prop.
- `next.config` `rewrites` can map frontend URLs to other hosts; record them in
  `detected.rewrites` and do not rewrite `url_pattern`.
- Monorepos (`apps/web`, `packages/api-client`): load all relevant tsconfigs.

## 8. Test fixtures

| Fixture                                                                                                          | Expected fragment                                                       |
| ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `app/api/invoices/[id]/route.ts` exporting `GET`, `DELETE`                                                       | endpoints `GET api/invoices/{id}`, `DELETE api/invoices/{id}`           |
| `pages/api/invoices.ts` with `if (req.method === 'POST')`                                                        | `POST api/invoices`                                                     |
| `actions.ts` with `'use server'` exporting `issueCreditNote`                                                     | endpoint `ACTION _action/app/invoices/actions/issueCreditNote`          |
| Client component calling that action                                                                             | `http_calls` entry, verb `ACTION`, same route                           |
| `app/(billing)/invoices/[id]/page.tsx`                                                                           | route `invoices/:id`                                                    |
| `createBrowserRouter` with nested `invoices` / `:id/credit`                                                      | route `invoices/:id/credit`, component name                             |
| `useQuery({ queryFn: () => api.getInvoice(id) })` -> axios instance with `baseURL: import.meta.env.VITE_API_URL` | `GET {VITE_API_URL}/api/invoices/{id}`, caller = component              |
| ``fetch(`/api/${resource}`)`` with `resource` from props                                                         | `resolved: false`                                                       |
| Generated client function used by two components                                                                 | one call per call site of the wrapper                                   |
| `useQuery(getInvoice, { id })` beside an axios `POST /api/auth/login`                                            | `GRPC invoicing.v1.InvoiceService/GetInvoice` and `POST api/auth/login` |

## 9. Done when

- [ ] Every fixture passes and the output validates against the schema.
- [ ] Route handlers, API routes and server actions appear as endpoints.
- [ ] `detected.fullstack` is set for Next.js repos with both halves.
- [ ] Components, never hooks, appear in `callers`.
- [ ] Every generated gRPC client method call, Connect-Query hooks included,
      is a `GRPC` call named from the generated code, or `resolved: false`.
- [ ] `node_modules` was not installed.
