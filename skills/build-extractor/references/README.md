# Stack profiles

A stack profile tells a coding agent how to build the deterministic extractor
for one source repo (D14). The extractor reads source with a compiler or parser
and writes `snapshots/<label>/inventory/<repo-id>.json`, which must validate
against `schemas/inventory.schema.json` in the capabilities repo. A model never
extracts (D5.1 in the kit's decisions).

## Profiles

| Profile                                        | Use for                                                                                       |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------- |
| [csharp-aspnetcore.md](csharp-aspnetcore.md)   | ASP.NET Core and classic ASP.NET: controllers, minimal APIs, hosted services, EF Core, Dapper |
| [typescript-angular.md](typescript-angular.md) | Angular frontends: routes, HttpClient, httpResource, guards                                   |
| [typescript-react.md](typescript-react.md)     | React SPAs and Next.js (Next.js route handlers and server actions are backend entries)        |
| [typescript-vue.md](typescript-vue.md)         | Vue 3 and Nuxt: vue-router, Nuxt file routes, `$fetch`, `useFetch`, axios                     |
| [typescript-svelte.md](typescript-svelte.md)   | SvelteKit: file routes, `+page`, `+server`, load functions, form actions                      |
| [typescript-node.md](typescript-node.md)       | Node backends: Express, NestJS, Fastify, Hono                                                 |
| [java-spring.md](java-spring.md)               | Spring MVC and WebFlux, Spring Security, schedulers, listeners, JPA                           |
| [python-web.md](python-web.md)                 | FastAPI, Django and DRF, Flask, Celery, SQLAlchemy, Django ORM                                |
| [go-web.md](go-web.md)                         | Go: net/http, chi, gin, echo                                                                  |
| [sql-tsql.md](sql-tsql.md)                     | SQL Server scripts and database projects                                                      |
| [sql-postgres.md](sql-postgres.md)             | PostgreSQL scripts and migrations: functions, triggers, views                                 |
| [scip.md](scip.md)                             | SCIP indexers as the symbol and call-graph layer under any profile above                      |

## How the build-extractor step uses them

1. It reads the repo's entry in `capabilities.config.yaml`: `role`,
   `languages`, `frameworks`.
2. It opens every profile that matches those values. A repo can need more than
   one: a .NET backend with `.sql` files uses `csharp-aspnetcore.md` and
   `sql-tsql.md`; a Next.js repo uses `typescript-react.md` for both arrays.
3. Following prompt `0.2-build-extractor` and the `build-extractor` skill,
   the agent builds the extractor in `tools/extract-<repo-id>/` of the
   capabilities repo, writes the fixture tests the profile lists, and runs
   them.
4. The extractor command is stored in the repo's `extractor` config field.
5. Every run validates its output against the schema before writing it.

These files live in the `build-extractor` skill's `references/` folder, so
every harness that has the skill has the profiles. Every profile links to this
README.

Read the shared contract below first. Profiles only add what is specific to
their stack.

## Shared contract (all profiles)

**Safety.** Never build, run or import the app. Never execute its code (no
`require`, no `importlib`, no reflection over its assemblies). Do not install
the app's packages unless the profile says a restore is unavoidable for symbol
resolution; then record `"restore": true` in `detected`, and check that
`git status --porcelain` in the source checkout is still empty afterwards. The
extractor runs on Linux, without a display, in a cloud agent.

**Determinism.** Same commit in, byte-identical file out. Sort `endpoints` by
`file` then `lines[0]`; sort `symbols`, `db_objects` and `routes` by name or
path. No timestamps, absolute paths or machine names in the output.

**Paths and lines.** `file` is repo-relative with `/`. `lines` is
`[start, end]`, 1-based, inclusive, and covers attributes or decorators.

**Symbol names.** `Type.member` with the simple type name (`InvoicesController.GetInvoice`).
Qualify with the namespace or package only when two types in the repo share a
simple name. Module-level functions: `<path without extension>:<name>`
(`src/invoices/actions:issueCreditNote`); Python and Go use the language's own
dotted form (`billing.invoices.views.get_invoice`, `invoices.ListInvoices`).

**One endpoint per verb and route.** When one handler serves several routes or
verbs, emit one endpoint per pair, all with the handler's own `action_symbol`;
`assign-endpoint-ids` then tells them apart by verb and route. Overloads keep
their plain name too. Anonymous handlers (lambdas) use
`<enclosing symbol>[<VERB> <route>]`.

**Routes.** No leading slash. Parameters as `{name}`, constraints and regexes
removed (`{id:int}` becomes `{id}`). Catch-alls as `{*name}`. Include every
prefix the server applies: path base, global prefix, group, class or router
prefix. The join lower-cases literal segments and treats any `{...}`, `:x`,
`[x]` or `<x>` segment as a parameter, and `{*x}`, `{...x}`, `[...x]`, `*`
or `**` as a catch-all for the rest of the path (see `normaliseRoute` in the
kit's `packages/tools/src/commands/inventory.ts`). An optional segment
produces two endpoints (with and without it). A handler that accepts any
method gets verb `ANY`; the join links it only when no handler for the call's
own verb matches.

**Full-stack repos** (Next.js, Nuxt, SvelteKit, server-rendered apps) fill
both `endpoints` and `http_calls`. The join reads endpoints and calls from
every repo whatever its role, so nothing is lost; set
`detected.fullstack = true` so readers know.

**Non-HTTP entry points.** Always include them. Verb is the kind; route is a
stable name:

| Kind                 | verb      | route                            | entry_class default |
| -------------------- | --------- | -------------------------------- | ------------------- |
| Scheduled job        | `JOB`     | `job/<job name or Type.method>`  | `job`               |
| Queue/topic consumer | `MESSAGE` | `<broker>/<queue or topic>`      | `message`           |
| Real-time hub method | `HUB`     | `<hub path>/<method>`            | rules file          |
| gRPC method          | `GRPC`    | `<package.Service>/<Method>`     | rules file          |
| Server action / RPC  | `ACTION`  | `_action/<module path>/<export>` | rules file          |

Frontends use the same verb and route form for hub invocations and server
actions so the join can match them.

**gRPC** (backend profiles say where their stack declares services;
frontend profiles say where calls hide).

- Route: the method's full name from the `.proto`,
  `<package.Service>/<Method>` (`invoicing.v1.InvoiceService/GetInvoice`),
  case kept, no leading slash. The `package` statement names it;
  `csharp_namespace`, `java_package` and `go_package` only name generated
  code. A file without `package` gives `<Service>/<Method>`. Read `.proto`
  files with a compiler (`protoc --descriptor_set_out=<file>`
  with `--include_imports --include_source_info`, or `buf build -o <file>`),
  never with regexes.
- `params` is `[]`. `request_type` and `response_type` are the input and
  output message full names (`invoicing.v1.GetInvoiceRequest`); a streaming
  method names its message and is listed in `detected.grpc_streaming`.
- `types`: one entry per message, named by full name, with `file` the
  `.proto` and `lines` from its source info. Shapes follow the protobuf JSON
  mapping: field names are each field's `json_name` (lowerCamelCase); 64-bit
  integers are `{ "type": "string", "format": "int64" }` (`uint64` for
  unsigned); `int32` and friends `integer`; `float`/`double` `number`;
  `bytes` `string` with `format: byte`; enums `string` with `enum` of the
  value names; `repeated` an array; `map<K, V>` an object with
  `additionalProperties`; `google.protobuf.Timestamp` `string` with
  `format: date-time`; `Duration` and `FieldMask` `string`; wrappers
  (`StringValue`...) the wrapped type plus `"null"`; `Empty` and `Struct` an
  object; `Any` and `Value` `{ "unresolved": "<reason>" }`. `required`
  means present once decoded (a decoder fills the zero values JSON omits):
  plain scalars, enums, `repeated` and `map` are required; `optional`
  fields, message fields and `oneof` members are not (the `oneof` name goes
  in each member's `description`).
- Frontend calls through a generated client: verb `GRPC`, `url_pattern` the
  same full name with no base URL. `resolved: true` only when the full name
  was read from the generated code in the table; with the service unknown,
  write `{service}/<Method as written>` and `resolved: false`. Calls through
  other clients in the same app (a REST sign-in) stay HTTP calls.

  | Generator (version checked)                  | Where the full name is                                                                        |
  | -------------------------------------------- | --------------------------------------------------------------------------------------------- |
  | `protoc-gen-grpc-web` 2.1.1                  | The literal `'/invoicing.v1.InvoiceService/GetInvoice'` in each client method                 |
  | `@bufbuild/protoc-gen-es` 2.17.0             | `@generated from rpc invoicing.v1.InvoiceService.GetInvoice` above each `GenService` key      |
  | `@connectrpc/protoc-gen-connect-es` 1.7.0    | `typeName: "invoicing.v1.InvoiceService"` plus the method's `name: "GetInvoice"`              |
  | `@protobuf-ts/plugin` 2.11.1                 | `new ServiceType("invoicing.v1.InvoiceService", [{ name: "GetInvoice" }])`, by `methods[<i>]` |
  | `@connectrpc/protoc-gen-connect-query` 2.3.1 | `export const getInvoice = InvoiceService.method.getInvoice` (the protoc-gen-es service)      |

  protoc-gen-es 2 is Connect-ES 2's generator. When its comments are
  stripped, decode the `fileDesc("<base64>")` string with
  `fromBinary(FileDescriptorProtoSchema, base64Decode(s))` from
  `@bufbuild/protobuf` 2.17.0; `serviceDesc(file, n)` is service `n`, its
  methods in the order of the generated keys.

- What is a call: a method called on a client built from a generated
  service (`createClient(InvoiceService, transport)`,
  `new InvoiceServiceClient(...)`), or a Connect-Query hook given a
  generated method (`useQuery(getInvoice, input)`). Follow the client
  through fields, injection and context to the expression that builds it.
  A repo service wrapping the client is a wrapper: the method holding the
  call is `service_symbol`; a wrapper taking the method as an argument gives
  one call per call site.
- What is configuration: transports (`createConnectTransport`,
  `createGrpcWebTransport`, `GrpcWebFetchTransport`, a grpc-web client's
  `hostname`) and interceptors. They produce no calls; record base URLs in
  `detected.base_urls` and the transports in `detected.grpc_transports`.
- A hand-written `fetch` POST to a gRPC path stays an HTTP call as written.

**entry_class rules file.** A person maintains
`tools/extract-<repo-id>/entry-rules.json` in the capabilities repo (the
`build-extractor` skill creates it). The extractor reads it and never
hard-codes classes. First matching rule wins; nothing matched gives `unknown`.
The build step seeds one `ui` rule for the route prefixes the frontend calls.
Match `attribute` on the simple name of an attribute, decorator or annotation
on the action or its class; match `name_pattern` as a glob over
`action_symbol`.

```json
{
  "rules": [
    { "entry_class": "health", "route_prefix": ["health", "healthz"] },
    { "entry_class": "webhook", "route_prefix": ["webhooks/"] },
    { "entry_class": "partner_api", "attribute": ["PartnerApi"] },
    { "entry_class": "public_api", "route_prefix": ["api/public/"] },
    { "entry_class": "job", "name_pattern": ["*Job.*"] },
    { "entry_class": "ui", "route_prefix": ["api/"] }
  ],
  "frontend_guards": ["RequireAuth"]
}
```

`frontend_guards` lists wrapper components that count as route guards in
frontend repos.

**calls.** Repo symbols reached from the action, depth first in call order,
each once, the action itself excluded, library symbols excluded. Cross
interfaces only to the registered implementation, or to the single
implementation in the repo. Depth limit 15; hitting it adds an
`unresolved_calls` entry.

**unresolved_calls.** `{ call, file, line }`. `call` is the call text as
written plus a reason when useful: `"store.Save(invoice) -> 2 implementations"`.
An unresolved call is correct output. A guessed target is a bug. Use `line: 0`
only when no line exists.

**auth.** Role, policy, permission and scope names exactly as written,
including class-level, group and global requirements. `authenticated` for a
bare "must be signed in" marker; `anonymous` for an explicit opt-out.

**flags.** `feature:<key>` for feature-flag checks, `config:<key>` for config
reads, along the call chain. Keys only, never values. OpenFeature calls
(`getBooleanValue("key", ...)`) are `feature:` in every stack.

**db_objects.** On an endpoint: names of tables, views, procedures and
functions touched along the chain. At the top level: objects defined in this
repo, with `reads`, `writes`, `executes`. Names are schema-qualified with
quotes and brackets removed (`dbo.Invoices`, `billing.invoice_lines`). SQL
built at run time sets `dynamic_sql: true` and an `unresolved_calls` entry; its
reads and writes are unknown, so do not claim the visible fragments are
complete.

**symbols.** One entry for every `action_symbol`, every name in `calls`, every
`service_symbol` and every caller. `hash` is `sha256:` plus the hex digest of
the symbol's `lines` text with line endings normalised to `\n`.

**types and params** (every repo that writes `endpoints`, backend or
full-stack; D36's mock API is generated from them).
Optional in the schema, so an older extractor stays valid; `kit-tools
extract-types` adds them to an inventory that is already committed and
refuses any other change, so a run with types must give every other fact
exactly as before.

- `types[]`: one entry per type an endpoint's `request_type` or
  `response_type` names, by that exact string, and per type those
  reference, transitively. `file`, `lines` and `hash` as for `symbols`
  (the declaration), or all three `null` for a library type.
- `schema` is JSON Schema 2020-12 in the subset OpenAPI 3.1 uses: `type`
  (or a list with `"null"` for a nullable value), `properties`,
  `required`, `items`, `additionalProperties` (maps), `enum`, `const`,
  `format` (`date`, `date-time`, `uuid`, `int64`, `decimal`, ...),
  `oneOf` (unions) and `description`. A named type is
  `{ "$ref": "#/types/<name>" }`; never inline a type that has a name.
- Names on the wire: apply the serializer's naming policy and rename
  attributes (camelCase by default in ASP.NET Core, `[JsonPropertyName]`,
  `@JsonProperty`, pydantic aliases, Go `json:"..."` tags, `omitempty` as
  not required). A field the serializer skips is left out.
- What the compiler cannot resolve (`any`, `object`, `dynamic`, a type from
  a package that is not loaded, an open generic) is
  `{ "unresolved": "<reason>" }`. Never guess a shape.
- A collection response (`Invoice[]`, `List<Invoice>`, `IEnumerable<T>`)
  is an entry of its own, named as written, with `type: "array"`.
- `params` on each endpoint: `{ name, in, required, schema }` for every path,
  query and header parameter the framework binds (`in` is `path`, `query` or
  `header`; the body is `request_type`). Every `{name}` in the route has a
  `path` param of that name. An endpoint with none has `params: []`.
- Sort `types` by name. `kit-tools validate` checks that every `$ref` and
  every `request_type` and `response_type` has an entry, and that path
  params match the route.

**detected.** Facts, not opinions: language, framework and major version,
target frameworks, load mode, counts of skipped files and why. **reason_if_empty**
is a sentence naming what was searched when every array is empty, else `null`.

**Frontend URLs** (Angular, React, Vue, Svelte profiles). Calls through
generated gRPC clients follow "gRPC" above instead.

- `http_calls[].id` is `HC-<n>`, numbered from 1 after sorting by file then line.
- `url_pattern`: no query string. Path parameters as `{name}`, named after the
  variable or the last property (`${invoice.id}` gives `{id}`).
- An environment or injected base is a leading `{name}` (`environment.apiUrl`
  gives `{apiUrl}`, `import.meta.env.VITE_API_URL` gives `{VITE_API_URL}`).
  Do not substitute one environment file's value; list the values per file in
  `detected.base_urls`.
- Fold constants, template literals and `+` concatenation through `const`
  bindings, readonly fields and imported constants.
- A value with a finite set of literal values (union type, `as const` array)
  gives one call per value.
- `resolved: false` when any non-leading part of the path is not a literal or
  a parameter traced to a function argument: map lookups, store state, a URL
  passed in from outside the repo. Keep whatever text is known.
- Wrappers: when the URL reaches the HTTP API through a parameter of a repo
  function, emit one call per wrapper call site (verb from the wrapper or its
  argument, `service_symbol` = function containing the call site). Wrappers
  with no call sites go in `detected.unused_wrappers`.
- `callers`: component symbols that reach `service_symbol`, through hooks,
  stores and other services. Sorted, unique.
- `routes[].path`: no leading slash, parameters as `:name`, full path with all
  parent segments joined.

## Contributing a profile

Copy an existing profile and keep its nine sections in order:

1. When this profile applies
2. Parser and runtime
3. Entry points
4. Call chain resolution
5. Data access and flags
6. Frontend (or "Not applicable")
7. Known traps
8. Test fixtures
9. Done when

Rules: under about 150 lines; imperative sentences for a coding agent;
invented invoicing examples only; name exact package ids and licences; mark
anything you could not check against the registry or official docs as
**unverified**. Add a row to the table above in the same pull request.
