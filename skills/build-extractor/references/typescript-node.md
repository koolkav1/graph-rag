# Profile: TypeScript / Node backends (Express, NestJS, Fastify, Hono)

Read the shared contract in [README.md](README.md) first.

## 1. When this profile applies

- `package.json` with `express`, `@nestjs/core`, `fastify` or `hono`, and no
  frontend framework owning the repo. Also the server half of SSR apps.
- `detected`: `language` (`typescript` or `javascript`), framework and major
  version from `package.json`, `orm` (`prisma`, `typeorm`, `drizzle`,
  `sequelize`, `knex`, `mikro-orm`, raw driver), `global_prefix`.

## 2. Parser and runtime

| Package (npm)     | Licence | Use                                                        |
| ----------------- | ------- | ---------------------------------------------------------- |
| `ts-morph` 28.0.0 | MIT     | Project, type checker, decorators (bundles TypeScript 6.0) |

Runtime: Node 24. Do not use the `typescript@7` package API (only `unstable/*`
exports). Do not run `npm install`: match framework APIs by import specifier
and exported name. Plain JS: `allowJs: true`; CommonJS `require` bindings
resolve through ts-morph like imports.

## 3. Entry points

NestJS (decorators):

- Classes with `@Controller('prefix')` (or `@Controller({ path, version })`).
  Methods with `@Get/@Post/@Put/@Patch/@Delete/@Options/@Head/@All(path)`.
  `@All` gives `ANY`.
- Route = `setGlobalPrefix('api')` in `main.ts` + version segment + controller
  path + method path. `RouterModule.register([{ path, module }])` adds a
  module prefix. URI versioning (`enableVersioning({ type: VersioningType.URI })`)
  adds `v<version>`; one endpoint per version (`~v2`).
- `auth`: `@UseGuards(X)` names, `@Roles('...')` or custom role decorators'
  literal arguments, `@Public()`-style markers as `anonymous`. Global guards
  (`APP_GUARD` providers, `useGlobalGuards`) apply to all.
- `request_type`: the `@Body()` parameter type. `response_type`: declared or
  inferred return type with `Promise<>`/`Observable<>` unwrapped.
- Non-HTTP: `@Cron`, `@Interval`, `@Timeout` (`JOB`); `@MessagePattern`,
  `@EventPattern` (`MESSAGE`, route `<transport>/<pattern>`); `@Process` /
  `@Processor('queue')` for Bull/BullMQ (`MESSAGE bull/<queue>`);
  `@WebSocketGateway` + `@SubscribeMessage('e')` (`HUB <namespace>/e`);
  `@GrpcMethod('Service', 'Method')` (`GRPC`). Route ([grpc.md](grpc.md)):
  `<package>.<Service>/<Method>`, the package from the microservice's
  `package` option (a list: the one whose `.proto` declares the service).
  `@GrpcMethod()` defaults to the class name and the handler name with its
  first letter upper-cased (NestJS 12.6.3). For `@grpc/grpc-js`
  `server.addService(...)` and Connect-Node `router.service(...)`, follow
  the argument to the `.proto` it was loaded or generated from.

Express, Fastify, Hono (router calls):

- `app.get|post|...(path, ...handlers)`, `router.route(path).get(...)`,
  `app.all` (`ANY`). Fastify `fastify.route({ method, url, handler })` and
  shorthand methods; plugins registered with `register(plugin, { prefix })`.
  Hono `app.get(...)`, `app.route('/prefix', subApp)`, `basePath()`.
- Prefixes: follow `app.use('/api', router)` to the router variable (also
  across modules via imports and exported factory functions), and
  `express.Router()` nesting. Keep a stack of prefixes per router object.
- Handler: the last function argument. Named function or method: its symbol.
  Inline arrow: `<enclosing>[VERB route]`.
- Express 5 path syntax: `/*splat` and `/{*splat}` give `{*splat}`; optional
  `{/:id}` gives two endpoints. Express 4 `/:id?` gives two endpoints.
- `auth`: middleware arguments before the handler, plus `router.use(mw)` /
  `app.use(mw)` registered earlier on the same router or a parent. Record the
  literal role arguments (`requireRole('Finance.Write')` gives
  `Finance.Write`) or else the middleware name. Fastify `preHandler`/`onRequest`
  hooks and Hono middleware the same way.
- Non-HTTP: `node-cron` `schedule(expr, fn)` (`JOB`), BullMQ `new Worker('queue', fn)`
  (`MESSAGE bull/queue`), `amqplib` `consume(queue, fn)`, KafkaJS
  `consumer.run({ eachMessage })` with `subscribe({ topic })`.
- Types and parameters (README, "types and params"): walk each request and
  response type with the type checker (`getPropertiesOfType`, optional
  members not required, string-literal unions as `enum`, `Date` as
  `string` with `format: date-time`). class-transformer `@Expose({ name })`
  renames; `@Exclude()` drops. Params: `@Param`, `@Query`, `@Headers` with
  their types; Express and Fastify path params from the route, typed from
  route schemas when present, else `string`.

## 4. Call chain resolution

- NestJS DI: constructor parameters typed with a class resolve to that class.
  Interface or token injection (`@Inject(TOKEN)`): resolve `providers` entries
  `{ provide: TOKEN, useClass | useExisting | useFactory }` in modules. Several
  candidates: unresolved.
- CQRS (`@nestjs/cqrs`): `commandBus.execute(new X())` resolves to the
  `@CommandHandler(X)` class's `execute`; `queryBus` and `eventBus` likewise
  (events: all handlers).
- Plain Node: follow imports and calls with the type checker. Object literals
  of functions (`services.invoice.find`) resolve when the object is a `const`.
- Dynamic `require(variable)`, `obj[name]()`, event emitters with variable
  event names: unresolved.

## 5. Data access and flags

- Prisma: `prisma.invoice.findMany` reads, `create/update/upsert/delete*`
  writes. Table name from `schema.prisma` (`@@map("invoices")`, else the model
  name). `$queryRaw`/`$executeRaw` tagged templates: parse literal parts with
  the SQL profile; interpolations are parameters, not dynamic SQL;
  `$queryRawUnsafe(str)` with non-constant text is dynamic SQL.
- TypeORM: `@Entity('invoices')`; repository methods (`find*`, `save`,
  `delete`), `createQueryBuilder` (`from`, `insert().into`).
- Drizzle: `pgTable('invoices', ...)` declarations; `db.select().from(invoices)`,
  `db.insert(invoices)`.
- Sequelize `define`/`Model.init` with `tableName`; Knex `knex('invoices')`.
- Raw drivers (`pg`, `mysql2`, `mssql`): fold the SQL text; parse with
  [sql-postgres.md](sql-postgres.md) or [sql-tsql.md](sql-tsql.md).
- Flags: `process.env.X` gives `config:X`; NestJS `configService.get('a.b')`
  gives `config:a.b`; feature-flag SDK calls with literal keys give
  `feature:<key>`.

Database and runtime (README, "database and runtime"):

- `database` from the ORM: SQL migrations (`prisma/migrations/*/migration.sql`,
  TypeORM or Knex migrations written as raw SQL) parse with the SQL profile,
  applied in order; prefer them over the model. Without them, read
  `schema.prisma` models (`@@map`, `@map`, `@id`, `@default(...)` as written,
  `@db.Decimal(12, 2)` as the type, `?` for nullable, `@relation` for foreign
  keys) or TypeORM `@Entity`/`@Column({ type, nullable, default })`. A column
  whose store type the source does not state (a Prisma `String` without
  `@db.*`) has `type: { "unresolved": "<reason>" }`.
- `driver`: the database package the code imports (`pg`, `mssql`, `mysql2`,
  `@prisma/client`), version from `package-lock.json`, `pnpm-lock.yaml` or
  `yarn.lock`, else as written in `package.json`.
- `settings`: `process.env.INVOICING_DB_CONNECTION`,
  `configService.get('db.url')` and Prisma's `url = env("DATABASE_URL")`,
  cited at the read.
- `sign_in`: from the connection options, never the setting's value. `mssql`
  `authentication.type` `azure-active-directory-default` (or a token from
  `@azure/identity`) is `entra_token`, `ntlm` is `integrated`, `user` and
  `password` options are `sql_login`; a `pg` `password` callback calling an
  RDS signer is `iam_token`; a single `connectionString` setting is `url`.
  Keywords visible in code, or in a committed config file with no secret
  on the line, decide `sign_in`; when the whole connection, credentials
  included, comes from one setting the source never opens up, it is
  `url`.
- `pooling`: literal pool options (`new Pool({ max: 10 })`, `mssql`
  `pool: { max, min, idleTimeoutMillis }`); none written: unresolved.
- `auth.scheme`: `passport-jwt` strategies, `express-jwt`, `jose`
  `jwtVerify` in a guard or middleware are `jwt_bearer`; `express-session`,
  `cookie-session` or `@fastify/session` are `cookie_session`. Settings:
  the names read for `issuer`, `audience`, `secretOrKey`, and the URL given
  to `createRemoteJWKSet` (`jwks_url`). `roles_claim`: the payload property
  a guard reads roles from (`payload.roles`).
- `tenancy`: a Prisma client extension or TypeORM subscriber that adds
  `where: { tenantId }` to every query is `column` with `["tenant_id"]`
  (the mapped column name).

## 6. Frontend

Not applicable.

## 7. Known traps

- Routes registered in loops over arrays (`for (const r of routes) app[r.method](r.path, ...)`):
  expand when the array is a `const` literal; else unresolved and listed in
  `detected.dynamic_routes`.
- Express `app.use('/api', router)` order matters for middleware, not routes.
- NestJS `@Controller()` with no path and `@Get()` with no path give the bare
  prefix.
- Decorator factories wrapping `@Get` (custom `@ApiGet('x')`): follow the
  factory to the Nest decorator call inside it.
- Barrel files (`index.ts` re-exports) must be followed to the declaration.

## 8. Test fixtures

| Fixture                                                                                                                          | Expected fragment                                                                               |
| -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| NestJS `@Controller('invoices')`, `@Get(':id')`, `setGlobalPrefix('api')`                                                        | `GET api/invoices/{id}`, symbol `InvoicesController.getInvoice`                                 |
| `@Post(':id/credit-notes') @Roles('Finance.Write')`                                                                              | `auth: ["Finance.Write"]`, `request_type` from `@Body()`                                        |
| Express `app.use('/api', invoicesRouter)`; router `get('/invoices/:id', requireAuth, getInvoice)`                                | `GET api/invoices/{id}`, `auth: ["requireAuth"]`                                                |
| Express 5 `get('/files/*splat')`                                                                                                 | `GET files/{*splat}`                                                                            |
| Fastify plugin registered with `{ prefix: '/api' }`                                                                              | prefix applied                                                                                  |
| Hono `app.route('/api/invoices', invoices)`                                                                                      | prefix applied                                                                                  |
| NestJS service injected via token with two providers                                                                             | `unresolved_calls` entry                                                                        |
| Prisma `prisma.invoice.update` with `@@map("invoices")`, `provider = "postgresql"`                                               | `db_objects: ["public.invoices"]`                                                               |
| `@Cron('0 6 * * *') sendReminders()`                                                                                             | `JOB job/ReminderService.sendReminders`, entry_class `job`                                      |
| `@EventPattern('invoice.created')`                                                                                               | `MESSAGE`, entry_class `message`                                                                |
| `@Get(':id') getInvoice(@Param('id') id: string): Promise<Invoice>` with `interface Invoice { status: 'Open' \| 'Paid' }`        | `types` Invoice with `status: { enum: [...] }`, `params: [{ name: "id", in: "path" }]`          |
| `@GrpcMethod('InvoiceService', 'GetInvoice')`, microservice `package: 'invoicing.v1'`                                            | `GRPC invoicing.v1.InvoiceService/GetInvoice`, `params: []`                                     |
| `new Pool({ connectionString: process.env.INVOICING_DB_CONNECTION, max: 10 })`; `PassportStrategy(Strategy)` from `passport-jwt` | `sign_in: url`, setting `INVOICING_DB_CONNECTION`, `pooling: { max: 10 }`, `scheme: jwt_bearer` |

## 9. Done when

- [ ] Every fixture passes and the output validates against the schema.
- [ ] All prefixes (global, module, router, plugin) are applied.
- [ ] Jobs, consumers, gateways and gRPC methods are present; GRPC routes
      are the `.proto` full names.
- [ ] No endpoint shares an `action_symbol` with another.
