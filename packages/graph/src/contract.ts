// Phase 3 loads the API contract (Phase 8, D40): each endpoint's edge into a
// snapshot gains what the contract says it takes and returns, so the graph
// can answer "what does this endpoint take and return". The contract is
// written from the inventory by a tool, so the graph reads it as a record.

import { join } from 'node:path';
import {
  exists,
  type Paths,
  type ProtoIndex,
  readJson,
  readYaml,
} from '@graph-rag-kit/tools/lib';
import type { Props } from './model.js';

type Json = Record<string, unknown>;

const REF = '#/components/schemas/';
/** The contract's own bookkeeping, not part of a shape. */
const BOOKKEEPING = new Set(['x-evidence', 'x-library', 'x-repos']);

/** A schema with its component refs written out (a ref seen before on the way stays a ref), without the contract's bookkeeping. */
function inline(
  schema: unknown,
  components: Json,
  seen: string[] = [],
): unknown {
  if (Array.isArray(schema))
    return schema.map((s) => inline(s, components, seen));
  if (!schema || typeof schema !== 'object') return schema;
  const s = schema as Json;
  if (typeof s.$ref === 'string' && s.$ref.startsWith(REF)) {
    const name = s.$ref.slice(REF.length);
    const target = components[name];
    if (target && !seen.includes(name)) {
      const { $ref: _ref, ...rest } = s;
      return {
        ...(inline(target, components, [...seen, name]) as Json),
        ...(inline(rest, components, seen) as Json),
      };
    }
  }
  const out: Json = {};
  for (const [k, v] of Object.entries(s))
    if (!BOOKKEEPING.has(k)) out[k] = inline(v, components, seen);
  return out;
}

/** What each endpoint of a snapshot takes and returns, by endpoint id, as edge properties. Empty before Phase 8. */
export function contractFacts(paths: Paths, label: string): Map<string, Props> {
  const facts = new Map<string, Props>();
  if (exists(paths.openapi(label))) {
    const doc = readYaml<Json>(paths.openapi(label));
    const components =
      ((doc.components as Json | undefined)?.schemas as Json | undefined) ?? {};
    const body = (x: unknown) => {
      const schema = (
        ((x as Json | undefined)?.content as Json | undefined)?.[
          'application/json'
        ] as Json | undefined
      )?.schema;
      return schema ? JSON.stringify(inline(schema, components)) : null;
    };
    for (const item of Object.values((doc.paths as Json | undefined) ?? {}))
      for (const op of Object.values((item as Json) ?? {}) as Json[]) {
        const params = ((op.parameters as Json[] | undefined) ?? []).map(
          (p) =>
            `${String(p.in)} ${String(p.name)}${p.required ? '' : '?'}: ${JSON.stringify(inline(p.schema, components))}`,
        );
        facts.set(String(op.operationId), {
          contract: 'openapi',
          params,
          request: body(op.requestBody),
          response: body((op.responses as Json | undefined)?.default),
        });
      }
    for (const e of (doc['x-entry-points'] as Json[] | undefined) ?? [])
      facts.set(String(e.id), {
        contract: 'openapi x-entry-points',
        params: [],
        request: e.request
          ? JSON.stringify(inline(e.request, components))
          : null,
        response: e.response
          ? JSON.stringify(inline(e.response, components))
          : null,
      });
  }
  return facts;
}

/** The copied .proto file that declares a gRPC service, as `proto/<repo>/<path>`, by service full name. */
export function protoFiles(paths: Paths, label: string): Map<string, string> {
  const out = new Map<string, string>();
  if (!exists(paths.protoIndex(label))) return out;
  const index = readJson<ProtoIndex>(paths.protoIndex(label));
  for (const r of index.repos)
    for (const f of r.files)
      for (const s of f.services)
        out.set(
          `${r.repo}\0${s}`,
          join('proto', r.repo, f.path).split('\\').join('/'),
        );
  return out;
}
