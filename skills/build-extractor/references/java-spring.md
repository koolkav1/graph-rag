# Profile: Java / Spring

Read the shared contract in [README.md](README.md) first.

## 1. When this profile applies

- `pom.xml` or `build.gradle(.kts)` with `spring-boot-starter-web`,
  `spring-boot-starter-webflux`, `spring-webmvc` or `spring-web`.
- `detected`: `language: "java"`, `java_release` (`maven.compiler.release`,
  `java.toolchain`), `spring_boot` and `spring_framework` major versions,
  `stack` (`mvc`, `webflux`), `context_path`, `modules` scanned,
  `restore: true` if you downloaded dependencies. Kotlin sources are out of
  scope: count them in `detected.skipped_kotlin_files`.

## 2. Parser and runtime

| Artifact (Maven Central)                                     | Licence                                    | Use                                |
| ------------------------------------------------------------ | ------------------------------------------ | ---------------------------------- |
| `com.github.javaparser:javaparser-symbol-solver-core` 3.28.2 | Apache-2.0 or LGPL-3.0 (choose Apache-2.0) | AST plus symbol resolution         |
| `fr.inria.gforge.spoon:spoon-core` 11.5.0 (alternative)      | MIT or CeCILL-C                            | Full model with `noClasspath` mode |

Runtime: JDK 21 or newer. Prefer JavaParser. Configure a `CombinedTypeSolver`
with `ReflectionTypeSolver` (JDK types) and one `JavaParserTypeSolver` per
source root (`src/main/java` of every module). Do not build the project.
Spring types then resolve by import name only; that is enough, because you
match annotations by their imported qualified name
(`org.springframework.web.bind.annotation.GetMapping`).

Restore is optional: only if a fixture proves you need library types (for
example a repository interface extending a library base you must walk), run
`mvn -q dependency:copy-dependencies` or the Gradle equivalent, add a
`JarTypeSolver` per jar, and set `detected.restore = true`. Never run
`mvn package`, tests or the app.

Check JavaParser's release notes for the newest supported language level and
set it with `ParserConfiguration.setLanguageLevel`. Files that fail to parse go
to `detected.parse_failures`.

## 3. Entry points

Controllers: classes annotated `@RestController`, or `@Controller` with
`@ResponseBody` on the class or method.

- Route = `server.servlet.context-path` (or `spring.webflux.base-path`) +
  `spring.mvc.servlet.path` + class `@RequestMapping` + method mapping. Read
  `application.properties`/`application.yml` (default profile only; list other
  profiles' values in `detected`).
- Method annotations: `@GetMapping`, `@PostMapping`, `@PutMapping`,
  `@PatchMapping`, `@DeleteMapping`, `@RequestMapping(method = ...)`.
  `value` and `path` may be arrays: one endpoint per path (`~2`).
  `@RequestMapping` without `method`: `ANY`.
- Mappings may sit on an implemented interface (generated OpenAPI interfaces,
  `@HttpExchange`/`@GetExchange` interfaces); merge class and interface
  annotations.
- Path syntax: `{id:\\d+}` gives `{id}`; `/**` and `{*path}` give `{*path}`;
  constants (`@GetMapping(Paths.INVOICE)`) fold through `static final` fields.
- API versioning (Spring Framework 7 `version` attribute on mappings,
  strategy set in `ApiVersionConfigurer` or `spring.mvc.apiversion.*`): with
  the path strategy, put the version in the route; with header, query or media
  type strategies the route is unchanged. Record the strategy in
  `detected.api_versioning`.
- WebFlux functional routes: `RouterFunctions.route().GET("/x", handler::get)`,
  `nest(path("/api"), ...)`: the method reference is the action symbol.
- `auth`: `@PreAuthorize("hasRole('FINANCE')")` (expression text),
  `@Secured`, `@RolesAllowed`; `SecurityFilterChain` beans:
  `requestMatchers("/api/admin/**").hasRole("ADMIN")` applies to matching
  routes, `permitAll()` gives `anonymous`, `authenticated()` gives
  `authenticated`. First matching matcher wins, as in Spring.
- Types: `@RequestBody` parameter type; return type with `ResponseEntity<>`,
  `Mono<>`, `Flux<>`, `CompletableFuture<>` unwrapped.
- Non-HTTP: `@Scheduled` (`JOB`, symbol `Class.method`); `@KafkaListener(topics)`
  (`MESSAGE kafka/<topic>`), `@RabbitListener(queues)` (`MESSAGE rabbitmq/<queue>`),
  `@JmsListener(destination)`, `@SqsListener`; Spring Cloud Stream
  `Consumer<T>` beans (`MESSAGE stream/<binding>`); `@MessageMapping`
  (WebSocket/STOMP `HUB`, RSocket `MESSAGE`); `@GrpcService` classes (`GRPC`)
  extending `InvoiceServiceGrpc.InvoiceServiceImplBase`, generated at build
  time, so read the `.proto` ([grpc.md](grpc.md)): the service is
  `InvoiceService` in the file whose `java_package` (else package) is the
  base's package. Each overridden method is the rpc whose grpc-java method
  name it is (1.86.0 lower-cases the first letter and folds underscores:
  `GetInvoice` gives `getInvoice`); one rpc per method or the endpoint is
  unresolved. Route from the rpc's full name.
  Property placeholders (`${invoicing.topic}`) resolve from `application.*`;
  unresolved placeholders stay as written.
- Types and parameters (README, "types and params"): fields and getters of
  each DTO or record through JavaParser's resolved types; Jackson
  `@JsonProperty`, `@JsonIgnore` and the configured naming strategy rename
  or drop; `Optional<T>` and `@Nullable` add `"null"`; `@NotNull` and
  primitives are required. `LocalDate` is `format: date`, `Instant` and
  `OffsetDateTime` `date-time`, `UUID` `uuid`. Params from `@PathVariable`,
  `@RequestParam` (`required`, `defaultValue`) and `@RequestHeader`.

## 4. Call chain resolution

- Injection: constructor parameters (Lombok `@RequiredArgsConstructor` with
  `final` fields too), `@Autowired` fields and setters.
- Interface to implementation: the single `@Component`/`@Service`/`@Repository`
  class implementing it; `@Primary` wins; `@Qualifier("x")` matches bean names;
  `@Bean` factory methods returning the interface resolve to the returned
  `new` type. Several candidates otherwise: unresolved.
- Spring Data repository interfaces have no implementation class: record the
  repository method itself in `calls` and derive `db_objects` (section 5).
- `ApplicationEventPublisher.publishEvent(new X())` resolves to every
  `@EventListener`/`@TransactionalEventListener` method taking `X`.
- AOP aspects, reflection and `ApplicationContext.getBean(name)`: skip aspects;
  the others are unresolved.

## 5. Data access and flags

- JPA: `@Entity` with `@Table(name, schema)`, else the entity name; Hibernate's
  default naming turns `InvoiceLine` into `invoice_line` (record
  `detected.naming_strategy` if a custom one is configured).
- Spring Data: `findBy*`, `existsBy*`, `count*` read; `save*`, `delete*` write;
  `@Query` JPQL maps entity names to tables; `@Query(nativeQuery = true)` and
  `@Procedure("x")` parse as SQL. `@Modifying` queries write.
- `JdbcTemplate`/`NamedParameterJdbcTemplate`/`JdbcClient` SQL strings,
  `SimpleJdbcCall.withProcedureName("x")`; MyBatis mapper XML statements by
  mapper method id. Parse SQL with the profile matching the datasource driver.
- Flags: `@Value("${a.b}")` and `Environment.getProperty("a.b")` give
  `config:a.b`; `@ConfigurationProperties(prefix = "a")` fields read give
  `config:a.<field>`; `@ConditionalOnProperty` on a bean used in the chain
  gives `config:<name>`; feature-flag SDK checks with literal keys give
  `feature:<key>`.

Database and runtime (README, "database and runtime"):

- `database`: Flyway (`db/migration/V*__*.sql`) and Liquibase SQL
  changesets parse with the SQL profile for the datasource, applied in
  order; prefer them over the entities. Without them, read JPA entities:
  `@Table`, `@Column` (`name`, `nullable`, `columnDefinition`, `length`,
  `precision`, `scale`), `@Id` with
  `@GeneratedValue(strategy = IDENTITY)`, `@JoinColumn` for foreign keys,
  `@Table(indexes, uniqueConstraints)`. A column whose store type the
  source does not state has `type: { "unresolved": "<reason>" }`.
- `driver`: the JDBC artifact (`com.microsoft.sqlserver:mssql-jdbc`,
  `org.postgresql:postgresql`), version from `gradle.lockfile`, else the
  build file; a version managed by the Spring Boot BOM is `null`.
- `settings`: Boot reads `spring.datasource.url`, `username`, `password`
  and `spring.datasource.hikari.*`; cite them in `application.yml` or
  `.properties`. A placeholder (`${INVOICING_DB_CONNECTION}`) adds the
  environment variable it names. `@Value("${a.b}")` reads as named.
- `sign_in`: JDBC URL keywords written in a committed file, never with a
  password on the line: `authentication=ActiveDirectoryDefault` (or
  `ActiveDirectoryManagedIdentity`) is `entra_token`,
  `integratedSecurity=true` is `integrated`; a `username` and `password`
  pair is `sql_login`; the whole URL from one placeholder is `url`.
  Keywords visible in code, or in a committed config file with no secret
  on the line, decide `sign_in`; when the whole connection, credentials
  included, comes from one setting the source never opens up, it is
  `url`.
- `pooling`: literal `spring.datasource.hikari.maximum-pool-size`,
  `minimum-idle`, `connection-timeout`; none written: unresolved.
- `auth.scheme`: `oauth2ResourceServer(o -> o.jwt(...))` is `jwt_bearer`,
  `formLogin` is `cookie_session`, `httpBasic` is `basic`, `x509` is
  `mtls`. Settings: `spring.security.oauth2.resourceserver.jwt.issuer-uri`
  (`issuer`), `jwk-set-uri` (`jwks_url`), `audiences` (`audience`).
  `roles_claim`: `JwtGrantedAuthoritiesConverter.setAuthoritiesClaimName`;
  not set: unresolved.
- `tenancy`: Hibernate `@TenantId` or a `@Filter` enabled for every
  session on a tenant column is `column`; a
  `MultiTenantConnectionProvider` choosing a schema or database per
  tenant is `schema` or `database`.

## 6. Frontend

Not applicable. Thymeleaf or JSP views: record `@Controller` methods returning
view names as endpoints; do not parse templates.

## 7. Known traps

- Multi-module builds: scan every module with sources; a controller in one
  module may call services in another.
- `@RequestMapping` on an abstract base controller is inherited.
- Constants and placeholders in annotations must be folded, never guessed.
- Records and Lombok-generated constructors and getters do not exist in
  source; treat generated members as known by convention, not as calls.
- Spring Security matchers use Ant or path patterns; match routes after
  normalising both sides.

## 8. Test fixtures

| Fixture                                                                                                                       | Expected fragment                                                                                                          |
| ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `@RestController @RequestMapping("/api/invoices")` + `@GetMapping("/{id}")`, `context-path: /billing`                         | `GET billing/api/invoices/{id}`                                                                                            |
| `@PostMapping({"/a", "/b"})`                                                                                                  | two endpoints, `~2` suffix                                                                                                 |
| `@PreAuthorize("hasRole('FINANCE')")`                                                                                         | `auth: ["hasRole('FINANCE')"]`                                                                                             |
| `SecurityFilterChain` with `requestMatchers("/api/public/**").permitAll()`                                                    | matching endpoints get `anonymous`                                                                                         |
| Controller -> `InvoiceService` interface with one `@Service` impl -> `InvoiceRepository extends JpaRepository<Invoice, Long>` | `calls` in order, `db_objects: ["public.invoice"]` (Postgres datasource)                                                   |
| Interface with two impls, no `@Primary`                                                                                       | `unresolved_calls` entry                                                                                                   |
| `@Query(value = "select * from billing.invoices where ...", nativeQuery = true)`                                              | `db_objects: ["billing.invoices"]`                                                                                         |
| `@Scheduled(cron = "0 0 6 * * *")` in `ReminderJob.run`                                                                       | `JOB job/ReminderJob.run`                                                                                                  |
| `@KafkaListener(topics = "${invoicing.topics.created}")`                                                                      | `MESSAGE kafka/<resolved topic>`                                                                                           |
| `@Value("${invoicing.credit-notes.enabled}")` read in the chain                                                               | `flags: ["config:invoicing.credit-notes.enabled"]`                                                                         |
| `@GetMapping("/{id}") InvoiceDto get(@PathVariable long id)` with a `record InvoiceDto(String number, BigDecimal total)`      | `types` InvoiceDto with both fields required, `params` id as `integer`                                                     |
| `@GrpcService InvoiceGrpcService extends InvoiceServiceGrpc.InvoiceServiceImplBase` overriding `getInvoice`                   | `GRPC invoicing.v1.InvoiceService/GetInvoice`, `params: []`                                                                |
| `spring.datasource.url: ${INVOICING_DB_CONNECTION}`, `hikari.maximum-pool-size: 10`, `oauth2ResourceServer(o -> o.jwt(...))`  | settings `spring.datasource.url` and `INVOICING_DB_CONNECTION`, `pooling: { maximum-pool-size: 10 }`, `scheme: jwt_bearer` |

## 9. Done when

- [ ] Every fixture passes and the output validates against the schema.
- [ ] Context path and servlet path are applied.
- [ ] Schedulers, listeners and gRPC methods are present; GRPC routes are
      the `.proto` full names.
- [ ] The project was not built; any restore is recorded.
