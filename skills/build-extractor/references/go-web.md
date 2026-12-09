# Profile: Go web (net/http, chi, gin, echo)

Read the shared contract in [README.md](README.md) first.

## 1. When this profile applies

- `go.mod` present, with `github.com/go-chi/chi/v5`, `github.com/gin-gonic/gin`,
  `github.com/labstack/echo/v4` or `/v5`, or `net/http` handler registration
  in `main` packages.
- `detected`: `language: "go"`, `go` version from `go.mod`, routers with
  module paths and versions, `restore: true` when modules were downloaded,
  `packages_failed` with the first error.

## 2. Parser and runtime

| Module                                                           | Licence      | Use                                                     |
| ---------------------------------------------------------------- | ------------ | ------------------------------------------------------- |
| `golang.org/x/tools/go/packages` (x/tools v0.53.0)               | BSD-3-Clause | Load packages with syntax and type info                 |
| standard library `go/types`, `go/ast`, `go/constant`             | BSD-3-Clause | Types, constant folding                                 |
| `golang.org/x/tools/go/ssa` and `go/callgraph/vta` (same module) | BSD-3-Clause | Interface call resolution                               |
| `github.com/pganalyze/pg_query_go/v6` v6.2.5 (optional)          | BSD-3-Clause | Parse Postgres SQL strings (needs cgo and a C compiler) |

Runtime: the Go toolchain named by `go.mod` (or newer) on Linux.

Load with `packages.Load(cfg, "./...")` and mode `NeedName | NeedFiles |
NeedSyntax | NeedTypes | NeedTypesInfo | NeedImports | NeedDeps`. This runs
`go list`, which needs the module cache: a module download is unavoidable for
type information. Use `vendor/` when present (`-mod=vendor`); otherwise run
`go mod download` (no build) and set `detected.restore = true`. Set
`GOFLAGS=-mod=readonly` so `go.mod` and `go.sum` are never changed. Never run
`go build`, `go generate` or `go test` on the app.

## 3. Entry points

Find registration calls by resolving the callee's `types.Func` and comparing
package path and name, never by receiver variable name.

- `net/http`: `mux.HandleFunc(pattern, h)`, `mux.Handle(pattern, h)`,
  `http.HandleFunc`. Go 1.22+ patterns: `"GET /invoices/{id}"` gives the verb
  and route; `{path...}` gives `{*path}`; a pattern without a method gives
  `ANY` (`GET` also matches `HEAD`; do not add a `HEAD` endpoint).
  `http.StripPrefix("/api", h)` and sub-muxes mounted at a prefix add it.
- chi: `r.Get|Post|Put|Patch|Delete|Head|Options(path, h)`,
  `r.Method("GET", path, h)`, `r.Handle`/`HandleFunc` (`ANY`), `r.Route(prefix,
func(r chi.Router) {...})`, `r.Mount(prefix, sub)`, `r.Group(...)`,
  `r.With(mw).Get(...)`. `{id:[0-9]+}` gives `{id}`; `*` gives `{*path}`.
- gin: `engine.GET|POST|...(path, ...h)`, `Any` (`ANY`), `Handle("GET", ...)`,
  `engine.Group(prefix, mw...)`. `:id` gives `{id}`; `*path` gives `{*path}`.
- echo: `e.GET|POST|...(path, h, mw...)`, `e.Any`, `e.Match([]string{...})`,
  `e.Group(prefix, mw...)`. Same parameter rules as gin.
- Track router values through variables, function parameters and return
  values (route setup split across `func RegisterInvoiceRoutes(r chi.Router)`).
  Carry a prefix and middleware stack per router value.
- Handler symbol: `package.Func` or `package.Type.Method` (method values like
  `h.GetInvoice`). Closures: `<enclosing>[VERB route]`. Handler factories
  (`func getInvoice(svc Service) http.HandlerFunc { return func(...) {...} }`):
  the action symbol is the factory; follow calls inside the returned closure.
- `auth`: middleware in the stack (`r.Use`, `With`, group middleware, extra
  handler arguments): record the literal role arguments or else the
  middleware function name.
- Types: request type from `json.NewDecoder(r.Body).Decode(&x)`,
  `c.ShouldBindJSON(&x)`, `c.Bind(&x)`; response type from the value passed
  to `json.NewEncoder(w).Encode(v)`, `c.JSON(code, v)`.
- Non-HTTP: `github.com/robfig/cron/v3` `AddFunc(spec, f)` (`JOB`);
  Kafka/NATS/AMQP subscription calls with a literal topic and a function
  handler (`MESSAGE <broker>/<topic>`); gRPC
  `invoicingv1.RegisterInvoiceServiceServer(s, impl)` and Connect-Go
  `invoicingv1connect.RegisterInvoiceServiceHandler(server, impl)` (v2;
  v1 `NewInvoiceServiceHandler(impl)`): one `GRPC` endpoint per method of
  the service interface `impl` implements. Route ([grpc.md](grpc.md)) from
  the generated constant `InvoiceService_GetInvoice_FullMethodName`
  (grpc-go 1.85.0) or `InvoiceServiceGetInvoiceProcedure` (connect-go
  2.0.2), leading slash dropped, or from the `.proto` when the generated
  files are not committed.
- Types and parameters (README, "types and params"): struct fields through
  `go/types`, named by their `json:"..."` tags (`-` drops a field,
  `omitempty` makes it not required, no tag keeps the Go name); pointer
  fields add `"null"`; `time.Time` is `string` with `format: date-time`;
  embedded structs promote their fields. Params: route parameters from the
  router (`{id}`, `:id`), and query and header reads with a literal name
  (`r.URL.Query().Get("from")`, `c.Query("from")`) as `string`.

## 4. Call chain resolution

- Static calls: `types.Info.Uses` on the call's function identifier.
- Interface method calls: build SSA (`ssautil.AllPackages`, then `Build`) and
  use `vta.CallGraph` seeded with `cha.CallGraph`. Keep a callee only when it
  is a repo function; more than one repo callee for one site: unresolved.
- Wire or fx dependency injection: resolve providers (`wire.Bind`,
  `fx.Provide(NewX)`) to the concrete type when exactly one binds the
  interface.
- Goroutines and deferred calls are still calls. Calls through function values
  stored in maps: unresolved.

## 5. Data access and flags

- `database/sql`, `sqlx`, `pgx`: fold the query string with `go/constant`
  (`types.Info.Types[expr].Value`); parse it with the matching SQL profile
  (`pg_query_go` for Postgres, or emit the text for the SQL tool). Non-constant
  parts: dynamic SQL.
- sqlc: generated `*.sql.go` files hold `const getInvoice = "-- name: ..."`;
  fold them like any constant.
- GORM: table from `TableName()` methods, else snake_case plural of the type
  name (`InvoiceLine` gives `invoice_lines`; record the naming strategy if
  configured). `First`, `Find`, `Where` read; `Create`, `Save`, `Updates`,
  `Delete` write; `Raw`/`Exec` parse the SQL.
- Flags: `os.Getenv("X")`, `os.LookupEnv` give `config:X`; `viper.GetString("a.b")`
  gives `config:a.b`; feature-flag SDK checks with literal keys give
  `feature:<key>`.

Database and runtime (README, "database and runtime"):

- `database`: migration files for golang-migrate (`*.up.sql`), goose or
  Atlas, and sqlc's `schema.sql`, parse with the SQL profile in the tool's
  order. GORM models are a fallback: the `column`, `type`, `not null`,
  `default`, `primaryKey` and `index` keys of `gorm:"..."` tags; a column
  whose type the tag does not state has `type: { "unresolved": "<reason>" }`.
- `driver`: the module the code imports for `sql.Open` or a pool
  (`github.com/jackc/pgx/v5`, `github.com/microsoft/go-mssqldb`,
  `github.com/lib/pq`), version from its `require` line in `go.mod`.
- `settings`: `os.Getenv("INVOICING_DB_CONNECTION")`,
  `viper.GetString("db.dsn")`, and `envconfig:"..."` or `env:"..."` struct
  tags, cited at the read or the tag.
- `sign_in`: `sql.Open("azuresql", ...)` with go-mssqldb's `azuread`
  package is `entra_token`; a pgx `BeforeConnect` that sets the password
  from an RDS auth token is `iam_token`; `user` and `password` fields set
  from settings are `sql_login`; a DSN from one setting is `url`.
  Keywords visible in code, or in a committed config file with no secret
  on the line, decide `sign_in`; when the whole connection, credentials
  included, comes from one setting the source never opens up, it is
  `url`.
- `pooling`: literal `SetMaxOpenConns`, `SetMaxIdleConns`,
  `SetConnMaxLifetime` (a duration as its folded value, `"5m0s"`), and
  `pgxpool.Config` fields; none written: unresolved.
- `auth.scheme`: middleware that parses the `Authorization` header with
  `github.com/golang-jwt/jwt/v5` or `github.com/lestrrat-go/jwx` is
  `jwt_bearer`; `github.com/gorilla/sessions` is `cookie_session`;
  `tls.RequireAndVerifyClientCert` is `mtls`. Settings: the names read
  for the key, issuer, audience and the JWKS URL. `roles_claim`: the
  claims field or map key the middleware reads roles from.
- `tenancy`: a GORM scope or callback that adds a tenant `WHERE` to every
  query, or a repository layer whose every query filters on it, is
  `column`; a `search_path` set per request is `schema`.

## 6. Frontend

Not applicable.

## 7. Known traps

- Build tags and `_test.go` files: load the default build context; exclude tests.
- Several `main` packages (`cmd/api`, `cmd/worker`): emit entries from all;
  record each in `detected.binaries`.
- Middleware applied with `r.Use` after some routes in chi panics at runtime;
  just follow source order.
- Generic handlers and type parameters: SSA needs `ssa.InstantiateGenerics`.
- Embedded structs promote methods; resolve through `types.Selection`.

## 8. Test fixtures

| Fixture                                                                                                                           | Expected fragment                                                        |
| --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `mux.HandleFunc("GET /api/invoices/{id}", h.GetInvoice)`                                                                          | `GET api/invoices/{id}`, symbol `invoices.Handler.GetInvoice`            |
| chi `r.Route("/api/invoices", func(r chi.Router) { r.With(auth.Require("Finance.Write")).Post("/{id}/credit-notes", h.Credit) })` | `POST api/invoices/{id}/credit-notes`, `auth: ["Finance.Write"]`         |
| gin group `/api` with `GET /invoices/:id`                                                                                         | `GET api/invoices/{id}`                                                  |
| echo `Match([]string{"PUT","PATCH"}, "/invoices/:id", h)`                                                                         | two endpoints, `~2` suffix                                               |
| Router passed into `RegisterRoutes(r)` in another package                                                                         | prefix carried                                                           |
| Handler calls `svc.Issue` where `svc` is an interface with one impl                                                               | `calls` contains the impl method                                         |
| Interface with two impls                                                                                                          | `unresolved_calls` entry                                                 |
| `db.QueryContext(ctx, getInvoiceSQL, id)` with a const query                                                                      | `db_objects` from the SQL                                                |
| `cron.AddFunc("@daily", jobs.SendReminders)`                                                                                      | `JOB job/jobs.SendReminders`                                             |
| `c.JSON(200, Invoice{...})` with `` Status string `json:"status,omitempty"` ``                                                    | `types` Invoice with `status` not required                               |
| `invoicingv1connect.RegisterInvoiceServiceHandler(server, &invoiceServer{})`, `.proto` `package invoicing.v1`                     | `GRPC invoicing.v1.InvoiceService/GetInvoice`, `params: []`              |
| `sql.Open("pgx", os.Getenv("INVOICING_DB_CONNECTION"))`, `db.SetMaxOpenConns(20)`; middleware using `jwt.Parse`                   | `sign_in: url`, `pooling: { SetMaxOpenConns: 20 }`, `scheme: jwt_bearer` |

## 9. Done when

- [ ] Every fixture passes and the output validates against the schema.
- [ ] `go.mod`/`go.sum` unchanged after a run; restore recorded.
- [ ] Prefixes from groups, routes and mounts are applied.
- [ ] Cron jobs, consumers and gRPC methods are present; GRPC routes are
      the `.proto` full names.
