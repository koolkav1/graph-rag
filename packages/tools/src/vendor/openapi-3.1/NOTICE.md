# The OpenAPI 3.1 schema

`schema.json` is the OpenAPI Initiative's JSON Schema for OpenAPI 3.1
documents, as published at <https://spec.openapis.org/oas/3.1/schema/2022-10-07>
(repository OAI/OpenAPI-Specification), under the Apache License 2.0. A copy
of that licence is `LICENSE.upstream`; the upstream repository has no
NOTICE file.

`kit-tools check-contracts` and `validate` check each snapshot's
`contracts/openapi.yaml` against it (D40). The kit's bundles carry it.

Changes made by this kit:

- Each `"$dynamicRef": "#meta"` (four places) is `"$ref": "#/$defs/schema"`:
  ajv 8 resolves that dynamic reference to the wrong definition. The two
  are the same for this schema, which does not validate Schema Objects;
  the kit validates those against JSON Schema 2020-12 itself.
- `$id` is the kit's own, since the file differs from the published one,
  and a `$comment` points here.
- Reformatted with Prettier.
