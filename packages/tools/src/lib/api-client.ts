// The redesign app's API client (D36), generated into
// apps/redesign-web/src/app/api/ from the screens brief's endpoints and the
// type shapes of the brief's snapshot: the inventory's types, a client
// interface, an in-process mock, a REST transport, and a spec beside each
// file with code. Screens reach the backend only through it (D31), and ci
// compares the folder with what this writes, so nobody edits it by hand.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from './config.js';
import { loadBrief } from './design.js';
import { exists, listFiles, UserError } from './io.js';
import type { Paths } from './paths.js';
import {
  camel,
  declaration,
  RESERVED_MEMBERS,
  refName,
  sample,
  SampleCycle,
  shapeType,
  typeName,
} from './api-code.js';
import { REDESIGN_APP, redesignWebRecord } from './redesign-web.js';
import { refsOf, type ShapeGap, shapeGaps, typeNamesOf } from './shapes.js';
import { endpointsById, loadInventories } from './snapshot.js';
import type { Endpoint, EndpointParam, Inventory, Shape } from './types.js';
import { apiFiles } from './api-files.js';

/** The client's folder, relative to the workspace. */
export const API_DIR = `${REDESIGN_APP}/src/app/api`;
/** Where code generated for a transport goes (D36); this command leaves it alone. */
export const GENERATED_DIR = 'generated';
/** HTTP verbs the REST transport sends; any other verb (GRPC) is served by the mock only. */
export const REST_VERBS = new Set([
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
]);

export interface ApiParam {
  /** The argument's key in the method's arguments. */
  key: string;
  name: string;
  in: EndpointParam['in'];
  required: boolean;
  type: string;
  sample: unknown;
}

export interface ApiMethod {
  name: string;
  endpoint: string;
  repo: string;
  verb: string;
  route: string;
  action: string;
  params: ApiParam[];
  body: { type: string; sample: unknown } | null;
  response: { type: string; sample: unknown } | null;
  /** False for a verb the REST transport cannot send (GRPC). */
  rest: boolean;
}

export interface ApiModel {
  snapshot: string;
  methods: ApiMethod[];
  /** Declarations of the types the methods use, by TypeScript name. */
  types: { name: string; code: string }[];
  /** Endpoints the brief names that the client leaves out, and why. */
  skipped: ShapeGap[];
}

interface Picked {
  inv: Inventory;
  endpoint: Endpoint & { id: string };
}

/**
 * What the client serves: every endpoint the screens brief names, in the
 * order of their ids, with the types they reach. An endpoint whose shapes are
 * missing or unresolved is left out and listed (the mock cannot serve it).
 */
export function apiModel(paths: Paths): ApiModel {
  if (!exists(paths.brief('screens')))
    throw new UserError(
      'redesign/screens/brief.json is missing: the client serves the endpoints the screens brief names (prompts/phase7-design.md writes it)',
    );
  const brief = loadBrief(paths, 'screens');
  const inventories = loadInventories(paths, loadConfig(paths), brief.snapshot);
  const byId = endpointsById(inventories);
  const ids = [...new Set(brief.screens.flatMap((s) => s.endpoints))].sort();
  const skipped = shapeGaps(inventories, ids);
  const gapped = new Set(skipped.map((g) => g.endpoint));
  const picked: Picked[] = ids
    .filter((id) => !gapped.has(id))
    .map((id) => {
      const ref = byId.get(id)!;
      return {
        inv: inventories.find((i) => i.repo === ref.repo)!,
        endpoint: ref.endpoint,
      };
    });
  if (!picked.length)
    throw new UserError(
      `no endpoint the screens brief names can be served yet (${[...gapped].join(', ')}); npx --no kit-tools status says what to do first`,
    );
  const names = typeNames(picked);
  const named = (repo: string) => (name: string) => {
    const ts = names.get(`${repo}\0${name}`);
    if (!ts) throw new UserError(`${repo}: no type ${name} in types`);
    return ts;
  };
  const resolver = (inv: Inventory) => (name: string) =>
    inv.types?.find((t) => t.name === name)?.schema;
  const methods = methodNames(picked).map((name, i) =>
    apiMethod(name, picked[i]!, named(picked[i]!.inv.repo), resolver),
  );
  const types = [...names.entries()]
    .map(([key, ts]) => {
      const [repo, name] = key.split('\0') as [string, string];
      const inv = inventories.find((i) => i.repo === repo)!;
      const t = inv.types!.find((x) => x.name === name)!;
      const where = t.file
        ? `From ${name} in ${repo}, ${t.file}:${t.lines![0]}-${t.lines![1]}.`
        : `From ${name} in ${repo}.`;
      return { name: ts, code: declaration(ts, t.schema, named(repo), where) };
    })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { snapshot: brief.snapshot, methods, types, skipped };
}

/** TypeScript names of every type the picked endpoints reach, keyed by repo and inventory name. */
function typeNames(picked: Picked[]): Map<string, string> {
  const reached = new Map<string, { inv: Inventory; name: string }>();
  const visit = (inv: Inventory, name: string) => {
    const key = `${inv.repo}\0${name}`;
    if (reached.has(key)) return;
    reached.set(key, { inv, name });
    const t = inv.types?.find((x) => x.name === name);
    for (const ref of t ? refsOf(t.schema) : []) {
      const target = refName(ref);
      if (target !== null) visit(inv, target);
    }
  };
  for (const { inv, endpoint } of picked) {
    for (const name of typeNamesOf(endpoint)) visit(inv, name);
    for (const p of endpoint.params ?? [])
      for (const ref of refsOf(p.schema)) {
        const target = refName(ref);
        if (target !== null) visit(inv, target);
      }
  }
  // One TypeScript name per type; the same name from two repos must be the
  // same shape.
  const out = new Map<string, string>();
  const owner = new Map<
    string,
    { repo: string; name: string; schema: string }
  >();
  for (const [key, { inv, name }] of [...reached.entries()].sort()) {
    const ts = typeName(name);
    const schema = JSON.stringify(
      inv.types?.find((t) => t.name === name)?.schema ?? null,
    );
    const first = owner.get(ts);
    if (first && (first.schema !== schema || first.name !== name))
      throw new UserError(
        `${first.repo} type ${first.name} and ${inv.repo} type ${name} would both be ${ts} in the client, with different shapes; the brief's endpoints must not need both`,
      );
    owner.set(ts, { repo: inv.repo, name, schema });
    out.set(key, ts);
  }
  return out;
}

/**
 * A method name per endpoint: its action's name, camelCase
 * (`InvoicesController.getInvoice` gives getInvoice). Two the same get
 * their controller's name before them, then the endpoint id after.
 */
function methodNames(picked: Picked[]): string[] {
  const parts = picked.map(({ endpoint }) =>
    endpoint.action_symbol.split(/::|[.#/\\]/).filter(Boolean),
  );
  const base = parts.map((p, i) => {
    const name = camel(p.at(-1) ?? '') || camel(picked[i]!.endpoint.id);
    return RESERVED_MEMBERS.has(name) ? camel(`call ${name}`) : name;
  });
  const qualified = base.map((name, i) => {
    if (base.filter((b) => b === name).length === 1) return name;
    const owner = (parts[i]!.at(-2) ?? '').replace(
      /(Controller|Service|Handler|Resource|Api|Router|Views?)$/,
      '',
    );
    return camel(`${owner} ${name}`) || name;
  });
  return qualified.map((name, i) =>
    qualified.filter((q) => q === name).length === 1
      ? name
      : camel(`${name} ${picked[i]!.endpoint.id}`),
  );
}

function apiMethod(
  name: string,
  { inv, endpoint }: Picked,
  named: (name: string) => string,
  resolver: (inv: Inventory) => (name: string) => Shape | undefined,
): ApiMethod {
  const resolve = resolver(inv);
  const sampled = (shape: Shape, label: string) => {
    try {
      return sample(shape, resolve, label);
    } catch (err) {
      if (err instanceof SampleCycle)
        throw new UserError(`${endpoint.id}: ${err.message}`);
      throw err;
    }
  };
  const order = { path: 0, query: 1, header: 2 } as const;
  const placeholders = [...endpoint.route.matchAll(/\{\*?([^}]+)\}/g)].map(
    (m) => m[1]!,
  );
  const params = [...(endpoint.params ?? [])].sort(
    (a, b) =>
      order[a.in] - order[b.in] ||
      (a.in === 'path'
        ? placeholders.indexOf(a.name) - placeholders.indexOf(b.name)
        : 0),
  );
  const keys: string[] = [];
  const apiParams = params.map((p) => {
    let key = camel(p.name) || camel(`${p.in} param`);
    if (key === 'body' || keys.includes(key) || RESERVED_MEMBERS.has(key))
      key = camel(`${p.in} ${p.name}`);
    if (keys.includes(key))
      throw new UserError(
        `${endpoint.id}: two parameters would both be ${key} in the client`,
      );
    keys.push(key);
    return {
      key,
      name: p.name,
      in: p.in,
      required: p.in === 'path' || p.required,
      type: shapeType(p.schema, named, '  '),
      sample: sampled(p.schema, p.name),
    };
  });
  const typed = (typeName: string | null, label: string) =>
    typeName
      ? {
          type: named(typeName),
          sample: sampled({ $ref: `#/types/${typeName}` }, label),
        }
      : null;
  return {
    name,
    endpoint: endpoint.id,
    repo: inv.repo,
    verb: endpoint.verb.toUpperCase(),
    route: endpoint.route,
    action: endpoint.action_symbol,
    params: apiParams,
    body: typed(endpoint.request_type, 'body'),
    response: typed(endpoint.response_type, 'value'),
    rest: REST_VERBS.has(endpoint.verb.toUpperCase()),
  };
}

/** The files of the client for the app's framework, relative to API_DIR. */
export function apiClientFiles(
  paths: Paths,
  framework: string,
): { model: ApiModel; files: Map<string, string> } {
  const model = apiModel(paths);
  return { model, files: apiFiles(model, framework) };
}

/** The framework the app was made with, from kit-install.json. */
export function appFramework(root: string): string {
  if (!existsSync(join(root, REDESIGN_APP, 'project.json')))
    throw new UserError(
      `${REDESIGN_APP} is not installed: a person runs npx nx g @graph-rag-kit/nx:redesign-web first`,
    );
  const record = redesignWebRecord(root);
  if (!record)
    throw new UserError(
      `kit-install.json does not record the framework of ${REDESIGN_APP}; a person runs npx nx g @graph-rag-kit/nx:redesign-web`,
    );
  return record.framework;
}

/**
 * Code as a formatter leaves its meaning: no whitespace, comments kept,
 * strings single-quoted with their text unchanged, and no trailing commas,
 * semicolons before a closing brace or parentheses, which Prettier adds
 * and removes. Two files the same this
 * way are the same client, whatever formatter the team runs.
 */
export function canonicalClient(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      let body = '';
      while (j < text.length && text[j] !== c) {
        if (text[j] === '\\' && (text[j + 1] === "'" || text[j + 1] === '"')) {
          body += text[j + 1];
          j += 2;
        } else if (text[j] === '\\') {
          body += text.slice(j, j + 2);
          j += 2;
        } else body += text[j++];
      }
      out += c === '`' ? `\`${body}\`` : `'${body.replace(/'/g, "\\'")}'`;
      i = j + 1;
      continue;
    }
    if (c === '/' && text[i + 1] === '/') {
      // A line comment, kept without its spaces.
      const end = text.indexOf('\n', i);
      out += text.slice(i, end === -1 ? text.length : end).replace(/\s+/g, '');
      i = end === -1 ? text.length : end;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end === -1 ? text.length : end + 2;
      out += text.slice(i, stop).replace(/[\s*]+/g, '');
      i = stop;
      continue;
    }
    // A trailing comma, and a semicolon before a closing brace, are a
    // formatter's choice too.
    if ((c === '}' || c === ']' || c === '>' || c === ')') && out.endsWith(','))
      out = out.slice(0, -1);
    if (c === '}' && out.endsWith(';')) out = out.slice(0, -1);
    if (!/\s/.test(c) && c !== '(' && c !== ')') out += c;
    i += 1;
  }
  return out;
}

/** Files in the client's folder that the generator does not write, outside generated/. */
export function strayFiles(
  dir: string,
  written: Map<string, string>,
): string[] {
  return listFiles(dir).filter(
    (rel) => !written.has(rel) && !rel.startsWith(`${GENERATED_DIR}/`),
  );
}

/**
 * Problems with the client's folder: it must be what api-client writes now.
 * None when the app is not installed, or the folder does not exist yet
 * (status asks for it).
 */
export function apiClientDrift(paths: Paths): string[] {
  const root = paths.root;
  const dir = join(root, API_DIR);
  if (!existsSync(join(root, REDESIGN_APP, 'project.json'))) return [];
  if (!existsSync(dir)) return [];
  const record = redesignWebRecord(root);
  if (!record) return []; // check-redesign-web reports it
  const fix = 'run npx --no kit-tools api-client and commit the result';
  let files: Map<string, string>;
  try {
    files = apiClientFiles(paths, record.framework).files;
  } catch (err) {
    if (!(err instanceof UserError)) throw err;
    return [`${API_DIR} cannot be generated now: ${err.message}`];
  }
  const problems: string[] = [];
  for (const [rel, text] of files) {
    const path = join(dir, rel);
    if (!existsSync(path))
      problems.push(`${API_DIR}/${rel} is missing; ${fix}`);
    else if (
      canonicalClient(readFileSync(path, 'utf8')) !== canonicalClient(text)
    )
      problems.push(
        `${API_DIR}/${rel} differs from what api-client writes from the screens brief and the inventory shapes; ${fix}`,
      );
  }
  for (const rel of strayFiles(dir, files))
    problems.push(
      `${API_DIR}/${rel} is not the generated client's; ${API_DIR} holds only what api-client writes, and code generated for a transport in ${GENERATED_DIR}/ (D36)`,
    );
  return problems;
}
