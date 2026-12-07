// Phase 3 loads the API contract (Phase 8, D40): each endpoint's edge into a
// snapshot gains what the contract says it takes and returns, so the graph
// can answer "what does this endpoint take and return". The contract is
// written from the inventory by a tool, so the graph reads it as a record.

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
          contract: 'openapi.yaml',
          params,
          request: body(op.requestBody),
          response: body((op.responses as Json | undefined)?.default),
        });
      }
    for (const e of (doc['x-entry-points'] as Json[] | undefined) ?? [])
      facts.set(String(e.id), {
        contract: 'openapi.yaml x-entry-points',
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
        out.set(`${r.repo}\0${s}`, `proto/${r.repo}/${f.path}`);
  return out;
}

/** One database object of the data contract, as the properties of its edge into the snapshot (D42). */
export interface DataObjectFacts {
  repo: string;
  name: string;
  type: string;
  props: Props;
}

const columnLine = (c: Json) =>
  `${String(c.name)} ${typeof c.type === 'string' ? c.type : 'unresolved type'}${c.nullable ? ' null' : ' not null'}${c.default !== null && c.default !== undefined ? ` default ${String(c.default)}` : ''}${c.identity ? ' identity' : ''}${c.computed ? ` as ${String(c.computed)}` : ''}`;

/** The database objects of a snapshot's data contract, by `<repo>:<name>`. Empty before Phase 8. */
export function dataFacts(
  paths: Paths,
  label: string,
): Map<string, DataObjectFacts> {
  const out = new Map<string, DataObjectFacts>();
  if (!exists(paths.dataContract(label))) return out;
  const data = readJson<{ databases: Json[] }>(paths.dataContract(label));
  for (const db of data.databases ?? []) {
    const repo = String(db.repo);
    const add = (name: string, type: string, props: Props) =>
      out.set(`${repo}:${name}`, {
        repo,
        name,
        type,
        props: {
          contract: 'data.json',
          engine: String(db.engine),
          type,
          ...props,
        },
      });
    for (const t of (db.tables as Json[]) ?? [])
      add(String(t.name), 'table', {
        columns: ((t.columns as Json[]) ?? []).map(columnLine),
        primary_key:
          ((t.primary_key as Json | null)?.columns as string[]) ?? [],
        foreign_keys: ((t.foreign_keys as Json[]) ?? []).map(
          (k) =>
            `${(k.columns as string[]).join(', ')} -> ${String((k.references as Json).table)}(${((k.references as Json).columns as string[]).join(', ')})`,
        ),
        indexes: ((t.indexes as Json[]) ?? []).map(
          (i) =>
            `${String(i.name)}${i.unique ? ' unique' : ''} (${(i.columns as string[]).join(', ')})`,
        ),
        triggers: (t.triggers as string[]) ?? [],
      });
    for (const v of (db.views as Json[]) ?? [])
      add(String(v.name), 'view', {
        columns: Array.isArray(v.columns) ? (v.columns as string[]) : [],
        definition: (v.definition as string | null) ?? null,
      });
    for (const r of (db.routines as Json[]) ?? [])
      add(String(r.name), String(r.kind), {
        parameters: ((r.parameters as Json[]) ?? []).map(
          (p) =>
            `${String(p.name)} ${String(p.type)}${p.mode === 'in' ? '' : ` ${String(p.mode)}`}`,
        ),
        returns: (r.returns as string | null) ?? null,
        definition: (r.definition as string | null) ?? null,
      });
    for (const g of (db.triggers as Json[]) ?? [])
      add(String(g.name), 'trigger', {
        table: String(g.table),
        events: `${String(g.timing)} ${(g.events as string[]).join(', ')}`,
        definition: (g.definition as string | null) ?? null,
      });
  }
  return out;
}
