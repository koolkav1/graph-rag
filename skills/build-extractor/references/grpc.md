# gRPC methods and calls

Read this when a repo serves gRPC (a `.proto` with `service` blocks, a
gRPC server library) or calls it through generated clients. It extends the
shared contract in [README.md](README.md); each stack profile says where
its stack declares services or hides calls.

## Names

- A gRPC method's route is its full name from the `.proto`:
  `<package.Service>/<Method>` (`invoicing.v1.InvoiceService/GetInvoice`),
  case kept, no leading slash. The `package` statement and the `service` and
  `rpc` names give it; a file without `package` gives `<Service>/<Method>`.
  Names of generated code (`csharp_namespace`, `java_package`,
  `go_package`, a language's method casing) are only for finding which
  `.proto` service a class or function belongs to.
- Read `.proto` files with a compiler: `protoc --descriptor_set_out=<file>`
  with `--include_imports --include_source_info`, or `buf build -o <file>`.
  Source info gives each message's lines.
- Endpoint and call verbs are exactly `GRPC`. The join links a call to the
  endpoint with the same whole, case-sensitive name and nothing else; a name
  that differs only in case shows as `grpc_name_case` in the join.

## Endpoints

- One endpoint per rpc the server implements, `params: []`. An rpc of a
  served service that the server leaves unimplemented goes, by its full
  name, in `detected.grpc_unimplemented`: Phase 8 copies the service's
  `.proto` as its contract and fails an rpc that is neither (D40).
- `request_type` and `response_type` are the input and output message full
  names (`invoicing.v1.GetInvoiceRequest`). A streaming method names its
  messages and is listed in `detected.grpc_streaming`.
- `types`: one entry per message, by full name; `file` is the `.proto`,
  `lines` from source info. Shapes follow the protobuf JSON mapping, with
  each field's `json_name` (lowerCamelCase) as its property name:

  | Protobuf                                    | Shape                                      |
  | ------------------------------------------- | ------------------------------------------ |
  | `int64`, `sint64`, `sfixed64`               | `{ "type": "string", "format": "int64" }`  |
  | `uint64`, `fixed64`                         | `{ "type": "string", "format": "uint64" }` |
  | `int32`, `uint32` and the other 32-bit ints | `integer`                                  |
  | `float`, `double`                           | `number`                                   |
  | `bytes`                                     | `string`, `format: byte`                   |
  | enum                                        | `string` with `enum` of the value names    |
  | `repeated T`                                | array of `T`                               |
  | `map<K, V>`                                 | object with `additionalProperties` of `V`  |
  | `google.protobuf.Timestamp`                 | `string`, `format: date-time`              |
  | `Duration`, `FieldMask`                     | `string`                                   |
  | wrappers (`StringValue`...)                 | the wrapped type plus `"null"`             |
  | `Empty`, `Struct`                           | `object`                                   |
  | `Any`, `Value`                              | `{ "unresolved": "<reason>" }`             |
  | another message                             | `{ "$ref": "#/types/<full name>" }`        |

  `required` means present once decoded (a decoder fills the zero values
  JSON omits): plain scalars, enums, `repeated` and `map` fields. `optional`
  fields, message fields and `oneof` members are optional; each `oneof`
  member names its group in `description`.

## Frontend calls

A call through a generated client is an `http_calls` entry with verb
`GRPC` and `url_pattern` the full name, without a base URL. It is
`resolved: true` only when the full name was read from the generated code
in this table. Ids, wrappers and `callers` follow README "Frontend URLs".

| Generator (version checked)                                          | Where the full name is                                                                                                   |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `protoc-gen-grpc-web` 2.1.1 (grpc-web GitHub release; npm has 1.5.0) | The literal `'/invoicing.v1.InvoiceService/GetInvoice'` in each client method; with `commonjs+dts`, in `_grpc_web_pb.js` |
| `@bufbuild/protoc-gen-es` 2.17.0 (Connect-ES 2)                      | `@generated from rpc invoicing.v1.InvoiceService.GetInvoice` above each key of the `GenService` type                     |
| `@connectrpc/protoc-gen-connect-es` 1.7.0                            | `typeName: "invoicing.v1.InvoiceService"` plus each method's `name: "GetInvoice"`                                        |
| `@protobuf-ts/plugin` 2.11.1                                         | `new ServiceType("invoicing.v1.InvoiceService", [{ name: "GetInvoice" }])`; the client method reads `this.methods[<i>]`  |
| `@connectrpc/protoc-gen-connect-query` 2.3.1                         | `export const getInvoice = InvoiceService.method.getInvoice` (the protoc-gen-es service)                                 |

When protoc-gen-es comments are stripped, decode the `fileDesc("<base64>")`
string with `fromBinary(FileDescriptorProtoSchema, base64Decode(s))`
(`@bufbuild/protobuf` 2.17.0: `fromBinary` from the root, `base64Decode`
from `/wire`, `FileDescriptorProtoSchema` from `/wkt`). Service `n` of the
file is `serviceDesc(file, n)`; its methods come in the order of the
generated keys.

When the generated code is not in the checkout (generated at build time,
or imported from a package), generate it into a temporary folder outside
the checkout from the repo's `.proto` with the generator and version the
repo pins (`buf.gen.yaml`, `package.json`), read the names there, and set
`detected.grpc_generated` to how. With no `.proto` or no pinned generator,
calls are `resolved: false` and `detected.grpc_generated` says why; the
pull request names the gap. For a generator not in the table, find the
full name in its output the same way, or report it unsupported.

What is a call: a method called on a client built from a generated service
(`createClient`, and Connect-ES 1's `createPromiseClient` and
`createCallbackClient`, given `InvoiceService`; grpc-web's
`new InvoiceServiceClient(...)` and `new InvoiceServicePromiseClient(...)`;
protobuf-ts's `new InvoiceServiceClient(transport)`), or a Connect-Query
hook or query-options helper given a generated method
(`useQuery(getInvoice, input)`). Follow the client through fields,
injection and context to the expression that builds it. With the service
unknown, write `{service}/<method as written>` and `resolved: false`. A repo
service wrapping the client is a wrapper (README "Frontend URLs").

What is configuration: transports (`createConnectTransport`,
`createGrpcWebTransport`, `GrpcWebFetchTransport`, a grpc-web client's
`hostname`) and interceptors. They produce no calls; record base URLs in
`detected.base_urls` and the transports in `detected.grpc_transports`.

Calls through other clients in the same app (a REST sign-in) stay HTTP
calls, and so does a hand-written `fetch` POST to a gRPC path.
