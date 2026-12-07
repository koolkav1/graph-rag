# Profile: SQL Server (T-SQL)

Read the shared contract in [README.md](README.md) first.

## 1. When this profile applies

- A repo with role `database`, or any repo with `.sql` files written for SQL
  Server: `*.sqlproj` (SSDT or `Microsoft.Build.Sql`), `CREATE PROCEDURE`,
  `GO` batch separators, `[bracketed]` names, `dbo.` schemas.
- Also called by backend profiles to parse SQL strings found in code.
- `detected`: `dialect: "tsql"`, `parser_version` (for example `TSql170`),
  `sqlproj` files, `compatibility_level` if declared, counts of files parsed
  and failed.

## 2. Parser and runtime

| Package (NuGet)                                       | Licence | Use                          |
| ----------------------------------------------------- | ------- | ---------------------------- |
| `Microsoft.SqlServer.TransactSql.ScriptDom` 180.154.0 | MIT     | T-SQL parser and AST visitor |

Runtime: .NET SDK 10 (LTS) or newer on Linux; a console app. Use the newest
parser class in the package (`TSql170Parser` at the time of writing) with
`initialQuotedIdentifiers: true`. Parse each file with `parser.Parse(reader,
out errors)`; files with errors go to `detected.parse_failures` with the first
error's line, and the extractor continues.

No database connection, no `sqlpackage`, no build of the `.sqlproj`.

## 3. Entry points

A database repo has no HTTP endpoints. Leave `endpoints` empty and fill
`db_objects`. SQL Agent jobs scripted as `sp_add_job`/`sp_add_jobstep` calls
are the exception: emit `JOB job/<job name>` with `action_symbol`
`<job name>:<step name>` and the step's command parsed as SQL for
`db_objects`.

`db_objects[]` per statement type:

| Statement                                | `type`      |
| ---------------------------------------- | ----------- |
| `CREATE [OR ALTER] PROCEDURE`            | `procedure` |
| `CREATE [OR ALTER] FUNCTION` (all kinds) | `function`  |
| `CREATE [OR ALTER] VIEW`                 | `view`      |
| `CREATE [OR ALTER] TRIGGER`              | `trigger`   |
| `CREATE TABLE`                           | `table`     |

Use a `TSqlFragmentVisitor` subclass. Name: `schema.name` with brackets
removed and the declared case kept (`dbo.IssueCreditNote`); a missing schema
is `dbo`. `file` is the defining file. One object defined in several files
(an `ALTER` script after a `CREATE`): keep the last one in path order and list
the others in `detected.redefined`.

**`database`** (README, "database and runtime"), from the same visitor:

| ScriptDom node                                               | Fills                                                                                                                                                                          |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `CreateTableStatement`: `Definition.ColumnDefinitions`       | `columns[]`: `ColumnIdentifier`, `DataType` as written, `NullableConstraintDefinition`, `DefaultConstraint`, `IdentityOptions`, `ComputedColumnExpression`                     |
| `Definition.TableConstraints` and column-level `Constraints` | `UniqueConstraintDefinition` (`IsPrimaryKey` gives `primary_key`, else `unique`), `ForeignKeyConstraintDefinition`, `CheckConstraintDefinition`, `DefaultConstraintDefinition` |
| `AlterTableAddTableElementStatement`                         | columns and constraints added to an existing table, each citing the `ALTER`                                                                                                    |
| `CreateIndexStatement`, `Definition.Indexes`                 | `indexes[]`: `Columns`, `IncludeColumns`, `Unique`, `FilterPredicate` as `where`                                                                                               |
| `ViewStatementBody`                                          | `views[]`: the declared `Columns`, else the select list's column names or aliases; `*` is unresolved                                                                           |
| `ProcedureStatementBody`, `FunctionStatementBody`            | `routines[]`: `Parameters` (`VariableName`, `DataType`, `Value` as `default`, `OUTPUT` gives `inout`), `ReturnType` for functions (`TABLE` for table-valued ones)              |
| `TriggerStatementBody` with a `TriggerObject` on a table     | `triggers[]`: `TriggerType` (`For` and `After` give `after`, `InsteadOf` gives `instead_of`), `TriggerActions`                                                                 |

Visit the `*StatementBody` base classes so that `CREATE`, `ALTER` and
`CREATE OR ALTER` are all covered; the last definition in path order wins,
as for `db_objects`. Database and server (DDL) triggers have no table:
leave them out of `triggers` and list them in `detected.ddl_triggers`.

- Lines: from the fragment's `StartLine` to the line of its last token,
  `ScriptTokenStream[LastTokenIndex]`, plus the line breaks inside that
  token. For a table, the whole `CREATE TABLE`; for a column or constraint
  added by `ALTER TABLE`, that statement.
- An index on an indexed view (a `CREATE UNIQUE CLUSTERED INDEX` on
  `dbo.OpenInvoices`) is recorded with the view as its `table`.
- Expressions (`default`, `computed`, `checks[].expression`, `where`,
  parameter `default`): the source text from the expression's
  `FirstTokenIndex` to its `LastTokenIndex`, trimmed
  (`DEFAULT (sysutcdatetime())` gives `(sysutcdatetime())`). `DataType`
  the same way, brackets removed (`decimal(18, 2)`, `nvarchar(max)`).
- Column names, key columns and `references.table` follow the naming rule
  above; constraint names as declared, `null` when unnamed. `on_delete`
  and `on_update`: `CASCADE`, `SET NULL`, `SET DEFAULT`, `NO ACTION` when
  written, else `null` (not declared; SQL Server has no `RESTRICT`).
- `engine: "sqlserver"`. `version` from the `.sqlproj`'s `DSP` element
  (`Sql160DatabaseSchemaProvider` gives `160`), else an
  `ALTER DATABASE ... SET COMPATIBILITY_LEVEL = 160` script (`160`), else
  `null`; `evidence` cites that line. A repo of `.sql` files with neither
  still has `engine: "sqlserver"`, cited to its first `CREATE`.

## 4. Call chain resolution

Inside a procedure, function, view or trigger body:

- `reads`: every `NamedTableReference` in `FROM`, `JOIN`, `APPLY`, subqueries,
  CTE bodies, `MERGE ... USING`, `EXISTS`. A view read stays the view name;
  do not expand it into its tables.
- `writes`: targets of `INSERT`, `UPDATE`, `DELETE`, `MERGE`, `TRUNCATE`,
  `SELECT ... INTO`. `UPDATE x ... FROM dbo.Invoices x` writes the aliased
  table: resolve aliases.
- `executes`: `EXEC[UTE] schema.proc`, and scalar or table-valued function
  calls on repo objects (`dbo.fn_InvoiceTotal(...)`).
- Ignore CTE names, table variables (`@t`), temp tables (`#t`, `##t`) as
  objects; record temp table use in `detected.temp_tables` only.
- Triggers: `writes` and `reads` from the body; add the parent table to `reads`
  (it fires on it). `called_by` of the parent table is not set.
- Synonyms (`CREATE SYNONYM`): record the target name in place of the synonym
  when both are in the repo.
- Three- and four-part names (`OtherDb.dbo.T`, linked servers): keep the full
  name; they are not repo objects.

`called_by`: after all files are parsed, fill each object's `called_by` with
the objects that list it in `executes`. Backend endpoints that use a procedure
are linked later through endpoint `db_objects`, not here.

## 5. Data access and flags

Dynamic SQL: `EXEC (@sql)`, `EXEC sp_executesql @sql`, `sp_executesql N'...'`
with a literal: parse the literal as a nested script and merge its reads,
writes and executes; the object stays `dynamic_sql: false` only when every
dynamic statement was a literal. Any statement built from variables or
concatenation sets `dynamic_sql: true`, and its reads and writes are unknown:
do not claim the lists are complete. Add `detected.dynamic_sql_objects` with
the names.

Flags: not applicable. Configuration tables read by name (for example
`dbo.FeatureSwitches`) are ordinary reads.

## 6. Frontend

Not applicable.

## 7. Known traps

- `GO` is not T-SQL; the parser handles it as a batch separator. Files using
  `sqlcmd` variables (`$(DatabaseName)`) or `:r` includes fail to parse:
  replace `$(Name)` with a placeholder identifier before parsing and record it.
- `CREATE OR ALTER` and `ALTER` both define the object.
- Name case: SQL Server is usually case-insensitive. Compare names with
  ordinal-ignore-case, output the declared case.
- Deferred name resolution: a procedure can reference a table defined later
  or nowhere; that is still a read.
- Post-deployment scripts (`Script.PostDeployment.sql`) are data, not objects.
- `QUOTED_IDENTIFIER OFF` scripts treat `"x"` as strings; respect the `SET`.

## 8. Test fixtures

| Fixture                                                                                                            | Expected fragment                                                                                         |
| ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `CREATE PROCEDURE dbo.IssueCreditNote` reading `dbo.Invoices`, inserting `dbo.CreditNotes`, `EXEC dbo.LogAudit`    | `{ type: "procedure", reads: ["dbo.Invoices"], writes: ["dbo.CreditNotes"], executes: ["dbo.LogAudit"] }` |
| `dbo.LogAudit` defined in another file                                                                             | its `called_by: ["dbo.IssueCreditNote"]`                                                                  |
| `UPDATE i SET ... FROM [billing].[Invoices] AS i`                                                                  | `writes: ["billing.Invoices"]`                                                                            |
| CTE `WITH open_invoices AS (...)` then `SELECT` from it                                                            | CTE name absent; underlying table in `reads`                                                              |
| `#tmp` and `@t` usage                                                                                              | absent from `reads`/`writes`                                                                              |
| `EXEC sp_executesql N'SELECT * FROM dbo.Customers'`                                                                | `reads` contains `dbo.Customers`, `dynamic_sql: false`                                                    |
| `EXEC ('SELECT * FROM ' + @table)`                                                                                 | `dynamic_sql: true`                                                                                       |
| `CREATE TRIGGER trg_Invoices_Audit ON dbo.Invoices AFTER UPDATE`                                                   | `type: "trigger"`, `reads` includes `dbo.Invoices`                                                        |
| `CREATE VIEW dbo.OpenInvoices`                                                                                     | `type: "view"`                                                                                            |
| File with a syntax error                                                                                           | listed in `detected.parse_failures`; other files still processed                                          |
| Script with `$(Env)` sqlcmd variable                                                                               | parsed after substitution                                                                                 |
| `CREATE TABLE dbo.CreditNotes` with `Id int IDENTITY`, `Total AS (Net + Tax)`, `FOREIGN KEY ... ON DELETE CASCADE` | `identity: true`, `computed: "(Net + Tax)"`, `on_delete: "CASCADE"`                                       |
| `ALTER TABLE dbo.Invoices ADD DueDate date NULL` in another file                                                   | column cites the `ALTER`'s file and lines                                                                 |
| `CREATE INDEX IX_Invoices_Open ON dbo.Invoices (CustomerId) INCLUDE (Total) WHERE Status = 'Open'`                 | `include: ["Total"]`, `where: "Status = 'Open'"`                                                          |
| `dbo.IssueCreditNote @InvoiceId int, @CreditNoteId int OUTPUT`                                                     | parameters `in` and `inout`; also in `db_objects`                                                         |
| `.sqlproj` with `Sql160DatabaseSchemaProvider`                                                                     | `engine: "sqlserver"`, `version: "160"`                                                                   |

## 9. Done when

- [ ] Every fixture passes and the output validates against the schema.
- [ ] Every object type in the table above is covered.
- [ ] `called_by` is filled from `executes`.
- [ ] Dynamic SQL is flagged and never shown as complete.
- [ ] Parse failures are listed, not fatal.
- [ ] Every view, routine and trigger in `database` is in `db_objects`.
