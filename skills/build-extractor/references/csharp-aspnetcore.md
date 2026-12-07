# Profile: C# / ASP.NET Core

Read the shared contract in [README.md](README.md) first.

## 1. When this profile applies

- `*.sln`, `*.slnx` or `*.csproj` files, with `Microsoft.NET.Sdk.Web`,
  `Microsoft.NET.Sdk.Worker`, a `Microsoft.AspNetCore.*` reference, or
  `System.Web.Http` / `System.Web.Mvc` (classic ASP.NET).
- `detected`: `language: "csharp"`, `target_frameworks` (union of all
  `TargetFramework(s)`), `aspnetcore` major version when known, `load_mode`
  per project (`msbuild` or `syntax-only`), `projects_failed` with the first
  diagnostic, `restore: true` if you restored, `di_containers` seen.

## 2. Parser and runtime

| Package (NuGet)                                       | Licence | Use                                       |
| ----------------------------------------------------- | ------- | ----------------------------------------- |
| `Microsoft.CodeAnalysis.CSharp.Workspaces` 5.12.0     | MIT     | Syntax trees, semantic model              |
| `Microsoft.CodeAnalysis.Workspaces.MSBuild` 5.12.0    | MIT     | `MSBuildWorkspace` to open projects       |
| `Microsoft.Build.Locator` 1.11.2                      | MIT     | Find the installed SDK's MSBuild          |
| `Basic.Reference.Assemblies.Net80` / `.Net472` 1.8.15 | MIT     | Reference assemblies for syntax-only mode |
| `Google.Protobuf` 3.36.2                              | BSD-3   | Read `.proto` descriptor sets (gRPC)      |

Runtime: .NET SDK 10 (LTS) or newer on Linux. Write the extractor as a
console app. Call `MSBuildLocator.RegisterDefaults()` before touching any
MSBuild type.

Restore: `MSBuildWorkspace` needs `dotnet restore` to resolve package
references. Running `dotnet restore` on the solution is allowed (it downloads
packages, it does not build). Set `detected.restore = true`. Restore writes
`obj/` folders and evaluates the repo's MSBuild files, so run it in a
throwaway copy of the checkout, or confirm `git status --porcelain` is empty
afterwards. Never run `dotnet build` or `dotnet run`. If restore fails,
continue in syntax-only mode.

Syntax-only fallback (per project, when it fails to load or has errors such as
non-SDK `.csproj` targeting .NET Framework): parse every `.cs` file under the
project folder with `CSharpSyntaxTree.ParseText`, build one `CSharpCompilation`
with all trees plus `Basic.Reference.Assemblies`. Repo-internal symbols still
resolve. Framework attributes are then matched by name text
(`HttpGet`, `HttpGetAttribute`, qualified forms).

## 3. Entry points

Controllers: classes deriving from `ControllerBase`/`Controller` (or
`ApiController` in classic Web API), or marked `[ApiController]`, or named
`*Controller` when the project uses default conventions.

- Route = path base + group + class `[Route]`/`[RoutePrefix]` + method
  template. A method template starting with `/` or `~/` ignores the class
  prefix. Replace `[controller]` (class name without `Controller`),
  `[action]`, `[area]`.
- Verb from `[HttpGet]`, `[HttpPost]`... or `[AcceptVerbs]`. Several verb
  attributes give several endpoints (`~2`). No verb attribute in an attribute
  routed action: `ANY`.
- Conventional routes (`MapControllerRoute("default", "{controller=Home}/{action=Index}/{id?}")`):
  emit `Invoices/Details/{id}` and `Invoices/Details` for each public action of
  controllers without attribute routes.
- API versioning (`Asp.Versioning`): for `v{version:apiVersion}` emit one
  endpoint per `[ApiVersion]`/`[MapToApiVersion]` value, suffix `~v2`.
- Razor Pages: `@page` directive in `Pages/**/*.cshtml`; route from folder path
  plus directive template; `OnGet`, `OnPostAsync`, `OnPost<Handler>` give the
  verbs; action symbol is the page model method.

Minimal APIs: `MapGet/MapPost/MapPut/MapPatch/MapDelete/MapMethods`, chained
`MapGroup("api/invoices")` prefixes (follow the group variable and extension
methods that receive it). Method groups give the method symbol; lambdas use
`<enclosing>[VERB route]`. `MapHealthChecks("/health")` gives `GET health`.

Auth: `[Authorize(Roles = "...", Policy = "...")]`, `[AllowAnonymous]`,
`RequireAuthorization("Policy")`, fallback policy in `AddAuthorization`
(applies to all endpoints without `[AllowAnonymous]`).

Types: `request_type` from the `[FromBody]` parameter (or the single complex
parameter in `[ApiController]`); `response_type` from `ActionResult<T>`,
`Task<T>`, `Results<Ok<T>, ...>` or `[ProducesResponseType(typeof(T), 200)]`;
`IActionResult` without those gives `null`.

Non-HTTP: `BackgroundService`/`IHostedService` registered with
`AddHostedService<T>` (`JOB`, symbol `T.ExecuteAsync`); Quartz `IJob.Execute`;
Hangfire `RecurringJob.AddOrUpdate("id", ...)` (route `job/<id>`); MassTransit
`IConsumer<T>.Consume` and other bus handlers (`MESSAGE`, route from the
endpoint configuration, else `bus/<T>`); SignalR `MapHub<T>("/hubs/x")` gives
one `HUB` per public hub method; `MapGrpcService<T>` gives `GRPC` (below); Azure
Functions `[Function]` with `HttpTrigger` (route from `Route`, default
`api/<name>`) or timer and queue triggers.

- Types and parameters (README, "types and params"): read each type's
  public properties from Roslyn's `ITypeSymbol`, through base types.
  Names follow the serializer: System.Text.Json's camelCase by default (or
  the policy set in `AddJsonOptions`), `[JsonPropertyName]`, `[JsonIgnore]`;
  Newtonsoft's `[JsonProperty]` when the app uses it. Non-nullable value
  types and `required` members are required; `Nullable<T>` and `T?` under
  nullable reference types add `"null"`. Enums are strings when
  `JsonStringEnumConverter` is registered, else integers with their values.
  `DateTime`/`DateTimeOffset` are `string` with `format: date-time`,
  `Guid` `uuid`, `decimal` `number` with `format: decimal`. Params from
  `[FromRoute]`, `[FromQuery]`, `[FromHeader]` and the route template,
  with route constraints as types (`{id:int}` gives `integer`).

gRPC ([grpc.md](grpc.md); checked against Grpc.Tools 2.86.0): for
`app.MapGrpcService<T>()`, `T` derives from `<Service>.<Service>Base`,
which Grpc.Tools generates at build time from a `.proto` in the project's
`<Protobuf>` items. Compile those files with the `protoc` in the restored
Grpc.Tools package (`tools/linux_x64/protoc`, includes in
`build/native/include`) and load the set with `FileDescriptorSet.Parser`.
`T`'s service is the one named `<Service>` in the file whose C# namespace
(`csharp_namespace`, else the package in PascalCase) is the base's
namespace; when that leaves two, the endpoint is unresolved. One endpoint
per rpc `T` overrides (symbol `T.<Method>`, the rpc name as written); the
rest answer Unimplemented and go in `detected.grpc_unimplemented`, by
full name (`<package.Service>/<Method>`). `auth`
as for controllers, plus `RequireAuthorization` on `MapGrpcService`. JSON
transcoding (`AddJsonTranscoding()`, `google.api.http` options) adds one
HTTP endpoint per rule, symbol `T.<Method>~2`, `~3`...

## 4. Call chain resolution

- Use `SemanticModel.GetSymbolInfo` on every invocation and object creation in
  the action body, then recurse into repo methods.
- Interfaces: build a DI map from `AddScoped/AddTransient/AddSingleton<I, T>()`,
  `TryAdd*`, factory lambdas (`sp => new T(...)`), keyed services
  (`AddKeyedScoped` + `[FromKeyedServices]`), Autofac `RegisterType<T>().As<I>()`.
  No registration: use the single implementation in the repo; several:
  unresolved. Assembly scanning (Scrutor `Scan`) counts as no registration.
- MediatR and similar: `Send(new X(...))` resolves to the `Handle` of the class
  implementing `IRequestHandler<X, ...>`. `Publish(e)` resolves to every
  `INotificationHandler<E>`. Skip pipeline behaviours.
- Virtual and abstract calls: resolve to overrides only when exactly one exists.
- `dynamic`, reflection (`Activator.CreateInstance`, `GetMethod`), delegates
  from dictionaries: unresolved.

## 5. Data access and flags

- EF Core: find `DbContext` subclasses. Table name from `ToTable("X", "schema")`
  in `OnModelCreating` or `IEntityTypeConfiguration<T>`, then `[Table]`, then
  the `DbSet` property name, then the class name. Default schema from
  `HasDefaultSchema`, else `dbo` for SQL Server.
- Reads: queries over a `DbSet` (`Where`, `Find`, `First*`, `ToList*`,
  `Include` adds the related table). Writes: `Add*`, `Update`, `Remove*`,
  `ExecuteUpdate*`, `ExecuteDelete*`.
- Raw SQL: `FromSql*`, `ExecuteSql*`, `SqlQuery*`, Dapper `Query*`/`Execute*`,
  `SqlCommand.CommandText`. Fold constants with `SemanticModel.GetConstantValue`
  and parse the text with the SQL profile for the provider (`UseSqlServer`:
  [sql-tsql.md](sql-tsql.md); `UseNpgsql`: [sql-postgres.md](sql-postgres.md)).
  `CommandType.StoredProcedure` adds the procedure name. Non-constant parts:
  dynamic SQL.
- Flags: `IFeatureManager.IsEnabledAsync("k")` and `[FeatureGate("k")]` give
  `feature:k`. `IConfiguration["A:B"]`, `GetValue<T>("A:B")`, `GetSection("A")`
  give `config:A:B`. Options bound with `Configure<T>(GetSection("A"))` give
  `config:A:<Property>` for each property read.

Database and runtime (README, "database and runtime"):

- `database` from EF Core: prefer the migrations (`Migration.Up`):
  `CreateTable` columns carry `type`, `nullable`, `defaultValueSql`,
  `computedColumnSql` and the `SqlServer:Identity` annotation; `AddColumn`,
  `CreateIndex` (`filter`) and `AddForeignKey` cite their own call. Fold
  the arguments with `GetConstantValue`. Without migrations, read the
  model (`HasColumnType`, `IsRequired`, `HasDefaultValueSql`,
  `HasComputedColumnSql`, `HasKey`, `HasIndex(...).HasFilter`); a column
  whose store type the model does not state has
  `type: { "unresolved": "<reason>" }`. A `.sqlproj` in the repo
  uses [sql-tsql.md](sql-tsql.md) instead.
- `driver`: `Microsoft.Data.SqlClient` or `Npgsql` when referenced, else the
  EF Core provider package (`Microsoft.EntityFrameworkCore.SqlServer`),
  version from `packages.lock.json`, else the `PackageReference` or
  `Directory.Packages.props`.
- `settings`: `GetConnectionString("Invoicing")` is
  `ConnectionStrings:Invoicing`; `configuration["Db:Host"]` is `Db:Host`;
  `Environment.GetEnvironmentVariable("INVOICING_DB_CONNECTION")` as named.
- `sign_in`: `SqlConnectionStringBuilder.Authentication` or the
  `Authentication=Active Directory Default` (or `Managed Identity`)
  keyword is `entra_token`; `Integrated Security=true` or
  `Trusted_Connection=true` is `integrated`; `User ID` with `Password`
  is `sql_login`. Read keywords from code or a committed
  `appsettings*.json` only when no password is on that line; when the
  files disagree: unresolved.
  Keywords visible in code, or in a committed config file with no secret
  on the line, decide `sign_in`; when the whole connection, credentials
  included, comes from one setting the source never opens up, it is
  `url`.
- `pooling`: literal `Max Pool Size`, `Min Pool Size`, `Pooling`, and
  `AddDbContextPool(..., poolSize: 128)`; none written: unresolved.
- `auth.scheme`: `AddJwtBearer` or `AddMicrosoftIdentityWebApi` is
  `jwt_bearer`, `AddCookie` is `cookie_session`, `AddCertificate` is
  `mtls`. Settings: the keys read for `Authority` (`issuer`), `Audience`
  or `ValidAudiences`, `MetadataAddress` (`jwks_url`) and
  `IssuerSigningKey`; a section passed whole (`GetSection("AzureAd")`)
  is one setting, `AzureAd`, purpose `other`.
  `roles_claim`: `TokenValidationParameters.RoleClaimType`; not set:
  unresolved.
- `tenancy`: `HasQueryFilter(e => e.TenantId == ...)` on the entities is
  `column` with the mapped column names; a connection string or schema
  chosen per tenant in `OnConfiguring` is `database` or `schema`.

## 6. Frontend

Not applicable, except Blazor and MVC views: record `@page` routes of Blazor
components as `routes[]` and note `detected.blazor = true`. Blazor Server
calls services in process, not over HTTP.

## 7. Known traps

- `MSBuildWorkspace` reports failures through `WorkspaceFailed`/`Diagnostics`,
  not exceptions. Read them; a project with zero documents loaded is a failure.
- Partial classes and source generators: endpoints can be split across files;
  generated files are absent without a build. Treat generated methods as unresolved.
- `[Route]` on a base controller class is inherited.
- `app.UsePathBase("/billing")` and `MapGroup` built in extension methods.
- Global usings and file-scoped namespaces affect name matching in syntax-only mode.
- Conventional-route default values (`{action=Index}`) make two URLs reach one action.
- `.cs` files excluded by `<Compile Remove>` are not part of the app.

## 8. Test fixtures

| Fixture                                                                                                                                                  | Expected fragment                                                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `[Route("api/[controller]")] InvoicesController` + `[HttpGet("{id:int}")]`                                                                               | `GET api/invoices/{id}`, symbol `InvoicesController.Get`                                                                                                                                            |
| Method template `"~/health"`                                                                                                                             | `GET health`, entry_class from rules (`health`)                                                                                                                                                     |
| `[HttpGet("a")][HttpGet("b")]` on one method                                                                                                             | two endpoints, `...Get` and `...Get~2`                                                                                                                                                              |
| `MapGroup("api/v1").MapGroup("invoices").MapPost("{id}/credit-notes", Handlers.Credit)`                                                                  | `POST api/v1/invoices/{id}/credit-notes`, symbol `Handlers.Credit`                                                                                                                                  |
| Controller -> `IInvoiceService` registered with `AddScoped` -> repository                                                                                | `calls` lists the implementation methods in order                                                                                                                                                   |
| Interface with two implementations, no registration                                                                                                      | `unresolved_calls` entry naming 2 implementations                                                                                                                                                   |
| `_mediator.Send(new IssueCreditNote(...))`                                                                                                               | `calls` contains `IssueCreditNoteHandler.Handle`                                                                                                                                                    |
| `BackgroundService` `InvoiceReminderService`                                                                                                             | `JOB job/InvoiceReminderService.ExecuteAsync`, entry_class `job`                                                                                                                                    |
| `[Authorize(Roles = "Finance.Write")]` on class, `[AllowAnonymous]` on one action                                                                        | `auth: ["Finance.Write"]` vs `["anonymous"]`                                                                                                                                                        |
| EF `_db.Invoices.Add(x)` with `ToTable("Invoices","billing")`                                                                                            | `db_objects: ["billing.Invoices"]`                                                                                                                                                                  |
| Dapper `QueryAsync("dbo.GetInvoice", commandType: StoredProcedure)`                                                                                      | `db_objects: ["dbo.GetInvoice"]`                                                                                                                                                                    |
| `ExecuteSqlRaw("DELETE FROM " + table)`                                                                                                                  | `unresolved_calls` dynamic SQL entry                                                                                                                                                                |
| Non-SDK `.csproj` (net48 Web API 2) with `[RoutePrefix]`                                                                                                 | endpoints found, `load_mode: "syntax-only"`                                                                                                                                                         |
| `MapGrpcService<InvoiceGrpcService>()`, `.proto` with `package invoicing.v1;` and `option csharp_namespace = "Invoicing.Grpc";`, `GetInvoice` overridden | `GRPC invoicing.v1.InvoiceService/GetInvoice`, symbol `InvoiceGrpcService.GetInvoice`, `request_type` `invoicing.v1.GetInvoiceRequest`, `params: []`, `types` from the `.proto` (`int64` as string) |
| `ActionResult<InvoiceDto> Get(int id)` with `public decimal Total { get; init; }`                                                                        | `types` InvoiceDto `{ total: { type: number, format: decimal } }`, camelCase, `params: [{ name: "id", in: "path", schema: { type: integer } }]`                                                     |
| `UseSqlServer(GetConnectionString("Invoicing"))`; `AddJwtBearer(o => o.Authority = cfg["Auth:Authority"])`; `HasQueryFilter(i => i.TenantId == ...)`     | setting `ConnectionStrings:Invoicing`, `sign_in: url`, `scheme: jwt_bearer`, issuer setting `Auth:Authority`, tenancy `column`                                                                      |

## 9. Done when

- [ ] Every fixture passes and the output validates against the schema.
- [ ] Each project's load mode and failures appear in `detected`.
- [ ] No endpoint shares an `action_symbol` with another.
- [ ] Jobs, consumers, hubs and gRPC methods are present; every GRPC route
      comes from a `.proto` `package` and service.
- [ ] Two runs on the same commit give identical files.
