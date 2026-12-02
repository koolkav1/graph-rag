// The redesign app's API client (D36), generated into
// apps/redesign-web/src/app/api/ from the screens brief's endpoints and the
// type shapes of the brief's snapshot: the inventory's types, a client
// interface, an in-process mock, a REST transport, and a spec beside each
// file with code. Screens reach the backend only through it (D31), and ci
// compares the folder with what this writes, so nobody edits it by hand.

import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from './config.js';
import { loadBrief } from './design.js';
import { exists, UserError } from './io.js';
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
import {
  E2E_HELPER,
  e2eHelper,
  MOCK_ROUTE,
  nextRoute,
  nextRouteSpec,
} from './api-seed.js';

/** The app's Playwright project, relative to the workspace. */
export const REDESIGN_E2E = `${REDESIGN_APP}-e2e`;
/** The client's folder, relative to the workspace. */
export const API_DIR = `${REDESIGN_APP}/src/app/api`;
/** Where code generated for a transport will go (D36); until a generator writes there, ci refuses any file in it. */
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
  /** The TypeScript type names its signature mentions. */
  uses: string[];
}

export interface ApiModel {
  snapshot: string;
  methods: ApiMethod[];
  /** Each screen of the brief, in its order, with the methods of its endpoints: its view (D36). */
  screens: { key: string; methods: string[] }[];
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
  const resolver = (inv: Inventory) => (name: string) =>
    inv.types?.find((t) => t.name === name)?.schema;
  const namer =
    (names: Map<string, string>) => (repo: string) => (name: string) => {
      const ts = names.get(`${repo}\0${name}`);
      if (!ts) throw new UserError(`${repo}: no type ${name} in types`);
      return ts;
    };
  // An endpoint with no finite sample, or two parameters the client would
  // name alike, is left out and listed, like one without shapes.
  const first = namer(typeNames(picked));
  const servable: Picked[] = [];
  for (const one of picked) {
    try {
      apiMethod('probe', one, first(one.inv.repo), resolver);
      servable.push(one);
    } catch (err) {
      if (!(err instanceof Skip)) throw err;
      skipped.push({
        endpoint: one.endpoint.id,
        repo: one.inv.repo,
        reason: err.message,
        extractor: false,
      });
    }
  }
  if (!servable.length)
    throw new UserError(
      `no endpoint the screens brief names can be served yet (${skipped.map((g) => g.endpoint).join(', ')})`,
    );
  const names = typeNames(servable);
  const named = namer(names);
  const methods = methodNames(servable).map((name, i) =>
    apiMethod(name, servable[i]!, named(servable[i]!.inv.repo), resolver),
  );
  // One declaration per TypeScript name: the same type from two repos is
  // declared once.
  const declared = new Map<string, string>();
  for (const [key, ts] of names) if (!declared.has(ts)) declared.set(ts, key);
  const types = [...declared.entries()]
    .map(([ts, key]) => {
      const [repo, name] = key.split('\0') as [string, string];
      const inv = inventories.find((i) => i.repo === repo)!;
      const t = inv.types!.find((x) => x.name === name)!;
      const where = t.file
        ? `From ${name} in ${repo}, ${t.file}:${t.lines![0]}-${t.lines![1]}.`
        : `From ${name} in ${repo}.`;
      return { name: ts, code: declaration(ts, t.schema, named(repo), where) };
    })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const screens = brief.screens.map((screen) => ({
    key: screen.key,
    methods: methods
      .filter((m) => screen.endpoints.includes(m.endpoint))
      .map((m) => m.name),
  }));
  return { snapshot: brief.snapshot, methods, screens, types, skipped };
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

/** Why one endpoint is left out of the client. */
class Skip extends Error {}

/** TypeScript names a method's signature needs: its parameters' refs, its body and its response. */
function usedNames(endpoint: Endpoint): string[] {
  const refs = (endpoint.params ?? []).flatMap((p) =>
    refsOf(p.schema).map(refName),
  );
  return [...refs, endpoint.request_type, endpoint.response_type].filter(
    (n): n is string => typeof n === 'string' && n.length > 0,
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
      if (err instanceof SampleCycle) throw new Skip(err.message);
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
      throw new Skip(
        `two of its parameters would both be ${key} in the client`,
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
    uses: [...new Set(usedNames(endpoint).map(named))].sort(),
  };
}

/** The files of the client for the app's framework, relative to API_DIR. */
export function apiClientFiles(
  paths: Paths,
  framework: string,
): {
  model: ApiModel;
  files: Map<string, string>;
  /** Files outside the client's folder, relative to the workspace: the e2e helper, and Next.js's mock-api route. */
  outside: Map<string, string>;
} {
  const model = apiModel(paths);
  const outside = new Map<string, string>([
    [`${REDESIGN_E2E}/${E2E_HELPER}`, e2eHelper(model, framework)],
  ]);
  if (framework === 'next') {
    outside.set(
      `${REDESIGN_APP}/src/app/${MOCK_ROUTE}/route.ts`,
      nextRoute(model),
    );
    outside.set(
      `${REDESIGN_APP}/src/app/${MOCK_ROUTE}/route.spec.ts`,
      nextRouteSpec(model),
    );
  }
  return { model, files: apiFiles(model, framework), outside };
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

/** Every entry under dir, relative, with symbolic links named as such and not followed. */
function entries(dir: string): { rel: string; link: boolean }[] {
  const out: { rel: string; link: boolean }[] = [];
  const walk = (rel: string) => {
    for (const name of readdirSync(join(dir, rel)).sort()) {
      const child = rel ? `${rel}/${name}` : name;
      const stat = lstatSync(join(dir, child));
      if (stat.isSymbolicLink()) out.push({ rel: child, link: true });
      else if (stat.isDirectory()) walk(child);
      else out.push({ rel: child, link: false });
    }
  };
  if (existsSync(dir)) walk('');
  return out;
}

/** Files in the client's folder that the generator does not write (generated/ included: nothing writes there yet). */
export function strayFiles(
  dir: string,
  written: Map<string, string>,
): string[] {
  return entries(dir)
    .filter((e) => !e.link && !written.has(e.rel))
    .map((e) => e.rel);
}

/** Symbolic links in the client's folder, which ci would otherwise read through. */
export const linksIn = (dir: string): string[] =>
  entries(dir)
    .filter((e) => e.link)
    .map((e) => e.rel);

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
  let outside: Map<string, string>;
  try {
    ({ files, outside } = apiClientFiles(paths, record.framework));
  } catch (err) {
    if (!(err instanceof UserError)) throw err;
    return [`${API_DIR} cannot be generated now: ${err.message}`];
  }
  const problems: string[] = [];
  for (const [rel, text] of files) {
    const path = join(dir, rel);
    if (!existsSync(path))
      problems.push(`${API_DIR}/${rel} is missing; ${fix}`);
    else if (readFileSync(path, 'utf8') !== text)
      problems.push(
        `${API_DIR}/${rel} differs from what api-client writes from the screens brief and the inventory shapes; ${fix}`,
      );
  }
  for (const [rel, text] of outside) {
    const path = join(root, rel);
    if (!existsSync(path)) problems.push(`${rel} is missing; ${fix}`);
    else if (
      lstatSync(path).isSymbolicLink() ||
      readFileSync(path, 'utf8') !== text
    )
      problems.push(
        `${rel} differs from what api-client writes for the acceptance tests' mock answers; ${fix}`,
      );
  }
  for (const rel of linksIn(dir))
    problems.push(
      `${API_DIR}/${rel} is a symbolic link; ${API_DIR} holds only the files api-client writes (D36)`,
    );
  for (const rel of strayFiles(dir, files))
    problems.push(
      rel.startsWith(`${GENERATED_DIR}/`)
        ? `${API_DIR}/${rel}: nothing generates code for a transport yet, so ${API_DIR}/${GENERATED_DIR}/ stays empty (D36)`
        : `${API_DIR}/${rel} is not the generated client's; ${API_DIR} holds only what api-client writes (D36)`,
    );
  return problems;
}
