// Phase 8: the contracts of a snapshot, written from its inventories,
// never by a model (D5, D40, D42, D43). HTTP endpoints become
// snapshots/<label>/contracts/openapi.yaml (OpenAPI 3.1, JSON Schema
// 2020-12), from the endpoints, their params and the types they name; other
// entry points (jobs, messages, hubs) go in its x-entry-points; a gRPC
// service's contract is its .proto, copied as it is at the snapshot's commit
// into contracts/proto/ (D40). The database objects the repos define go in
// data.json, and how each backend runs in runtime.json (data-contract.ts).
// Every element cites its source, which check-evidence re-reads, and ci
// holds the files to what this writes now.

import { readFileSync } from 'node:fs';
import YAML from 'yaml';
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js';
import openapiSchema from '../vendor/openapi-3.1/schema.json' with { type: 'json' };
import { refName, typeName } from './api-code.js';
import { loadConfig } from './config.js';
import { grpcMethod, isGrpc } from './grpc.js';
import {
  buildDataContracts,
  dataContractCitations,
  dataFactProblems,
  dataGap,
} from './data-contract.js';
import { exists, readJson, readYaml, toJson, UserError } from './io.js';
import type { Paths } from './paths.js';
import { selectProtoFiles } from './proto.js';
import { validate } from './schemas.js';
import { linesHash, reachableTypes } from './shapes.js';
import { sha256 } from './tokens.js';
import {
  capabilityOf,
  endpointsById,
  loadInventories,
  loadManifest,
  loadTaxonomy,
} from './snapshot.js';
import type { Config, Endpoint, Inventory, Shape } from './types.js';

export const OPENAPI_VERSION = '3.1.0';
/** The media type of request and response bodies. Not recorded by the inventory: the kit's assumption, said in the contract (D40). */
export const MEDIA_TYPE = 'application/json';
export const OPENAPI_HEADER =
  '# Written by kit-tools contracts from the inventories. Do not edit: change the inventory and run it again.\n';

/** Reads the source repos at a commit. */
export interface Sources {
  read(repo: string, commit: string, path: string): string | null;
  /** Every file of the repo at the commit, as repo paths. */
  list(repo: string, commit: string): string[];
}

/** Where an element of the contract comes from: lines of a repo file at the snapshot's commit. */
export interface Citation {
  repo: string;
  file: string;
  lines: [number, number];
  hash: string;
}

export interface ProtoIndex {
  snapshot: string;
  repos: {
    repo: string;
    commit: string;
    /** The folder the files' imports are written from ('' for the repo's root). */
    root: string;
    files: { path: string; sha256: string; services: string[] }[];
  }[];
}

/** Everything contracts writes for one snapshot, by path under contracts/. */
export interface ContractFiles {
  openapi: string;
  /** contracts/proto/<repo>/<path>, and contracts/proto/index.json; empty when no repo serves gRPC. */
  proto: Map<string, string>;
  /** contracts/data.json (D42). */
  data: string;
  /** contracts/runtime.json (D43). */
  runtime: string;
  /** What the contract leaves out because the inventory says the compiler could not tell. */
  unresolved: string[];
}

/** HTTP methods OpenAPI has an operation for. Another verb (JOB, MESSAGE, HUB, ACTION, ANY) is an entry point; GRPC is its .proto. */
const HTTP_METHODS = new Set([
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
  'TRACE',
]);
export const isGrpcEndpoint = (e: Endpoint) => isGrpc(e.verb);
export const isHttpEndpoint = (e: Endpoint) =>
  HTTP_METHODS.has(e.verb.toUpperCase());
/** The service of a GRPC route (`pkg.Service`), or the route itself when it is not a full method name. */
export const serviceOf = (route: string) => grpcMethod(route)?.service ?? route;
/** Line endings as git stores text: every comparison and hash of a .proto copy uses this form. */
export const lf = (text: string) => text.replace(/\r\n?/g, '\n');

/** Where a citation's lines are in a file, and their hash; null with the reason when they are not in it. */
function citeLines(
  text: string,
  lines: unknown,
): { hash: string } | { problem: string } {
  const count = lf(text).split('\n').length;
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

/** A component name OpenAPI accepts (`^[A-Za-z0-9._-]+$`): the inventory's name when it fits, else its TypeScript name. */
export const componentName = (name: string) =>
  /^[A-Za-z0-9._-]+$/.test(name) ? name : typeName(name);

/** The snapshots that get a contract: the baseline and every later one that has a ledger, in config order. */
export function contractSnapshots(paths: Paths, config: Config): string[] {
  const labels = config.snapshots.map((s) => s.label);
  return labels
    .slice(Math.max(0, labels.indexOf(config.baseline)))
    .filter((l) => exists(paths.ledger(l)));
}

/** The inventories of a snapshot that the contracts read: those with entry points or database objects. */
function contractInventories(paths: Paths, label: string): Inventory[] {
  return loadInventories(paths, loadConfig(paths), label).filter(
    (inv) =>
      (inv.endpoints ?? []).length > 0 || (inv.db_objects ?? []).length > 0,
  );
}

/**
 * What a snapshot's inventories still lack for its contracts: the type
 * shapes (a types section, params on every endpoint), which extract-types
 * adds, and the database and runtime sections, which extract-data adds. An
 * unresolved part is not a gap; the contract marks it.
 */
export function contractShapeGaps(
  paths: Paths,
  label: string,
): {
  repo: string;
  reason: string;
  command: 'extract-types' | 'extract-data';
}[] {
  const gaps: {
    repo: string;
    reason: string;
    command: 'extract-types' | 'extract-data';
  }[] = [];
  for (const inv of contractInventories(paths, label)) {
    const data = dataGap(inv);
    if (data)
      gaps.push({ repo: inv.repo, reason: data, command: 'extract-data' });
    if (!(inv.endpoints ?? []).length) continue;
    if (!inv.types) {
      gaps.push({
        repo: inv.repo,
        reason: 'its inventory has no types section',
        command: 'extract-types',
      });
      continue;
    }
    const without = (inv.endpoints ?? []).filter((e) => !e.params);
    if (without.length)
      gaps.push({
        repo: inv.repo,
        reason: `${without.length} endpoint${without.length === 1 ? ' has' : 's have'} no params (${without
          .slice(0, 3)
          .map((e) => e.id ?? e.action_symbol)
          .join(', ')}${without.length > 3 ? ', ...' : ''})`,
        command: 'extract-types',
      });
  }
  return gaps;
}

type Json = Record<string, unknown>;

/** An inventory shape as an OpenAPI schema: refs point into components, an unresolved part says why in x-unresolved. */
function toSchema(shape: Shape, named: (name: string) => string): Json {
  const out: Json = {};
  for (const [key, value] of Object.entries(shape)) {
    if (key === '$ref') {
      const target = refName(value as string);
      out.$ref =
        target === null ? value : `#/components/schemas/${named(target)}`;
    } else if (key === 'unresolved') out['x-unresolved'] = value;
    else if (key === 'properties')
      out.properties = Object.fromEntries(
        Object.entries(value as Record<string, Shape>).map(([k, v]) => [
          k,
          toSchema(v, named),
        ]),
      );
    else if (key === 'items') out.items = toSchema(value as Shape, named);
    else if (key === 'additionalProperties')
      out.additionalProperties =
        typeof value === 'object' ? toSchema(value as Shape, named) : value;
    else if (key === 'oneOf')
      out.oneOf = (value as Shape[]).map((v) => toSchema(v, named));
    else out[key] = value;
  }
  return out;
}

/** Every x-unresolved reason in an OpenAPI value, with where it is. */
function unresolvedIn(value: unknown, at: string, out: string[]): void {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach((v, i) => unresolvedIn(v, `${at}[${i}]`, out));
    return;
  }
  for (const [k, v] of Object.entries(value as Json)) {
    if (k === 'x-unresolved') out.push(`${at}: ${String(v)}`);
    else unresolvedIn(v, `${at}.${k}`, out);
  }
}

const METHOD_ORDER = [
  'get',
  'put',
  'post',
  'delete',
  'options',
  'head',
  'patch',
  'trace',
];

/** The OpenAPI path of a route: a leading slash, and a catch-all `{*rest}` as `{rest}`. */
export const openapiPath = (route: string) =>
  `/${route.replace(/^\/+/, '').replace(/\{\*([^}]+)\}/g, '{$1}')}`;

/**
 * The contract files of a snapshot, from its inventories, taxonomy and
 * manifest. Throws a UserError listing everything that stops it: missing
 * shapes, two endpoints on one method and path, a source file not at the
 * commit, a gRPC service without its .proto.
 */
export function buildContracts(
  paths: Paths,
  label: string,
  sources: Sources,
): ContractFiles {
  const manifest = loadManifest(paths, label);
  const all = contractInventories(paths, label);
  const inventories = all.filter((inv) => (inv.endpoints ?? []).length > 0);
  endpointsById(inventories); // every endpoint has its permanent id
  const gaps = contractShapeGaps(paths, label);
  if (gaps.length)
    throw new UserError(
      `the inventories of ${label} lack what the contracts need: ${gaps.map((g) => `${g.repo}: ${g.reason} (npx --no kit-tools ${g.command} --snapshot ${label} --repo ${g.repo})`).join('; ')} (prompts/phase8-contracts.md)`,
    );
  const capability = exists(paths.taxonomy(label))
    ? capabilityOf(loadTaxonomy(paths, label))
    : new Map<string, string>();
  const problems: string[] = [];
  const commitOf = (repo: string) => {
    const pin = manifest.repos[repo];
    if (!pin)
      throw new UserError(`${repo} is not in snapshots/${label}/manifest.json`);
    return pin.commit;
  };
  const textCache = new Map<string, string | null>();
  const read = (repo: string, path: string) => {
    const key = `${repo}\0${path}`;
    if (!textCache.has(key))
      textCache.set(key, sources.read(repo, commitOf(repo), path));
    return textCache.get(key)!;
  };
  const cite = (
    repo: string,
    file: string,
    lines: [number, number],
  ): Citation | null => {
    const text = read(repo, file);
    if (text === null) {
      problems.push(
        `${repo}: ${file} is not in the repo at ${commitOf(repo).slice(0, 12)}`,
      );
      return null;
    }
    const where = citeLines(text, lines);
    if ('problem' in where) {
      problems.push(`${repo}: ${file}: ${where.problem}`);
      return null;
    }
    return { repo, file, lines, hash: where.hash };
  };

  // Components: every type an HTTP endpoint or entry point reaches, one
  // name each; the same name from two repos must be the same shape.
  const reached = reachableTypes(
    inventories.flatMap((inv) =>
      (inv.endpoints ?? [])
        .filter((e) => !isGrpcEndpoint(e))
        .map((endpoint) => ({ inv, endpoint })),
    ),
  );
  const names = new Map<string, string>();
  const components = new Map<
    string,
    {
      name: string;
      schema: string;
      repos: string[];
      json: Json;
      evidence: Citation[];
      library: boolean;
    }
  >();
  for (const key of [...reached.keys()].sort())
    names.set(key, componentName(key.split('\0')[1]!));
  for (const key of [...reached.keys()].sort()) {
    const { inv, name } = reached.get(key)!;
    const repo = inv.repo;
    const component = names.get(key)!;
    const t = inv.types?.find((x) => x.name === name);
    if (!t) {
      problems.push(`${repo}: ${name} has no entry in types`);
      continue;
    }
    const json = toSchema(
      t.schema,
      (n) => names.get(`${repo}\0${n}`) ?? componentName(n),
    );
    const schema = JSON.stringify(json);
    const evidence =
      t.file && t.lines && t.hash
        ? [{ repo, file: t.file, lines: t.lines, hash: t.hash }]
        : [];
    const seen = components.get(component);
    if (seen) {
      if (seen.schema !== schema)
        problems.push(
          `${seen.repos[0]} type ${seen.name} and ${repo} type ${name} would both be ${component} in the contract, with different shapes`,
        );
      else {
        seen.repos.push(repo);
        seen.evidence.push(...evidence);
        seen.library &&= !evidence.length;
      }
    } else
      components.set(component, {
        name,
        schema,
        repos: [repo],
        json,
        evidence,
        library: !evidence.length,
      });
  }
  const typeRef = (repo: string, name: string) => ({
    $ref: `#/components/schemas/${names.get(`${repo}\0${name}`) ?? componentName(name)}`,
  });

  // Operations and entry points.
  const pathsOut = new Map<string, Map<string, Json>>();
  const entryPoints: Json[] = [];
  const grpcRoutes = new Map<string, string[]>();
  for (const inv of inventories) {
    for (const e of inv.endpoints ?? []) {
      if (isGrpcEndpoint(e)) {
        grpcRoutes.set(inv.repo, [
          ...(grpcRoutes.get(inv.repo) ?? []),
          e.route,
        ]);
        continue;
      }
      const evidence = cite(inv.repo, e.file, e.lines);
      const named = (n: string) =>
        names.get(`${inv.repo}\0${n}`) ?? componentName(n);
      const facts: Json = {
        'x-action': e.action_symbol,
        'x-repo': inv.repo,
        'x-entry-class': e.entry_class,
        'x-capability': capability.get(e.id!) ?? null,
        'x-roles': e.auth,
        'x-evidence': evidence ? [evidence] : [],
      };
      if (!isHttpEndpoint(e)) {
        entryPoints.push({
          id: e.id,
          kind: e.verb,
          name: e.route,
          action: e.action_symbol,
          repo: inv.repo,
          'entry-class': e.entry_class,
          capability: capability.get(e.id!) ?? null,
          roles: e.auth,
          request: e.request_type ? typeRef(inv.repo, e.request_type) : null,
          response: e.response_type ? typeRef(inv.repo, e.response_type) : null,
          evidence: evidence ? [evidence] : [],
        });
        continue;
      }
      const method = e.verb.toLowerCase();
      const path = openapiPath(e.route);
      const ops = pathsOut.get(path) ?? new Map<string, Json>();
      pathsOut.set(path, ops);
      if (ops.has(method)) {
        problems.push(
          `${e.id} and ${String(ops.get(method)!.operationId)} are both ${e.verb} ${path}`,
        );
        continue;
      }
      const op: Json = { operationId: e.id, ...facts };
      if (e.params!.length)
        op.parameters = e.params!.map((p) => ({
          name: p.name,
          in: p.in,
          required: p.required,
          schema: toSchema(p.schema, named),
        }));
      if (e.request_type)
        op.requestBody = {
          required: true,
          content: {
            [MEDIA_TYPE]: { schema: typeRef(inv.repo, e.request_type) },
          },
        };
      op.responses = {
        default: e.response_type
          ? {
              description: `The response of ${e.action_symbol}. The inventory records no status codes.`,
              content: {
                [MEDIA_TYPE]: { schema: typeRef(inv.repo, e.response_type) },
              },
            }
          : {
              description: `${e.action_symbol} returns no body the inventory records. The inventory records no status codes.`,
            },
      };
      ops.set(method, op);
    }
  }

  // gRPC: the .proto files of the services the inventory serves.
  const proto = new Map<string, string>();
  const index: ProtoIndex = { snapshot: label, repos: [] };
  for (const inv of inventories) {
    const routes = grpcRoutes.get(inv.repo);
    if (!routes) continue;
    const commit = commitOf(inv.repo);
    const protoPaths = sources
      .list(inv.repo, commit)
      .filter((f) => f.endsWith('.proto'));
    const selection = selectProtoFiles(
      inv.repo,
      protoPaths,
      (p) => read(inv.repo, p),
      routes,
    );
    problems.push(...selection.problems);
    problems.push(...grpcMatchProblems(inv, selection.services));
    const files: ProtoIndex['repos'][number]['files'] = [];
    for (const path of selection.files) {
      // Copied as they are, with line endings as git stores them.
      const text = lf(read(inv.repo, path)!);
      proto.set(`${inv.repo}/${path}`, text);
      files.push({
        path,
        sha256: sha256(text),
        services: [...selection.services.entries()]
          .filter(([, s]) => s.file === path)
          .map(([name]) => name)
          .sort(),
      });
    }
    index.repos.push({ repo: inv.repo, commit, root: selection.root, files });
  }
  // The data and runtime contracts (D42, D43).
  for (const inv of all)
    problems.push(...dataFactProblems(inv).map((p) => `${inv.repo}: ${p}`));
  const dataContracts = buildDataContracts(
    label,
    all,
    commitOf,
    { cite, text: (repo, file) => read(repo, file) },
    problems,
  );
  if (problems.length)
    throw new UserError(
      `the contract of ${label} cannot be written:\n  ${problems.join('\n  ')}`,
    );
  if (index.repos.length)
    proto.set('index.json', `${JSON.stringify(index, null, 2)}\n`);

  const doc: Json = {
    openapi: OPENAPI_VERSION,
    info: {
      title: `API contract at ${label}`,
      version: label,
      description: `The HTTP endpoints of snapshot ${label}, written by kit-tools contracts from the inventories (endpoints, params, types) and the taxonomy. The inventories record no status codes, media types or validation rules, so every response is \`default\` and every body is ${MEDIA_TYPE}, the kit's assumption. A part the compiler could not resolve says why in x-unresolved. gRPC services are in proto/, as their .proto files.`,
    },
    'x-snapshot': label,
    'x-commits': Object.fromEntries(
      inventories.map((inv) => [inv.repo, commitOf(inv.repo)]),
    ),
    paths: Object.fromEntries(
      [...pathsOut.keys()]
        .sort()
        .map((path) => [
          path,
          Object.fromEntries(
            [...pathsOut.get(path)!.entries()].sort(
              (a, b) => METHOD_ORDER.indexOf(a[0]) - METHOD_ORDER.indexOf(b[0]),
            ),
          ),
        ]),
    ),
    components: {
      schemas: Object.fromEntries(
        [...components.keys()].sort().map((name) => {
          const c = components.get(name)!;
          return [
            name,
            c.library
              ? { ...c.json, 'x-library': true, 'x-repos': c.repos }
              : { ...c.json, 'x-evidence': c.evidence },
          ];
        }),
      ),
    },
  };
  if (entryPoints.length) doc['x-entry-points'] = entryPoints;
  // A contract check-contracts would refuse is not written (an optional
  // path parameter, for one).
  const invalid = openapiSchemaProblems(doc);
  if (invalid.length)
    throw new UserError(
      `the contract of ${label} would not be valid OpenAPI 3.1; fix the inventory:\n  ${invalid.join('\n  ')}`,
    );
  const unresolved: string[] = [];
  unresolvedIn(doc, 'openapi', unresolved);
  unresolved.push(...dataContracts.unresolved);
  return {
    openapi:
      OPENAPI_HEADER +
      YAML.stringify(doc, { lineWidth: 0, aliasDuplicateObjects: false }),
    proto,
    data: toJson(dataContracts.data),
    runtime: toJson(dataContracts.runtime),
    unresolved,
  };
}

/** Both ways for gRPC: every GRPC endpoint is an rpc of its .proto, and every rpc of a served service is an endpoint or unimplemented. */
function grpcMatchProblems(
  inv: Inventory,
  services: Map<string, { file: string; rpcs: string[] }>,
): string[] {
  const problems: string[] = [];
  const grpc = (inv.endpoints ?? []).filter(isGrpcEndpoint);
  const routes = new Set(grpc.map((e) => e.route));
  const unimplemented = new Set(
    Array.isArray(inv.detected?.grpc_unimplemented)
      ? (inv.detected!.grpc_unimplemented as unknown[]).filter(
          (x): x is string => typeof x === 'string',
        )
      : [],
  );
  for (const e of grpc) {
    const method = grpcMethod(e.route);
    const service = method ? services.get(method.service) : undefined;
    if (method && service && !service.rpcs.includes(method.method))
      problems.push(
        `${inv.repo}: ${e.id} is ${e.route}, but ${service.file} declares no rpc ${method.method} in that service`,
      );
  }
  const served = new Set(grpc.map((e) => serviceOf(e.route)));
  for (const name of served) {
    for (const rpc of services.get(name)?.rpcs ?? []) {
      const route = `${name}/${rpc}`;
      if (!routes.has(route) && !unimplemented.has(route))
        problems.push(
          `${inv.repo}: ${services.get(name)!.file} declares ${route}, which is neither a GRPC endpoint of the inventory nor in its detected.grpc_unimplemented`,
        );
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

// Compiled on first use: every command loads this module.
let oasValidator: ValidateFunction | null = null;
let schemaAjv: Ajv2020 | null = null;

/** Problems with an OpenAPI document against the OpenAPI 3.1 schema, and its Schema Objects against JSON Schema 2020-12. */
export function openapiSchemaProblems(doc: unknown): string[] {
  const problems: string[] = [];
  oasValidator ??= new Ajv2020({
    allErrors: true,
    strict: false,
    validateFormats: false,
  }).compile(openapiSchema);
  schemaAjv ??= new Ajv2020({ strict: false, validateFormats: false });
  if (!oasValidator(doc))
    for (const e of oasValidator.errors ?? [])
      problems.push(`${e.instancePath || '(root)'}: ${e.message}`);
  const schemas: [string, unknown][] = [];
  const d = doc as Json | null;
  for (const [name, s] of Object.entries(
    ((d?.components as Json | undefined)?.schemas as Json | undefined) ?? {},
  ))
    schemas.push([`components.schemas.${name}`, s]);
  for (const [path, item] of Object.entries(
    (d?.paths as Json | undefined) ?? {},
  ))
    for (const [method, op] of Object.entries((item as Json) ?? {}))
      ((op as Json)?.parameters as Json[] | undefined)?.forEach((p, i) =>
        schemas.push([
          `paths.${path}.${method}.parameters[${i}].schema`,
          p?.schema,
        ]),
      );
  for (const [at, s] of schemas)
    if (s && typeof s === 'object' && !schemaAjv!.validateSchema(s as object))
      problems.push(
        `${at}: not a JSON Schema 2020-12 schema (${schemaAjv!.errorsText(schemaAjv!.errors)})`,
      );
  return problems;
}

/** Each citation of a contract, read from the committed files, with the file it is in. */
export function contractCitations(
  paths: Paths,
  label: string,
): {
  file: string;
  at: string;
  citation: Citation;
}[] {
  const out: { file: string; at: string; citation: Citation }[] = [];
  out.push(
    ...dataContractCitations(
      exists(paths.dataContract(label))
        ? readJson(paths.dataContract(label))
        : null,
      exists(paths.runtimeContract(label))
        ? readJson(paths.runtimeContract(label))
        : null,
    ),
  );
  if (!exists(paths.openapi(label))) return out;
  const doc = readYaml<Json>(paths.openapi(label));
  const add = (at: string, list: unknown) => {
    if (Array.isArray(list))
      list.forEach((c, i) =>
        out.push({
          file: 'openapi.yaml',
          at: `${at}[${i}]`,
          citation: c as Citation,
        }),
      );
  };
  for (const [path, item] of Object.entries(
    (doc?.paths as Json | undefined) ?? {},
  ))
    for (const [method, op] of Object.entries((item as Json) ?? {}))
      add(
        `${method.toUpperCase()} ${path} x-evidence`,
        (op as Json)?.['x-evidence'],
      );
  for (const [name, s] of Object.entries(
    ((doc?.components as Json | undefined)?.schemas as Json | undefined) ?? {},
  ))
    add(`components.schemas.${name} x-evidence`, (s as Json)?.['x-evidence']);
  ((doc?.['x-entry-points'] as Json[] | undefined) ?? []).forEach((e) =>
    add(`x-entry-points ${String(e?.id)} evidence`, e?.evidence),
  );
  return out;
}

const readText = (path: string) => readFileSync(path, 'utf8');

/** A repo-relative path a committed index may name: no absolute path, no `..`, no backslash. */
export const safeRepoPath = (path: unknown): path is string =>
  typeof path === 'string' &&
  path.length > 0 &&
  !path.startsWith('/') &&
  !path.includes('\\') &&
  !path.split('/').some((part) => part === '..' || part === '.' || part === '');

/**
 * check-evidence for a contract: every citation's lines, re-read from the
 * source at the manifest commit, hash as recorded; every copied .proto is
 * the file at the commit (line endings as git stores them). A file that
 * cannot be read is a problem, never a crash: one gate never stops another.
 */
export function contractEvidenceProblems(
  paths: Paths,
  label: string,
  sources: Sources,
): string[] {
  try {
    return evidenceProblems(paths, label, sources);
  } catch (err) {
    return [(err as Error).message];
  }
}

function evidenceProblems(
  paths: Paths,
  label: string,
  sources: Sources,
): string[] {
  const problems: string[] = [];
  const manifest = loadManifest(paths, label);
  const at = `snapshots/${label}/contracts`;
  for (const { file: doc, at: where, citation: c } of contractCitations(
    paths,
    label,
  )) {
    const pin =
      c && typeof c.repo === 'string' ? manifest.repos[c.repo] : undefined;
    if (!pin) {
      problems.push(
        `${at}/${doc} ${where}: repo ${String(c?.repo)} is not in this snapshot's manifest`,
      );
      continue;
    }
    const text =
      typeof c.file === 'string'
        ? sources.read(c.repo, pin.commit, c.file)
        : null;
    if (text === null) {
      problems.push(
        `${at}/${doc} ${where}: ${String(c.file)} is not in ${c.repo} at ${pin.commit.slice(0, 12)}`,
      );
      continue;
    }
    const lines = citeLines(text, c.lines);
    if ('problem' in lines)
      problems.push(`${at}/${doc} ${where}: ${c.file}: ${lines.problem}`);
    else if (lines.hash !== c.hash)
      problems.push(
        `${at}/${doc} ${where}: ${c.repo} ${c.file}:${(c.lines as number[]).join('-')} does not hash to ${c.hash}; the element is not from this source`,
      );
  }
  if (exists(paths.protoIndex(label))) {
    const index = readJson<ProtoIndex>(paths.protoIndex(label));
    const invalid = validate('proto-index', index);
    if (invalid.length)
      return [
        ...problems,
        ...invalid.map((p) => `${at}/proto/index.json ${p}`),
      ];
    for (const r of index.repos) {
      const pin = manifest.repos[r.repo];
      if (!pin || pin.commit !== r.commit) {
        problems.push(
          `${at}/proto/index.json: ${r.repo} is not at ${r.commit.slice(0, 12)} in this snapshot's manifest`,
        );
        continue;
      }
      for (const f of r.files) {
        if (!safeRepoPath(f.path)) {
          problems.push(
            `${at}/proto/index.json: ${r.repo} names ${JSON.stringify(f.path)}, which is not a path inside the repo`,
          );
          continue;
        }
        const source = sources.read(r.repo, pin.commit, f.path);
        const copy = `${paths.protoDir(label)}/${r.repo}/${f.path}`;
        if (source === null)
          problems.push(
            `${at}/proto/${r.repo}/${f.path}: not in ${r.repo} at ${pin.commit.slice(0, 12)}`,
          );
        else if (sha256(lf(source)) !== f.sha256)
          problems.push(
            `${at}/proto/index.json: ${r.repo} ${f.path} does not hash to ${f.sha256} at ${pin.commit.slice(0, 12)}`,
          );
        else if (!exists(copy) || lf(readText(copy)) !== lf(source))
          problems.push(
            `${at}/proto/${r.repo}/${f.path}: differs from the file at ${pin.commit.slice(0, 12)}`,
          );
      }
    }
  }
  return problems;
}
