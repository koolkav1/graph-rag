# Profile: TypeScript / Angular

Read the shared contract in [README.md](README.md) first, especially
"Frontend URLs".

## 1. When this profile applies

- `angular.json` or `project.json` with `@angular/build` / `@angular-devkit`
  executors, and `@angular/core` in `package.json`.
- `detected`: `angular` major version (from the `@angular/core` range in
  `package.json`, or the lock file when present), `standalone` (bootstrap via
  `bootstrapApplication`) or `ngmodule`, `base_urls` per environment file,
  `base_url_interceptor` when an interceptor rewrites `req.url`,
  `grpc_transports` when generated gRPC clients are used.

## 2. Parser and runtime

| Package (npm)     | Licence | Use                                           |
| ----------------- | ------- | --------------------------------------------- |
| `ts-morph` 28.0.0 | MIT     | Project, type checker; bundles TypeScript 6.0 |

Runtime: Node 24. Do not use `typescript@7` directly: its package exposes only
`unstable/*` APIs, not the classic compiler API. If you need the raw API, pin
`typescript@~6.0`.

Load each app's `tsconfig.app.json` (or `tsconfig.json`) with
`new Project({ tsConfigFilePath, skipAddingFilesFromTsConfig: false })`. Do not
run `npm install`. Without `node_modules`, Angular types are unresolved, so
identify framework APIs by their import: follow an identifier to its import
declaration and compare module specifier and exported name
(`HttpClient` from `@angular/common/http`). Repo code resolves normally,
including `paths` aliases.

Templates (`.html`) are only needed for `callers` through template event
bindings; parse them with `@angular/compiler`'s `parseTemplate` (MIT) only if
a fixture needs it (unverified that its API is stable across majors).

## 3. Entry points

Routes:

- Find `Routes`-typed arrays and arrays passed to `provideRouter`,
  `RouterModule.forRoot`, `RouterModule.forChild`.
- Join `path` with every parent `path`. Empty paths add nothing.
- `component`: the class name. `loadComponent: () => import('./x').then(m => m.X)`:
  resolve the import and record `X`; `module`: the imported file path.
- `loadChildren`: resolve to the child `Routes` array (`then(m => m.ROUTES)`)
  or the child `NgModule` and recurse, carrying the prefix. `module` is the
  NgModule name or the routes file path.
- `guards`: names from `canActivate`, `canActivateChild`, `canMatch`,
  `canDeactivate`, `canLoad`, parents included. Functional guards
  (`CanActivateFn` consts) and class guards both give their symbol name.
  Inline arrow guards: `<routes file>:inline@<line>`.
- `redirectTo` routes: record with `component: null`.

Backend entry points: none. If the repo also has a server (`server.ts` with
Express under SSR), apply [typescript-node.md](typescript-node.md) to it.

## 4. Call chain resolution

Used for `callers` and wrapper tracing.

- HttpClient instance: a constructor parameter typed `HttpClient`, a field
  initialised with `inject(HttpClient)`, or a class extending a repo base
  service that holds one.
- Service instances: constructor parameters and `inject(Service)`. Resolve
  `InjectionToken` providers (`{ provide: T, useClass: X }`, `useFactory`,
  `useExisting`) from `providers` arrays and `providedIn`. Several providers
  for one token: unresolved.
- Components: classes with `@Component`. Walk from each component's methods
  (and `ngOnInit`, signal `effect`, `computed`, `resource` loaders) through
  services and NgRx/SignalStore methods to the HTTP call.
- RxJS: follow function references passed to `pipe` operators
  (`switchMap(id => this.api.getInvoice(id))`).

## 5. Data access and flags

No database access. Frontend entries have no `flags` field. Optionally list
literal feature-flag keys checked in guards or components as
`detected.feature_flags` (`feature:<key>`), sorted.

## 6. Frontend

HTTP call sites:

- `http.get|post|put|patch|delete|head|options(url, ...)`: verb from the
  method. `http.request('POST', url)` or `new HttpRequest('POST', url, ...)`:
  verb from the literal; non-literal verb gives `UNKNOWN` and `resolved: false`.
- `httpResource(() => url)` and `httpResource(() => ({ url, method }))`:
  default verb `GET`; also `httpResource.text`, `.blob`, `.arrayBuffer`. The
  reactive function body may return `undefined` on some branches; use the
  branch that returns a URL. Several URL branches give several calls.
- `fetch(url, { method })` in Angular code: treat like the React profile.
- Generated clients (OpenAPI generator output under a folder such as
  `api/` or `generated/`): process them like any wrapper. The `basePath`
  property becomes `{basePath}`.
- gRPC clients (README, "gRPC"): a client is usually provided once,
  `{ provide: INVOICE_CLIENT, useFactory: () => createClient(InvoiceService, inject(TRANSPORT)) }`
  or a service field `new InvoiceServiceClient(environment.grpcUrl)`, and
  wrapped by a repo service (`InvoiceApiService.getInvoice` calling
  `this.client.getInvoice({ id })`). Resolve the token through `providers`
  like any `InjectionToken`; the call is `GRPC` with the wrapper method as
  `service_symbol`. Observables over the call (`from(this.client.getInvoice(...))`)
  change nothing. The transport provider and its interceptors are
  configuration.

URL resolution: follow the README rules. Angular specifics:

- `environment` imports resolve to `src/environments/environment.ts`; the
  build swaps files with `fileReplacements`, so keep `{apiUrl}` and list the
  value of every environment file in `detected.base_urls`.
- `InjectionToken<string>` base URLs (`inject(API_BASE_URL)`) become
  `{API_BASE_URL}`.
- `service_symbol`: the service method containing the call
  (`InvoiceApiService.getInvoice`).
- `callers`: components whose methods, lifecycle hooks or template bindings
  reach the service method.

## 7. Known traps

- Standalone and NgModule apps can be mixed in one repo; scan both forms.
- Several apps in one workspace (`projects/*`, Nx `apps/*`): emit routes and
  calls for every app; prefix nothing, but record app names in `detected.apps`.
- `inject()` can appear in field initialisers, constructors, factory functions
  and functional guards or interceptors.
- `HttpClient` calls hidden in an `HttpInterceptor` (token refresh) are not
  feature calls; record them with `callers: []`.
- Route `path: '**'` is a catch-all; record it as `**`.
- `withComponentInputBinding()` route params arrive as inputs, not through
  `ActivatedRoute`; this does not change the route path.
- Template-only usage of a service method (`(click)="api.save()"` on a public
  field) is a caller even though no `.ts` method calls it.

## 8. Test fixtures

| Fixture                                                                                                        | Expected fragment                                                                              |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `inject(HttpClient)`, ``base = `${environment.apiUrl}/api/invoices` ``, ``get(`${this.base}/${id}`)``          | `GET {apiUrl}/api/invoices/{id}`, `resolved: true`                                             |
| Constructor-injected `HttpClient`, `post(this.base + '/' + id + '/credit-notes', body)`                        | `POST {apiUrl}/api/invoices/{id}/credit-notes`                                                 |
| ``httpResource(() => `/api/invoices/${this.id()}`)`` in a component                                            | `GET api/invoices/{id}`, `service_symbol` = component member                                   |
| Wrapper `ApiService.get<T>(path)` called from two services                                                     | two calls, one per call site, verb `GET`                                                       |
| URL from `this.links[kind]` map                                                                                | `resolved: false`, known text kept                                                             |
| `provideRouter([{ path: 'invoices', children: [{ path: ':id/credit', component: CreditNoteComponent }] }])`    | route `invoices/:id/credit`                                                                    |
| `loadChildren: () => import('./invoices/routes').then(m => m.ROUTES)`                                          | child paths prefixed, `module` = routes file                                                   |
| Functional guard `authGuard` on parent, class guard on child                                                   | child guards `["authGuard", "<ClassGuard>"]`                                                   |
| NgModule app with `RouterModule.forChild` in a lazy module                                                     | routes found, `module` = NgModule name                                                         |
| Component -> store -> service -> `http.get`                                                                    | component listed in `callers`                                                                  |
| `InvoiceApiService` wrapping a Connect client from an `InjectionToken`; `AuthService` posting `api/auth/login` | `GRPC invoicing.v1.InvoiceService/GetInvoice` and `POST api/auth/login`, both `resolved: true` |

## 9. Done when

- [ ] Every fixture passes and the output validates against the schema.
- [ ] Every `HttpClient`, `httpResource` and `fetch` site appears once, or
      is replaced by its wrapper call sites.
- [ ] Every generated gRPC client method call is a `GRPC` call named from
      the generated code, or `resolved: false`.
- [ ] No URL is invented: unknown parts are `{name}` or `resolved: false`.
- [ ] Lazy routes are expanded with their full prefix.
- [ ] `node_modules` was not installed.
