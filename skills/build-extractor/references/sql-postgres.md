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

**`database`** (README, "database and runtime"), from the same `parse`
output, with migrations applied in order:

| AST node                                                 | Fills                                                                                                                                                                   |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CreateStmt`: `tableElts` `ColumnDef`                    | `columns[]`: `colname`, `typeName` as written, `Constraint` by `contype`: `CONSTR_NOTNULL`, `CONSTR_DEFAULT`, `CONSTR_IDENTITY`, `CONSTR_GENERATED` (`computed`)        |
| `CreateStmt`: table and column `Constraint`              | `CONSTR_PRIMARY`, `CONSTR_UNIQUE`, `CONSTR_FOREIGN` (`pktable`, `pk_attrs`, `fk_del_action`, `fk_upd_action`), `CONSTR_CHECK`                                           |
| `AlterTableStmt` with `AT_AddColumn`, `AT_AddConstraint` | columns and constraints added later, each citing the `ALTER`; `AT_DropColumn` and `AT_DropConstraint` remove                                                            |
| `IndexStmt`                                              | `indexes[]`: `idxname`, `relation`, `indexParams`, `indexIncludingParams`, `unique`, `whereClause`                                                                      |
| `ViewStmt`                                               | `views[]`: `aliases`, else the target list's names (`ResTarget.name`, else the column); `*` is unresolved                                                               |
| `CreateFunctionStmt`                                     | `routines[]`: `FunctionParameter` (`FUNC_PARAM_IN`, `OUT`, `INOUT`; `VARIADIC` is `in`; `TABLE` columns go to `returns`), `defexpr` as `default`, `returnType`          |
| `CreateTrigStmt`                                         | `triggers[]`: `timing` bits (`BEFORE`, `INSTEAD`, else `after`), `events` bits (insert, update, delete; a `TRUNCATE`-only trigger goes to `detected.truncate_triggers`) |

- Lines: `RawStmt.stmt_location` and `stmt_len` are byte offsets into the
  UTF-8 file; convert both ends to lines. A column or constraint added by
  `ALTER TABLE` cites that statement.
- Expressions and types: the AST gives a node's start (`location`), not
  its end. Run `scan` on the statement and take the tokens from that
  location up to the `,` or `)` that closes it at the same depth, or the
  next constraint keyword; write that source text trimmed
  (`DEFAULT now()` gives `now()`, `numeric(12, 2)`). Do not write
  `deparse` output: it is not the source.
- Names as in `db_objects`: unquoted identifiers folded to lower case,
  `public` when no schema and no `search_path`. A trigger's `name` is
  `<schema>.<table>.<trigger>`, as in `db_objects`, and `table` is
  `<schema>.<table>`. Routine names are unique, so for overloaded
  functions record the first overload in path and line order and list the
  others' signatures in `detected.overloaded_routines`. This is a known
  limit: the other overloads' parameters are not in `database`.
- `identity: true` for `GENERATED ... AS IDENTITY` and for `serial`,
  `bigserial` and `smallserial`, whose type stays as written.
  `fk_del_action` and `fk_upd_action` are letters: `c` `CASCADE`, `n`
  `SET NULL`, `d` `SET DEFAULT`, `r` `RESTRICT`; `a` is also the default,
  so it gives `NO ACTION` only when the constraint's tokens spell it, else
  `null` (not declared).
- `engine: "postgres"`. `version`: the server major the repo declares for
  its migrations (for example the `postgres:17` image in the compose file
  the migration tool runs against), cited; else `null`. The `libpg-query`
  major you parse with is not a declaration. `evidence` cites the first
  migration when no version is declared.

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
| `CREATE TABLE billing.credit_notes (id bigint GENERATED ALWAYS AS IDENTITY, total numeric(12, 2) NOT NULL DEFAULT 0, ...)`                                       | `identity: true`; `type: "numeric(12, 2)"`, `nullable: false`, `default: "0"`                                          |
| V2 `ALTER TABLE billing.invoices ADD COLUMN due_date date`                                                                                                       | column cites V2's lines                                                                                                |
| `CREATE UNIQUE INDEX ... ON billing.invoices (number) WHERE status <> 'void'`                                                                                    | `unique: true`, `where: "status <> 'void'"`                                                                            |
| Two overloads of `billing.log_audit`                                                                                                                             | one `routines` entry (the first), the other signature in `detected.overloaded_routines`                                |

## 9. Done when

- [ ] Every fixture passes and the output validates against the schema.
- [ ] PL/pgSQL bodies are parsed, not skipped.
- [ ] Migration order is applied.
- [ ] Dynamic SQL is flagged and never shown as complete.
- [ ] Parse failures are listed, not fatal.
- [ ] Every view, routine and trigger in `database` is in `db_objects`.
