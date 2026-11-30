# Profile: PostgreSQL

Read the shared contract in [README.md](README.md) first.

## 1. When this profile applies

- A repo with role `database`, or `.sql` files written for PostgreSQL:
  migrations (Flyway `V1__*.sql`, Liquibase SQL changesets, `migrations/*.sql`,
  sqitch `deploy/*.sql`), `CREATE FUNCTION ... LANGUAGE plpgsql`, `$$` bodies,
  `CREATE EXTENSION`.
- Also called by backend profiles to parse SQL strings found in code.
- `detected`: `dialect: "postgres"`, `parser` and its PostgreSQL major
  (`libpg-query` 18), migration tool, files parsed and failed.

## 2. Parser and runtime

| Package                                                       | Licence                              | Use                                                                                 |
| ------------------------------------------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------- |
| `libpg-query` 18.3.0 (npm)                                    | MIT (wraps BSD-3-Clause libpg_query) | The real PostgreSQL parser compiled to WebAssembly: `parse`, `parsePlPgSQL`, `scan` |
| `@pgsql/traverse` 18.8.16 (npm, optional)                     | MIT                                  | Walk the JSON AST                                                                   |
| `github.com/pganalyze/pg_query_go/v6` v6.2.5 (Go alternative) | BSD-3-Clause                         | Same parser for Go extractors (cgo)                                                 |

Runtime: Node 24 (WebAssembly; no native build). Call `await loadModule()`
once, then `parseSync`/`parsePlPgSQLSync`. The npm package also publishes
`pg13` to `pg17` dist-tags; pick the major that matches the repo's server
version if it is older and newer syntax would mis-parse.

Python extractors may use `sqlglot` (MIT) for embedded SQL strings; it is not
the PostgreSQL parser, so prefer `libpg-query` for database repos. Do not
redistribute `pglast` (GPL-3.0-or-later) in the kit.

No database connection. Do not run migrations.

## 3. Entry points

A database repo has no HTTP endpoints. Leave `endpoints` empty and fill
`db_objects`. Scheduled jobs defined with `cron.schedule('name', 'spec',
$$ ... $$)` (the pg_cron extension) are the exception: `JOB job/<name>`,
`action_symbol` `pg_cron:<name>`, body parsed for `db_objects`.

| Statement (AST node)                                   | `type`      |
| ------------------------------------------------------ | ----------- |
| `CreateFunctionStmt` with `is_procedure: true`         | `procedure` |
| `CreateFunctionStmt` otherwise                         | `function`  |
| `ViewStmt`, `CreateTableAsStmt` with `objtype` matview | `view`      |
| `CreateTrigStmt`                                       | `trigger`   |
| `CreateStmt`                                           | `table`     |

Name: `schema.name`, unquoted identifiers lower-cased (PostgreSQL folds them),
quoted identifiers kept exactly. A missing schema is `public` unless a
`SET search_path` earlier in the same file names one. Overloaded functions
share a name: output one object per name and list the signatures in
`detected.overloads`. Trigger name: `<table>.<trigger>`; trigger `executes`
is its function.

Migrations: apply files in the tool's order (version number, then file
name). Later `CREATE OR REPLACE` or `ALTER` replaces earlier definitions; a
`DROP` removes the object. `file` is the last defining file.

## 4. Call chain resolution

SQL bodies:

- `LANGUAGE sql` functions and views: the body is SQL; parse it with `parse`.
- `LANGUAGE plpgsql`: `parsePlPgSQL` on the whole `CREATE FUNCTION`
  statement. It returns PL/pgSQL statements; embedded SQL appears as query
  text (`PLpgSQL_stmt_execsql`, `PLpgSQL_expr`). Parse each query text with
  `parse` and merge.
- `reads`: `RangeVar` in `FROM`, `JOIN`, subqueries, CTE bodies, `EXISTS`,
  `USING`, and `RETURNS TABLE` queries. CTE names are not objects.
- `writes`: `InsertStmt`, `UpdateStmt`, `DeleteStmt`, `MergeStmt` targets,
  `TRUNCATE`, `SELECT INTO`/`CREATE TABLE AS`.
- `executes`: `CALL proc()`, `PERFORM fn()`, `FuncCall` nodes whose name is a
  repo function. Skip built-in functions (anything not defined in the repo).
- Temporary tables (`CREATE TEMP TABLE`) are not objects.
- `called_by`: fill from `executes` after all files are parsed.

## 5. Data access and flags

Dynamic SQL: `EXECUTE` in PL/pgSQL (`PLpgSQL_stmt_dynexecute`) and
`format(...)`-built queries. A literal string argument can be parsed and
merged. Anything built from variables sets `dynamic_sql: true`; reads and
writes are then unknown, so never present them as complete. List the objects in
`detected.dynamic_sql_objects`.

Flags: not applicable.

## 6. Frontend

Not applicable.

## 7. Known traps

- Dollar quoting with tags (`$body$ ... $body$`) is handled by the parser; do
  not split files on `;` yourself.
- Migration tools add non-SQL syntax: Liquibase `--changeset` comments are
  fine; Flyway placeholders `${schema}` must be replaced before parsing
  (record the substitution).
- `psql` meta-commands (`\set`, `\i`) fail to parse; strip lines starting with
  `\` and record them.
- Row-level security policies (`CREATE POLICY`) reference functions; add those
  to the table's `detected.policies`, not to `db_objects`.
- `search_path` changes inside a function body (`SET search_path = billing`)
  change name resolution for that body.
- Extension objects (`pgcrypto` functions) are not repo objects.

## 8. Test fixtures

| Fixture                                                                                                                                                          | Expected fragment                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `CREATE FUNCTION billing.issue_credit_note(...) LANGUAGE plpgsql` reading `billing.invoices`, inserting `billing.credit_notes`, `PERFORM billing.log_audit(...)` | `{ type: "function", reads: ["billing.invoices"], writes: ["billing.credit_notes"], executes: ["billing.log_audit"] }` |
| `CREATE PROCEDURE billing.close_period() LANGUAGE sql`                                                                                                           | `type: "procedure"`                                                                                                    |
| `CREATE VIEW billing.open_invoices AS SELECT ... FROM billing.invoices`                                                                                          | `type: "view"`, `reads: ["billing.invoices"]`                                                                          |
| `CREATE TRIGGER invoices_audit AFTER UPDATE ON billing.invoices EXECUTE FUNCTION billing.audit()`                                                                | `name: "billing.invoices.invoices_audit"`, `executes: ["billing.audit"]`                                               |
| `"Invoices"` quoted vs `Invoices` unquoted                                                                                                                       | names `public.Invoices` and `public.invoices`                                                                          |
| `EXECUTE format('DELETE FROM %I', tbl)`                                                                                                                          | `dynamic_sql: true`                                                                                                    |
| V1 creates a function, V3 replaces it                                                                                                                            | one object, `file` = V3                                                                                                |
| WITH CTE                                                                                                                                                         | CTE name absent from `reads`                                                                                           |
| File with `\set` line                                                                                                                                            | parsed after stripping; recorded                                                                                       |

## 9. Done when

- [ ] Every fixture passes and the output validates against the schema.
- [ ] PL/pgSQL bodies are parsed, not skipped.
- [ ] Migration order is applied.
- [ ] Dynamic SQL is flagged and never shown as complete.
- [ ] Parse failures are listed, not fatal.
