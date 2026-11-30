# Profile: SCIP indexers as the symbol layer

Read the shared contract in [README.md](README.md) first. This profile does
not stand alone: SCIP gives definitions, references and implementations. It
does not know routes, attributes, decorator arguments, DI registrations or
SQL. A framework adapter from the stack's own profile still finds entry points.

## 1. When this profile applies

Prefer SCIP for `calls` and `symbols` when one of these holds:

- The repo is large and the stack profile's own call resolution is slow or
  incomplete (for example a Java repo whose symbol solver misses library
  hierarchies).
- One repo mixes languages with indexers for each.
- You need cross-module references the stack parser cannot follow without the
  build (Gradle/Maven multi-module Java).

Do not prefer it when the stack profile already resolves calls with the
compiler (Roslyn, ts-morph, go/types) and the build or install SCIP needs is
not allowed. `detected`: `scip_indexers` with name and version, `restore` or
`build` actions they required.

## 2. Parser and runtime

| Indexer                                              | Install                                                                               | Licence    | Needs                                                                     |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------- |
| scip-typescript 0.6.2                                | npm `@sourcegraph/scip-typescript`                                                    | Apache-2.0 | Node 22 or 24; `npm install` of the repo first                            |
| scip-python 0.6.8                                    | npm `@sourcegraph/scip-python`                                                        | MIT        | Node; Python 3.10+ sources; installed packages or an `--environment` file |
| scip-java 0.14.2                                     | Maven `org.scip-code:scip-java` (via Coursier) or image `ghcr.io/scip-code/scip-java` | Apache-2.0 | JDK 17+; compiles the project with Gradle/Maven                           |
| scip-dotnet 0.2.16                                   | `dotnet tool install --global scip-dotnet`, or image `sourcegraph/scip-dotnet`        | Apache-2.0 | .NET SDK; restores and compiles projects (unverified which steps exactly) |
| scip-go v0.2.10                                      | `go install github.com/scip-code/scip-go/cmd/scip-go@latest`                          | Apache-2.0 | Go toolchain; module download                                             |
| scip CLI                                             | releases of `github.com/scip-code/scip`                                               | Apache-2.0 | `scip print --json`, `scip lint`, `scip stats`                            |
| `@scip-code/scip` 0.10.0                             | npm (protobuf bindings, on `@bufbuild/protobuf`)                                      | Apache-2.0 | Read `index.scip` from Node                                               |
| `github.com/scip-code/scip/bindings/go/scip` v0.10.0 | Go module                                                                             | Apache-2.0 | Read `index.scip` from Go                                                 |

SCIP and the Java and Go indexers moved to the `scip-code` GitHub
organisation; the TypeScript, Python and .NET indexers are still under
`sourcegraph`. Every indexer except a pure-syntax one needs the repo's
dependencies, and scip-java and scip-dotnet compile. That breaks the "never
build" rule unless a person approves it for this repo: record the approval
and set `detected.build = true`. Run indexers in a throwaway copy of the
checkout so build output never lands in the source tree.

## 3. Entry points

Use the framework adapter from the stack profile (section 3 of
csharp-aspnetcore, java-spring, typescript-node, python-web or go-web)
running on the compiler or parser. The adapter outputs, per endpoint, the
action's file and definition range. Match that to the SCIP definition
occurrence in the same document whose range starts on the action's name: that
gives the SCIP symbol to walk from.

## 4. Call chain resolution

1. Load `index.scip` with the bindings. Index documents by `relative_path`.
2. Definitions: occurrences with the `Definition` bit in `symbol_roles`. Their
   enclosing range (field `enclosing_range`, deprecated, or the newer typed
   enclosing range fields) is the body span.
3. Call edges: a reference occurrence (no `Definition` bit) inside a
   definition's enclosing range is an edge from that definition to the
   referenced symbol, if the referenced symbol is defined in this index
   (not an external package). Keep only method and function symbols (SCIP
   descriptors ending in `().` or `#`-member methods).
4. Interfaces: `SymbolInformation.relationships` with `is_implementation`
   link implementations to the interface method. A call to an interface
   method resolves to the implementation only when exactly one exists or the
   adapter's DI map picks one; otherwise unresolved, as everywhere.
5. Indexers that do not emit enclosing ranges: compute body spans with the
   stack's parser instead (method declaration spans), then attribute
   references by line and column. Check with `scip print --json` on a fixture
   which indexers fill the field; this was not verified per indexer.
6. Convert names: SCIP symbol strings such as
   ``scip-typescript npm invoicing 1.0.0 src/invoices/`invoice.service.ts`/InvoiceService#find().``
   become `InvoiceService.find` per the README naming rule. Keep a map both
   ways for debugging.
7. Ranges are 0-based and half-open: add 1 to start and end lines for `lines`.

## 5. Data access and flags

SCIP has no notion of SQL or config keys. Take `db_objects` and `flags` from
the stack profile, applied to each symbol on the SCIP-derived chain.

## 6. Frontend

SCIP can supply `callers` for frontend profiles: walk references to the
service method back to component definitions. URLs still come from the
frontend profile's own constant folding.

## 7. Known traps

- An index built from a different commit than the snapshot gives wrong lines.
  Index the snapshot commit and record it.
- Generated code (source generators, annotation processors) appears in Java and
  .NET indexes but not in the repo; drop occurrences whose document is not a
  repo file.
- Local symbols (`local 12`) are per document; do not treat them as calls.
- Lambdas and anonymous classes may have no symbol; their references fall into
  the enclosing method's range, which is the behaviour you want.
- `scip print` text output is not stable; use `--json` or the bindings.
- Overloads have distinct SCIP symbols (disambiguator in the descriptor) but
  the same kit name; apply the README `~n` rule only to endpoints.

## 8. Test fixtures

| Fixture                                                                  | Expected fragment                                     |
| ------------------------------------------------------------------------ | ----------------------------------------------------- |
| Pre-built `index.scip` for a two-file TS fixture (controller -> service) | `calls: ["InvoiceService.find"]`, lines shifted by +1 |
| Interface with one implementation (`is_implementation` relationship)     | implementation method in `calls`                      |
| Interface with two implementations                                       | `unresolved_calls` entry                              |
| Reference to an external package symbol                                  | absent from `calls`                                   |
| Index without enclosing ranges                                           | same `calls` as with them (parser fallback)           |
| Symbol string conversion table (TS, Java, Python, Go, C# samples)        | kit names as in the README                            |

Commit the small fixture indexes so tests do not need the indexers installed.

## 9. Done when

- [ ] Every fixture passes and the output validates against the schema.
- [ ] Any build or install the indexer needed is approved and recorded.
- [ ] Results match the stack profile's own `calls` on its fixtures, or the
      differences are explained in the pull request.
