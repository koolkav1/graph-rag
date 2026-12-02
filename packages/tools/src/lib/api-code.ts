// TypeScript for the redesign app's API client (D36): names, types from the
// inventory's shapes, sample values for the mock, and literals. Pure
// functions; api-client.ts decides what is generated.

import type { Shape, ShapePrimitive } from './types.js';

const REF = '#/types/';
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

/** Words a generated type may not be called: the globals the client's code uses, and its own names. */
const RESERVED_TYPES = new Set([
  'API_CLIENT',
  'ApiClient',
  'ApiError',
  'InjectionToken',
  'JSON',
  'RequestInit',
  'Response',
  'RestCall',
  'TestBed',
  'URLSearchParams',
  'Array',
  'Boolean',
  'Date',
  'Error',
  'Map',
  'Number',
  'Object',
  'Partial',
  'Promise',
  'Readonly',
  'Record',
  'Set',
  'String',
  'any',
  'boolean',
  'never',
  'null',
  'number',
  'object',
  'string',
  'symbol',
  'undefined',
  'unknown',
  'void',
]);

/**
 * Member names a client method may not have: the network names D31's lint
 * bans as members in screens (so `api.fetch()` would fail there), `then`
 * (an object with it is awaited as a promise) and Object's own members.
 */
export const RESERVED_MEMBERS = new Set([
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'WebTransport',
  'sendBeacon',
  'require',
  'then',
  'constructor',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString',
  'toString',
  'valueOf',
  '__proto__',
]);

const words = (text: string): string[] =>
  text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);

const upperFirst = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);

/** camelCase of any name: `get_invoice` and `GetInvoice` give getInvoice. */
export function camel(text: string): string {
  const parts = words(text);
  if (!parts.length) return '';
  const [first, ...rest] = parts;
  const out =
    first!.charAt(0).toLowerCase() +
    first!.slice(1) +
    rest.map(upperFirst).join('');
  return /^[0-9]/.test(out) ? `n${out}` : out;
}

/**
 * A TypeScript name for an inventory type name: `Invoice[]` gives
 * InvoiceList, `PagedResult<Invoice>` PagedResultOfInvoice,
 * `Billing.Invoice` BillingInvoice. A reserved name gets `Type` after it.
 */
export function typeName(name: string): string {
  const spaced = name
    .replace(/\[\]/g, ' List ')
    .replace(/</g, ' Of ')
    .replace(/,/g, ' And ');
  let out = spaced
    .split(/[^A-Za-z0-9_$]+/)
    .filter(Boolean)
    .map(upperFirst)
    .join('');
  if (!out) out = 'Unnamed';
  if (/^[0-9]/.test(out)) out = `T${out}`;
  return RESERVED_TYPES.has(out) ? `${out}Type` : out;
}

/** A key as TypeScript writes it: bare when it is an identifier, else quoted. */
export const propertyKey = (key: string) =>
  IDENTIFIER.test(key) ? key : JSON.stringify(key);

/** Text for a comment: no end marker, and no @ts- directive that lint would read. */
export function commentText(text: string): string {
  return text
    .replace(/\*\//g, '* /')
    .replace(/@ts-/g, '@ ts-')
    .replace(/\s+/g, ' ')
    .trim();
}

const docLines = (text: string | undefined, pad: string): string[] =>
  text ? [`${pad}/** ${commentText(text)} */`] : [];

/** The name a `$ref` points at, or null for a ref outside `#/types/`. */
export const refName = (ref: string): string | null =>
  ref.startsWith(REF) ? ref.slice(REF.length) : null;

const typesOf = (s: Shape): ShapePrimitive[] =>
  s.type === undefined ? [] : Array.isArray(s.type) ? s.type : [s.type];

const wrap = (ts: string) => (/[|&]/.test(ts) ? `(${ts})` : ts);

/** A shape as a TypeScript type; `named` turns a referenced type's name into its TypeScript name. */
export function shapeType(
  shape: Shape,
  named: (name: string) => string,
  pad = '',
): string {
  if (shape.unresolved) return 'unknown';
  if (shape.$ref) {
    const name = refName(shape.$ref);
    return name === null ? 'unknown' : named(name);
  }
  if (shape.const !== undefined) return JSON.stringify(shape.const);
  if (shape.enum) return shape.enum.map((v) => JSON.stringify(v)).join(' | ');
  if (shape.oneOf)
    return shape.oneOf.map((o) => shapeType(o, named, pad)).join(' | ');
  const out = typesOf(shape).map((t) => {
    switch (t) {
      case 'string':
        return 'string';
      case 'number':
      case 'integer':
        return 'number';
      case 'boolean':
        return 'boolean';
      case 'null':
        return 'null';
      case 'array':
        return shape.items
          ? `${wrap(shapeType(shape.items, named, pad))}[]`
          : 'unknown[]';
      case 'object':
        return objectType(shape, named, pad);
      default:
        return 'unknown';
    }
  });
  return out.length ? [...new Set(out)].join(' | ') : 'unknown';
}

function objectType(
  shape: Shape,
  named: (name: string) => string,
  pad: string,
): string {
  const props = Object.entries(shape.properties ?? {});
  const extra = shape.additionalProperties;
  if (!props.length)
    return typeof extra === 'object'
      ? `Record<string, ${shapeType(extra, named, pad)}>`
      : 'Record<string, unknown>';
  return `{\n${objectMembers(shape, named, `${pad}  `).join('\n')}\n${pad}}`;
}

/** The members of an object shape, one per line, with their comments. */
export function objectMembers(
  shape: Shape,
  named: (name: string) => string,
  pad: string,
): string[] {
  const required = new Set(shape.required ?? []);
  const lines: string[] = [];
  for (const [key, prop] of Object.entries(shape.properties ?? {})) {
    lines.push(...docLines(prop.description, pad));
    lines.push(
      `${pad}${propertyKey(key)}${required.has(key) ? '' : '?'}: ${shapeType(prop, named, pad)};`,
    );
  }
  // Other keys may be there; unknown keeps every member above assignable.
  if (typeof shape.additionalProperties === 'object')
    lines.push(`${pad}[key: string]: unknown;`);
  return lines;
}

/** A named type's declaration: an interface for an object with members, else a type alias. */
export function declaration(
  name: string,
  shape: Shape,
  named: (name: string) => string,
  source: string,
): string {
  const doc = [shape.description, source].filter(Boolean).join(' ');
  const lines = docLines(doc, '');
  const isObject =
    !shape.$ref &&
    !shape.oneOf &&
    !shape.enum &&
    shape.const === undefined &&
    shape.type === 'object' &&
    Object.keys(shape.properties ?? {}).length > 0;
  if (isObject)
    lines.push(
      `export interface ${name} {`,
      ...objectMembers(shape, named, '  '),
      '}',
    );
  else lines.push(`export type ${name} = ${shapeType(shape, named)};`);
  return lines.join('\n');
}

/** Thrown when a type refers to itself through required members only. */
export class SampleCycle extends Error {}

const CYCLE = Symbol('cycle');

/**
 * A sample value of a shape, the same on every run: strings are
 * `<name>-<n>` (or a date, an email, a uuid, a URL for those formats),
 * numbers n * 100, integers n, booleans true, an enum its first value, a
 * union its first non-null member, and an array two items, numbered 1 and 2.
 */
export function sample(
  shape: Shape,
  resolve: (name: string) => Shape | undefined,
  name = 'value',
  n = 1,
  stack: string[] = [],
): unknown {
  const value = sampleOrCycle(shape, resolve, name, n, stack);
  if (value === CYCLE)
    throw new SampleCycle(
      `${stack[0] ?? (shape.$ref ? refName(shape.$ref) : null) ?? name} refers to itself through required members, so no finite sample exists`,
    );
  return value;
}

function sampleOrCycle(
  shape: Shape,
  resolve: (name: string) => Shape | undefined,
  name: string,
  n: number,
  stack: string[],
): unknown {
  if (shape.$ref) {
    const ref = refName(shape.$ref);
    if (ref === null) return null;
    if (stack.includes(ref)) return CYCLE;
    const target = resolve(ref);
    return target === undefined
      ? null
      : sampleOrCycle(target, resolve, name, n, [...stack, ref]);
  }
  if (shape.const !== undefined) return shape.const;
  if (shape.enum) return shape.enum.find((v) => v !== null) ?? null;
  if (shape.oneOf) {
    // A non-null member first; null when each of them needs the type itself.
    const options = shape.oneOf.filter((o) => !nullOnly(o));
    for (const o of options) {
      const v = sampleOrCycle(o, resolve, name, n, stack);
      if (v !== CYCLE) return v;
    }
    return shape.oneOf.some(nullOnly) || !options.length ? null : CYCLE;
  }
  const types = typesOf(shape);
  const t = types.find((x) => x !== 'null') ?? types[0];
  if (types.includes('null') && t !== 'null') {
    const v = sampleOrCycle({ ...shape, type: t }, resolve, name, n, stack);
    return v === CYCLE ? null : v;
  }
  switch (t) {
    case 'string':
      return sampleString(shape.format, name, n);
    case 'integer':
      return n;
    case 'number':
      return n * 100;
    case 'boolean':
      return true;
    case 'array': {
      if (!shape.items) return [];
      const items = [1, 2].map((i) =>
        sampleOrCycle(shape.items!, resolve, name, i, stack),
      );
      return items.includes(CYCLE) ? [] : items;
    }
    case 'object': {
      const required = new Set(shape.required ?? []);
      const out: Record<string, unknown> = {};
      for (const [key, prop] of Object.entries(shape.properties ?? {})) {
        const v = sampleOrCycle(prop, resolve, key, n, stack);
        if (v === CYCLE) {
          if (required.has(key)) return CYCLE;
          continue;
        }
        out[key] = v;
      }
      return out;
    }
    default:
      return null;
  }
}

/** A shape whose only value is null. */
function nullOnly(s: Shape): boolean {
  if (s.const === null) return true;
  if (s.enum) return s.enum.every((v) => v === null);
  const types = typesOf(s);
  return types.length > 0 && types.every((t) => t === 'null');
}

function sampleString(format: string | undefined, name: string, n: number) {
  const slug = words(name).join('-').toLowerCase() || 'value';
  switch (format) {
    case 'date':
      return `2026-01-${String(14 + n).padStart(2, '0')}`;
    case 'date-time':
      return `2026-01-${String(14 + n).padStart(2, '0')}T09:30:00Z`;
    case 'time':
      return '09:30:00';
    case 'email':
      return `${slug}-${n}@example.com`;
    case 'uuid':
      return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    case 'uri':
    case 'url':
      return `https://example.com/${slug}/${n}`;
    default:
      return `${slug}-${n}`;
  }
}

/** A JSON value as a TypeScript literal, indented by `pad`, with bare keys where they are identifiers. */
export function literal(value: unknown, pad = ''): string {
  if (value === undefined) return 'undefined';
  if (value === null || typeof value !== 'object')
    return JSON.stringify(value)
      .replace(/'/g, "\\'")
      .replace(/^"|"$/g, "'")
      .replace(/\\"/g, '"');
  const inner = `${pad}  `;
  if (Array.isArray(value)) {
    if (!value.length) return '[]';
    return `[\n${value.map((v) => `${inner}${literal(v, inner)},`).join('\n')}\n${pad}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (!entries.length) return '{}';
  return `{\n${entries.map(([k, v]) => `${inner}${propertyKey(k)}: ${literal(v, inner)},`).join('\n')}\n${pad}}`;
}

/**
 * The name of a screen's view of the API client (D36): `closeTheMonthApi`,
 * or in Angular the token `CLOSE_THE_MONTH_API`. The lint rule
 * graph-rag-kit/screen-api derives the same name from the screen's folder.
 */
export function viewName(key: string, framework: string): string {
  if (framework === 'angular')
    return `${/^[0-9]/.test(key) ? 'N' : ''}${key.toUpperCase().replace(/-/g, '_')}_API`;
  return `${camel(key)}Api`;
}
