// Type shapes (D14, D36): an extractor may add `types` (the shape of every
// type an endpoint names) and per-endpoint `params` to its inventory. The
// mock API of the redesign app is generated from them. A committed inventory
// is frozen once its snapshot has work recorded, so shapes are added later by
// `extract-types`, which proves that nothing else in the inventory changed;
// `extract-data` adds the database and runtime sections the same way, and
// the helpers below that compare inventories leave all four out.

import { createHash } from 'node:crypto';
import { loadConfig } from './config.js';
import { loadBrief } from './design.js';
import { exists } from './io.js';
import type { Paths } from './paths.js';
import { loadInventories } from './snapshot.js';
import type { Endpoint, Inventory, Shape, TypeShape } from './types.js';

const REF = '#/types/';

/** Every `$ref` in a shape, in order. */
export function refsOf(shape: Shape): string[] {
  const out: string[] = [];
  const walk = (s: Shape) => {
    if (s.$ref) out.push(s.$ref);
    for (const p of Object.values(s.properties ?? {})) walk(p);
    if (s.items) walk(s.items);
    if (typeof s.additionalProperties === 'object')
      walk(s.additionalProperties);
    for (const o of s.oneOf ?? []) walk(o);
  };
  walk(shape);
  return out;
}

/** Paths of shapes that say nothing: no type, ref, enum, const, oneOf or unresolved reason. */
export function emptyShapes(shape: Shape, at: string): string[] {
  const out: string[] = [];
  const walk = (s: Shape, path: string) => {
    if (
      s.type === undefined &&
      s.$ref === undefined &&
      s.enum === undefined &&
      s.const === undefined &&
      s.oneOf === undefined &&
      s.unresolved === undefined
    )
      out.push(path);
    for (const [k, p] of Object.entries(s.properties ?? {}))
      walk(p, `${path}.${k}`);
    if (s.items) walk(s.items, `${path}[]`);
    if (typeof s.additionalProperties === 'object')
      walk(s.additionalProperties, `${path}{}`);
    (s.oneOf ?? []).forEach((o, i) => walk(o, `${path}|${i}`));
  };
  walk(shape, at);
  return out;
}

/** Every `unresolved` reason inside a shape, without following refs. */
export function unresolvedReasons(shape: Shape): string[] {
  const out: string[] = [];
  const walk = (s: Shape) => {
    if (s.unresolved) out.push(s.unresolved);
    for (const p of Object.values(s.properties ?? {})) walk(p);
    if (s.items) walk(s.items);
    if (typeof s.additionalProperties === 'object')
      walk(s.additionalProperties);
    for (const o of s.oneOf ?? []) walk(o);
  };
  walk(shape);
  return out;
}

/**
 * Every type the endpoints reach, keyed by repo and inventory name: the
 * types they name, their parameters' refs, and what those refer to, all
 * the way down. Shared by the API client (D36) and the API contract (D40).
 */
export function reachableTypes(
  items: { inv: Inventory; endpoint: Endpoint }[],
): Map<string, { inv: Inventory; name: string }> {
  const reached = new Map<string, { inv: Inventory; name: string }>();
  const visit = (inv: Inventory, name: string) => {
    const key = `${inv.repo}\0${name}`;
    if (reached.has(key)) return;
    reached.set(key, { inv, name });
    const t = inv.types?.find((x) => x.name === name);
    for (const ref of t ? refsOf(t.schema) : [])
      if (ref.startsWith(REF)) visit(inv, ref.slice(REF.length));
  };
  for (const { inv, endpoint } of items) {
    for (const name of typeNamesOf(endpoint)) visit(inv, name);
    for (const p of endpoint.params ?? [])
      for (const ref of refsOf(p.schema))
        if (ref.startsWith(REF)) visit(inv, ref.slice(REF.length));
  }
  return reached;
}

/** Names of the types an endpoint needs: its request and response types. */
export const typeNamesOf = (e: Endpoint): string[] =>
  [e.request_type, e.response_type].filter(
    (t): t is string => typeof t === 'string' && t.length > 0,
  );

const placeholders = (route: string) =>
  [...route.matchAll(/\{\*?([^}]+)\}/g)].map((m) => m[1]!);

/**
 * What the schema cannot say about `types` and `params`: names are unique,
 * every `$ref` names a type of the same inventory, every type an endpoint
 * names has a shape once the inventory has a `types` section, and path
 * parameters are the route's placeholders.
 */
export function shapeProblems(inv: Inventory): string[] {
  const problems: string[] = [];
  const types = inv.types;
  if (types) {
    const names = new Set<string>();
    for (const t of types) {
      if (names.has(t.name)) problems.push(`types: ${t.name} appears twice`);
      names.add(t.name);
    }
    for (const t of types)
      for (const ref of refsOf(t.schema))
        if (!names.has(ref.slice(REF.length)))
          problems.push(
            `types: ${t.name} refers to ${ref}, which is not in types`,
          );
    for (const e of inv.endpoints ?? []) {
      for (const name of typeNamesOf(e))
        if (!names.has(name))
          problems.push(
            `${e.id ?? e.action_symbol}: ${name} has no entry in types`,
          );
      // An extractor that writes shapes writes params too: [] means none,
      // a missing list means they were never extracted.
      if (!e.params)
        problems.push(
          `${e.id ?? e.action_symbol}: no params, though the inventory has types (an endpoint without parameters has params: [])`,
        );
    }
    for (const t of types)
      for (const at of emptyShapes(t.schema, t.name))
        problems.push(
          `types: ${at} is an empty shape; write { "unresolved": "<reason>" } when the compiler cannot tell`,
        );
  }
  const known = new Set((types ?? []).map((t) => t.name));
  for (const e of inv.endpoints ?? []) {
    if (!e.params) continue;
    const who = e.id ?? e.action_symbol;
    const seen = new Set<string>();
    for (const p of e.params) {
      for (const at of emptyShapes(p.schema, `param ${p.name}`))
        problems.push(
          `${who}: ${at} is an empty shape; write { "unresolved": "<reason>" } when the compiler cannot tell`,
        );
      const key = `${p.in} ${p.name}`;
      if (seen.has(key)) problems.push(`${who}: param ${key} appears twice`);
      seen.add(key);
      for (const ref of refsOf(p.schema))
        if (!known.has(ref.slice(REF.length)))
          problems.push(
            `${who}: param ${p.name} refers to ${ref}, which is not in types`,
          );
    }
    const inRoute = new Set(placeholders(e.route));
    const pathParams = new Set(
      e.params.filter((p) => p.in === 'path').map((p) => p.name),
    );
    for (const name of inRoute)
      if (!pathParams.has(name))
        problems.push(
          `${who}: route ${e.route} has {${name}} but no path param ${name}`,
        );
    for (const name of pathParams)
      if (!inRoute.has(name))
        problems.push(`${who}: path param ${name} is not in route ${e.route}`);
  }
  return problems;
}

/**
 * The inventory without what extract-types and extract-data may add or
 * ignore: types, params, database, runtime, endpoint ids and the
 * extractor's version.
 */
export function withoutShapes(inv: Inventory): unknown {
  const copy = structuredClone(inv) as Inventory & Record<string, unknown>;
  delete copy.types;
  delete copy.database;
  delete copy.runtime;
  stripDataDetected(copy);
  copy.extractor = { ...copy.extractor, version: '' };
  copy.endpoints = copy.endpoints?.map((e) => {
    const { id: _id, params: _params, ...rest } = e;
    return rest as Endpoint;
  });
  return copy;
}

/** The keys of `detected` that extract-data brings with the database section: triggers and overloads kept out of it. */
export const DATA_DETECTED = [
  'ddl_triggers',
  'truncate_triggers',
  'overloaded_routines',
] as const;

function stripDataDetected(inv: Inventory): void {
  if (!inv.detected) return;
  for (const k of DATA_DETECTED) delete inv.detected[k];
  if (!Object.keys(inv.detected).length) delete inv.detected;
}

/** True when two inventories differ only in what extract-types and extract-data add (types, params, database, runtime). */
export function onlyShapesDiffer(before: Inventory, after: Inventory): boolean {
  const strip = (inv: Inventory) => {
    const copy = structuredClone(inv);
    delete copy.types;
    delete copy.database;
    delete copy.runtime;
    stripDataDetected(copy);
    for (const e of copy.endpoints ?? []) delete e.params;
    return copy;
  };
  return jsonDifferences(strip(before), strip(after), 1).length === 0;
}

/** Paths at which two JSON values differ, at most `limit` of them. */
export function jsonDifferences(
  a: unknown,
  b: unknown,
  limit = 10,
  path = '',
): string[] {
  const out: string[] = [];
  const visit = (x: unknown, y: unknown, at: string) => {
    if (out.length >= limit) return;
    if (Object.is(x, y)) return;
    const bothObjects =
      x !== null &&
      y !== null &&
      typeof x === 'object' &&
      typeof y === 'object';
    if (!bothObjects || Array.isArray(x) !== Array.isArray(y)) {
      out.push(at || '(root)');
      return;
    }
    if (Array.isArray(x) && Array.isArray(y)) {
      if (x.length !== y.length) {
        out.push(`${at || '(root)'} (${x.length} items, now ${y.length})`);
        return;
      }
      x.forEach((v, i) => visit(v, y[i], `${at}[${i}]`));
      return;
    }
    const xo = x as Record<string, unknown>;
    const yo = y as Record<string, unknown>;
    for (const k of [
      ...new Set([...Object.keys(xo), ...Object.keys(yo)]),
    ].sort())
      visit(xo[k], yo[k], at ? `${at}.${k}` : k);
  };
  visit(a, b, path);
  return out;
}

/**
 * The committed inventory with the fresh run's types and params. Refuses
 * when the fresh run differs from the committed one in anything else, since
 * a committed inventory is frozen once its snapshot has work recorded.
 */
export function mergeShapes(
  committed: Inventory,
  fresh: Inventory,
): { inventory: Inventory } | { problems: string[] } {
  if (!fresh.types)
    return {
      problems: [
        'the extractor wrote no types section; extend it as the build-extractor skill\'s "Types and parameters" section says',
      ],
    };
  const differences = jsonDifferences(
    withoutShapes(committed),
    withoutShapes(fresh),
  );
  if (differences.length)
    return {
      problems: differences.map(
        (d) =>
          `${d} differs from the committed inventory; extract-types may only add types and params (fix the extractor so it gives the same facts as before)`,
      ),
    };
  // The extractor record stays the committed one: it describes the facts,
  // and the graph's hash of this file must not move (graph-inputs.ts).
  const inventory = structuredClone(committed);
  inventory.types = [...fresh.types].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  inventory.endpoints = committed.endpoints?.map((e, i) => {
    const params = fresh.endpoints?.[i]?.params;
    const { params: _old, ...rest } = e;
    return params ? { ...rest, params } : rest;
  });
  return { inventory };
}

export interface ShapeGap {
  endpoint: string;
  repo: string;
  /** Why the mock API cannot serve it yet. */
  reason: string;
  /** True when the extractor must change (no types section, or a missing entry); false when the type is unresolved. */
  extractor: boolean;
}

/** Shapes the named endpoints still lack, from the snapshot's inventories. */
export function shapeGaps(
  inventories: Inventory[],
  endpointIds: string[],
): ShapeGap[] {
  const gaps: ShapeGap[] = [];
  for (const id of endpointIds) {
    const inv = inventories.find((i) =>
      (i.endpoints ?? []).some((e) => e.id === id),
    );
    if (!inv) {
      gaps.push({
        endpoint: id,
        repo: '?',
        reason: 'not in the snapshot inventory',
        extractor: true,
      });
      continue;
    }
    const e = inv.endpoints!.find((x) => x.id === id)!;
    if (!inv.types) {
      gaps.push({
        endpoint: id,
        repo: inv.repo,
        reason: `the ${inv.repo} inventory has no types section`,
        extractor: true,
      });
      continue;
    }
    const byName = new Map<string, TypeShape>(
      inv.types.map((t) => [t.name, t]),
    );
    if (!e.params)
      gaps.push({
        endpoint: id,
        repo: inv.repo,
        reason: 'it has no params',
        extractor: true,
      });
    for (const p of e.params ?? []) {
      const unresolved = unresolvedIn(p.schema, byName);
      if (unresolved)
        gaps.push({
          endpoint: id,
          repo: inv.repo,
          reason: `param ${p.name} is unresolved: ${unresolved}`,
          extractor: false,
        });
    }
    for (const name of typeNamesOf(e)) {
      const t = byName.get(name);
      if (!t)
        gaps.push({
          endpoint: id,
          repo: inv.repo,
          reason: `${name} has no shape`,
          extractor: true,
        });
      else {
        const unresolved = unresolvedIn(t.schema, byName);
        if (unresolved)
          gaps.push({
            endpoint: id,
            repo: inv.repo,
            reason: `${name} is unresolved: ${unresolved}`,
            extractor: false,
          });
      }
    }
  }
  return gaps;
}

/** The first `unresolved` reason reachable from a shape, following refs. */
function unresolvedIn(
  shape: Shape,
  byName: Map<string, TypeShape>,
  seen = new Set<string>(),
): string | null {
  if (shape.unresolved) return shape.unresolved;
  const children = [
    ...Object.values(shape.properties ?? {}),
    ...(shape.items ? [shape.items] : []),
    ...(typeof shape.additionalProperties === 'object'
      ? [shape.additionalProperties]
      : []),
    ...(shape.oneOf ?? []),
  ];
  for (const c of children) {
    const r = unresolvedIn(c, byName, seen);
    if (r) return r;
  }
  if (shape.$ref) {
    const name = shape.$ref.slice(REF.length);
    if (seen.has(name)) return null;
    seen.add(name);
    const t = byName.get(name);
    if (t) return unresolvedIn(t.schema, byName, seen);
  }
  return null;
}

/**
 * Shape gaps for the endpoints the screens brief names, in the brief's
 * snapshot: what the mock API of the redesign app (D36) cannot serve yet.
 * Null when there is no screens brief.
 */
export function screenShapeGaps(paths: Paths): {
  snapshot: string;
  gaps: ShapeGap[];
} | null {
  if (!exists(paths.brief('screens'))) return null;
  const brief = loadBrief(paths, 'screens');
  const ids = [...new Set(brief.screens.flatMap((s) => s.endpoints))].sort();
  const inventories = loadInventories(paths, loadConfig(paths), brief.snapshot);
  return { snapshot: brief.snapshot, gaps: shapeGaps(inventories, ids) };
}

/** Code-unit order, the same on every machine (localeCompare follows the locale). */
export const byCodeUnit = (a: string, b: string) =>
  a < b ? -1 : a > b ? 1 : 0;

/** The text of lines of a file, line endings normalised to \n. */
export function citedText(text: string, lines: [number, number]): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .slice(lines[0] - 1, lines[1])
    .join('\n');
}

/** Where a citation's lines are in a file, and their hash; the reason when they are not in it. */
export function citeLines(
  text: string,
  lines: unknown,
): { hash: string } | { problem: string } {
  const count = text.replace(/\r\n?/g, '\n').split('\n').length;
  if (
    !Array.isArray(lines) ||
    lines.length !== 2 ||
    !lines.every((n) => Number.isInteger(n) && n >= 1) ||
    lines[0] > lines[1] ||
    lines[1] > count
  )
    return { problem: `lines ${String(lines)} are not in it (${count} lines)` };
  return { hash: linesHash(text, lines as [number, number]) };
}

/** sha256 of a declaration's lines, as for symbols: line endings normalised to \n. */
export function linesHash(text: string, lines: [number, number]): string {
  const all = text.replace(/\r\n?/g, '\n').split('\n');
  return `sha256:${createHash('sha256')
    .update(all.slice(lines[0] - 1, lines[1]).join('\n'))
    .digest('hex')}`;
}

/**
 * Each type's declaration, re-read from the source at the inventory's
 * commit: the file exists, the lines are in it and hash as recorded. Shapes
 * may change after a snapshot's inventory is frozen, so ci re-reads them.
 */
export function typeSourceProblems(
  inv: Inventory,
  read: (path: string) => string | null,
): string[] {
  const problems: string[] = [];
  for (const t of inv.types ?? []) {
    if (t.file === null && t.lines === null && t.hash === null) continue;
    if (t.file === null || t.lines === null || t.hash === null) {
      problems.push(
        `${inv.repo} type ${t.name}: file, lines and hash are all set or all null`,
      );
      continue;
    }
    const text = read(t.file);
    if (text === null) {
      problems.push(
        `${inv.repo} type ${t.name}: ${t.file} is not in ${inv.repo} at ${inv.commit.slice(0, 12)}`,
      );
      continue;
    }
    const count = text.replace(/\r\n?/g, '\n').split('\n').length;
    if (t.lines[0] > t.lines[1] || t.lines[1] > count)
      problems.push(
        `${inv.repo} type ${t.name}: lines ${t.lines.join('-')} are not in ${t.file} (${count} lines)`,
      );
    else if (linesHash(text, t.lines) !== t.hash)
      problems.push(
        `${inv.repo} type ${t.name}: ${t.file}:${t.lines.join('-')} does not hash to ${t.hash}; the shape is not from this source`,
      );
  }
  return problems;
}
