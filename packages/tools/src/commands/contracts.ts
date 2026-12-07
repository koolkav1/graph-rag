// Phase 8 (D40 to D43): contracts writes a snapshot's API, data and runtime
// contracts from its inventories; check-contracts holds them to their
// schemas (OpenAPI 3.1 for the API), to the inventory both ways, to
// citations on every element, and to what contracts and the changelog
// tools give now.

import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';
import { type Command, type Ctx, report, required } from '../lib/command.js';
import { checkoutPath, loadConfig, repoById } from '../lib/config.js';
import {
  contractBase,
  contractChanges,
  type ContractChanges,
} from '../lib/contract-changes.js';
import {
  buildContracts,
  type ContractFiles,
  isGrpcEndpoint,
  isHttpEndpoint,
  lf,
  openapiPath,
  openapiSchemaProblems,
  type ProtoIndex,
  serviceOf,
  type Sources,
} from '../lib/contracts.js';
import {
  type DataContract,
  type RuntimeContract,
  secretProblems,
  uncitedProblems,
} from '../lib/data-contract.js';
import { git, showFile } from '../lib/git.js';
import {
  exists,
  listFiles,
  readJson,
  readYaml,
  toJson,
  UserError,
  writeText,
} from '../lib/io.js';
import type { Paths } from '../lib/paths.js';
import { validate } from '../lib/schemas.js';
import { loadInventories } from '../lib/snapshot.js';

/** The source repos through their checkouts (clone-sources makes them). */
export function gitSources(paths: Paths): Sources {
  const config = loadConfig(paths);
  const dir = (repo: string) => {
    const d = checkoutPath(paths, repoById(config, repo));
    if (!exists(d))
      throw new UserError(
        `${repo} is not cloned at ${d}; run npx --no kit-tools clone-sources`,
      );
    return d;
  };
  return {
    read: (repo, commit, path) => showFile(dir(repo), commit, path),
    list: (repo, commit) =>
      git(dir(repo), ['ls-tree', '-r', '--name-only', '-z', commit])
        .split('\0')
        .filter(Boolean),
  };
}

/** Writes the contract files of a snapshot; the proto folder is replaced whole. */
function writeContracts(
  paths: Paths,
  label: string,
  files: ContractFiles,
): void {
  writeText(paths.openapi(label), files.openapi);
  writeText(paths.dataContract(label), files.data);
  writeText(paths.runtimeContract(label), files.runtime);
  rmSync(paths.protoDir(label), { recursive: true, force: true });
  for (const [rel, text] of files.proto)
    writeText(join(paths.protoDir(label), rel), text);
}

/**
 * The changes from the previous snapshot's contract to `revision`, or null
 * for the baseline. Both sides are what contracts writes now, built from
 * the inventories and the source: the tools never read a pull request's
 * contract files (D41). The previous contract must be committed first.
 */
function changesFor(
  paths: Paths,
  label: string,
  revision: ContractFiles,
  sources: Sources,
  env: NodeJS.ProcessEnv,
): ContractChanges | null {
  const from = contractBase(loadConfig(paths), label);
  if (!from) return null;
  if (!exists(paths.openapi(from)))
    throw new UserError(
      `snapshots/${from}/contracts/openapi.yaml is missing: the contract of ${from} comes first (npx --no kit-tools contracts --snapshot ${from})`,
    );
  let base: ContractFiles;
  try {
    base = buildContracts(paths, from, sources);
  } catch (err) {
    if (!(err instanceof UserError)) throw err;
    throw new UserError(
      `the contract of ${from}, which ${label}'s changes compare with, cannot be written: ${err.message}`,
    );
  }
  return contractChanges(label, from, base, revision, env);
}

export const contractsCommand: Command = {
  name: 'contracts',
  summary:
    'Phase 8: write snapshots/<label>/contracts/ (openapi.yaml, the gRPC .proto copies, data.json, runtime.json, changes.json) from the inventories',
  usage:
    '--snapshot <label>   needs the sources cloned, oasdiff and buf for a walked snapshot',
  options: { snapshot: { type: 'string' } },
  run(ctx) {
    const label = required(ctx, 'snapshot');
    const files = buildContracts(ctx.paths, label, gitSources(ctx.paths));
    // Nothing is written until the changelog tools have run too.
    const sources = gitSources(ctx.paths);
    const changes = changesFor(ctx.paths, label, files, sources, ctx.env);
    writeContracts(ctx.paths, label, files);
    if (changes) writeText(ctx.paths.contractChanges(label), toJson(changes));
    else rmSync(ctx.paths.contractChanges(label), { force: true });
    const doc = YAML.parse(files.openapi) as {
      paths: Record<string, Record<string, unknown>>;
      components: { schemas: Record<string, unknown> };
      'x-entry-points'?: unknown[];
    };
    const operations = Object.values(doc.paths).reduce(
      (n, p) => n + Object.keys(p).length,
      0,
    );
    const protoFiles = [...files.proto.keys()].filter(
      (k) => k !== 'index.json',
    ).length;
    const data = JSON.parse(files.data) as DataContract;
    const objects = data.databases.reduce(
      (n, d) =>
        n +
        (['tables', 'views', 'routines', 'triggers'] as const).reduce(
          (m, k) => m + ((d[k] as unknown[] | undefined)?.length ?? 0),
          0,
        ),
      0,
    );
    const services = (JSON.parse(files.runtime) as RuntimeContract).services
      .length;
    ctx.out(
      `contracts ${label}: ${operations} operations, ${doc['x-entry-points']?.length ?? 0} other entry points, ${Object.keys(doc.components.schemas).length} schemas, ${protoFiles} .proto files, ${objects} database objects, ${services} runtime ${services === 1 ? 'entry' : 'entries'}`,
    );
    for (const u of files.unresolved) ctx.out(`  unresolved ${u}`);
    if (changes) {
      const breaking = (list: { level: string }[]) =>
        list.filter((c) => c.level === 'breaking').length;
      ctx.out(
        `  since ${changes.from}: ${changes.openapi.changes.length} OpenAPI changes (${breaking(changes.openapi.changes)} breaking), ${changes.proto.breaking.length} breaking .proto changes, ${changes.data.changes.length} data changes (${breaking(changes.data.changes)} breaking), ${changes.runtime.changes.length} runtime changes (${breaking(changes.runtime.changes)} breaking)`,
      );
    }
    return 0;
  },
};

type Json = Record<string, unknown>;

/** What the committed contract says against the inventories, without the source: every endpoint in it once, in the right place, and every element cited. */
export function contractMatchProblems(
  paths: Paths,
  label: string,
  doc: Json,
): string[] {
  const problems: string[] = [];
  const inventories = loadInventories(paths, loadConfig(paths), label).filter(
    (inv) => (inv.endpoints ?? []).length,
  );
  const ops = new Map<string, { at: string; op: Json }>();
  for (const [path, item] of Object.entries(
    (doc.paths as Json | undefined) ?? {},
  ))
    for (const [method, op] of Object.entries((item as Json) ?? {})) {
      const id = String((op as Json)?.operationId);
      const at = `${method.toUpperCase()} ${path}`;
      if (ops.has(id))
        problems.push(`${id} is both ${ops.get(id)!.at} and ${at}`);
      ops.set(id, { at, op: op as Json });
    }
  const entries = new Map<string, Json>();
  for (const e of (doc['x-entry-points'] as Json[] | undefined) ?? [])
    entries.set(String(e?.id), e);
  const known = new Set<string>();
  for (const inv of inventories)
    for (const e of inv.endpoints ?? []) {
      const id = e.id ?? e.action_symbol;
      known.add(id);
      if (isGrpcEndpoint(e)) {
        if (ops.has(id) || entries.has(id))
          problems.push(
            `${id} is a GRPC endpoint; its contract is its .proto, not openapi.yaml`,
          );
        continue;
      }
      if (isHttpEndpoint(e)) {
        const want = `${e.verb.toUpperCase()} ${openapiPath(e.route)}`;
        const got = ops.get(id);
        if (!got)
          problems.push(
            `${id} (${e.verb} ${e.route}, ${inv.repo}) is not an operation of openapi.yaml`,
          );
        else if (got.at !== want)
          problems.push(
            `${id} is ${got.at} in openapi.yaml, but ${want} in the inventory`,
          );
      } else if (!entries.has(id))
        problems.push(
          `${id} (${e.verb} ${e.route}, ${inv.repo}) is not in openapi.yaml's x-entry-points`,
        );
    }
  for (const [id, { at, op }] of ops) {
    if (!known.has(id))
      problems.push(
        `${at} (${id}) is not an endpoint of the ${label} inventories`,
      );
    if (!Array.isArray(op['x-evidence']) || !op['x-evidence'].length)
      problems.push(`${at} (${id}) cites no source`);
  }
  for (const [id, e] of entries) {
    if (!known.has(id))
      problems.push(
        `x-entry-points ${id} is not an endpoint of the ${label} inventories`,
      );
    if (!Array.isArray(e.evidence) || !e.evidence.length)
      problems.push(`x-entry-points ${id} cites no source`);
  }
  for (const [name, s] of Object.entries(
    ((doc.components as Json | undefined)?.schemas as Json | undefined) ?? {},
  )) {
    const schema = s as Json;
    const cited =
      Array.isArray(schema?.['x-evidence']) &&
      (schema['x-evidence'] as unknown[]).length > 0;
    if (!cited && schema?.['x-library'] !== true)
      problems.push(
        `components.schemas.${name} cites no source and is not marked x-library`,
      );
  }
  // gRPC: every GRPC endpoint's service is in the copied .proto files.
  const grpc = inventories.flatMap((inv) =>
    (inv.endpoints ?? []).filter(isGrpcEndpoint).map((e) => ({ inv, e })),
  );
  if (grpc.length) {
    const raw = exists(paths.protoIndex(label))
      ? readJson<ProtoIndex>(paths.protoIndex(label))
      : null;
    const index = raw && !validate('proto-index', raw).length ? raw : null;
    for (const { inv, e } of grpc) {
      const service = serviceOf(e.route);
      const repo = index?.repos.find((r) => r.repo === inv.repo);
      if (!repo?.files.some((f) => f.services.includes(service)))
        problems.push(
          `${e.id} (${e.route}) is a GRPC endpoint whose service is in no .proto of contracts/proto/`,
        );
    }
  } else if (exists(paths.protoDir(label)))
    problems.push(
      `contracts/proto/ exists, but no endpoint of ${label} is GRPC`,
    );
  return problems;
}

/**
 * Every check of a snapshot's contract. `sources` reads the repos; `env`
 * finds oasdiff and buf. A file that cannot be read is a problem, never a
 * crash, so one gate never stops another.
 */
export function checkContracts(
  paths: Paths,
  label: string,
  sources: Sources,
  env: NodeJS.ProcessEnv,
): string[] {
  try {
    return contractProblems(paths, label, sources, env);
  } catch (err) {
    return [(err as Error).message];
  }
}

function contractProblems(
  paths: Paths,
  label: string,
  sources: Sources,
  env: NodeJS.ProcessEnv,
): string[] {
  if (!exists(paths.openapi(label)))
    return [
      exists(paths.contractsDir(label))
        ? `snapshots/${label}/contracts/ has files but no openapi.yaml; run npx --no kit-tools contracts --snapshot ${label}`
        : `snapshots/${label}/contracts/openapi.yaml is missing; run npx --no kit-tools contracts --snapshot ${label}`,
    ];
  const committed = readFileSync(paths.openapi(label), 'utf8');
  let doc: Json;
  try {
    doc = readYaml<Json>(paths.openapi(label));
  } catch (err) {
    return [`openapi.yaml does not parse: ${(err as Error).message}`];
  }
  const problems = [
    ...openapiSchemaProblems(doc).map((p) => `openapi.yaml ${p}`),
    ...contractMatchProblems(paths, label, doc),
  ];
  if (exists(paths.protoIndex(label)))
    problems.push(
      ...validate('proto-index', readJson(paths.protoIndex(label))).map(
        (p) => `proto/index.json ${p}`,
      ),
    );
  // The data and runtime contracts: their schemas, a citation on every
  // element, and no secret (D42, D43).
  const committedText: Record<'data' | 'runtime', string | null> = {
    data: null,
    runtime: null,
  };
  const parsed: { data?: DataContract; runtime?: RuntimeContract } = {};
  for (const [key, file, schema, path] of [
    ['data', 'data.json', 'data-contract', paths.dataContract(label)],
    [
      'runtime',
      'runtime.json',
      'runtime-contract',
      paths.runtimeContract(label),
    ],
  ] as const) {
    if (!exists(path)) {
      problems.push(`${file} is missing; run contracts`);
      continue;
    }
    committedText[key] = readFileSync(path, 'utf8');
    try {
      const value = JSON.parse(committedText[key]) as unknown;
      const invalid = validate(schema, value);
      problems.push(...invalid.map((p) => `${file} ${p}`));
      if (!invalid.length) (parsed as Record<string, unknown>)[key] = value;
    } catch (err) {
      problems.push(`${file} does not parse: ${(err as Error).message}`);
    }
  }
  if (parsed.data && parsed.runtime)
    problems.push(...uncitedProblems(parsed.data, parsed.runtime));
  if (parsed.runtime)
    problems.push(...secretProblems(parsed.runtime, 'runtime.json'));
  if (parsed.data) problems.push(...secretProblems(parsed.data, 'data.json'));
  // What contracts writes now, from the inventories and the source.
  let fresh: ContractFiles | null = null;
  try {
    fresh = buildContracts(paths, label, sources);
  } catch (err) {
    if (!(err instanceof UserError)) throw err;
    problems.push(err.message);
  }
  if (fresh) {
    if (fresh.openapi !== committed)
      problems.push(
        'openapi.yaml differs from what contracts writes now (edited by hand, or the inventory or taxonomy changed without running contracts again)',
      );
    for (const [key, file] of [
      ['data', 'data.json'],
      ['runtime', 'runtime.json'],
    ] as const)
      if (committedText[key] !== null && committedText[key] !== fresh[key])
        problems.push(
          `${file} differs from what contracts writes now (edited by hand, or the inventory changed without running contracts again)`,
        );
    for (const rel of listFiles(paths.protoDir(label)))
      if (!fresh.proto.has(rel))
        problems.push(`proto/${rel} is not a file contracts writes now`);
    for (const [rel, text] of fresh.proto) {
      const path = join(paths.protoDir(label), rel);
      if (!exists(path))
        problems.push(`proto/${rel} is missing; run contracts`);
      else if (lf(readFileSync(path, 'utf8')) !== text)
        problems.push(`proto/${rel} differs from what contracts writes now`);
    }
  }
  // The contract changelog: what oasdiff and buf say now about the two
  // contracts as contracts writes them.
  const from = contractBase(loadConfig(paths), label);
  if (!from) {
    if (exists(paths.contractChanges(label)))
      problems.push(
        `contracts/changes.json exists, but ${label} is the baseline and has nothing to compare with`,
      );
  } else if (!exists(paths.contractChanges(label)))
    problems.push(
      `contracts/changes.json is missing; run contracts (it compares with ${from})`,
    );
  else if (fresh) {
    const recorded = readJson(paths.contractChanges(label));
    problems.push(
      ...validate('contract-changes', recorded).map((p) => `changes.json ${p}`),
    );
    try {
      const now = changesFor(paths, label, fresh, sources, env);
      if (toJson(recorded) !== toJson(now))
        problems.push(
          `contracts/changes.json differs from what oasdiff, buf and the kit's diff say now about ${from} to ${label}; run contracts`,
        );
    } catch (err) {
      if (!(err instanceof UserError)) throw err;
      problems.push(err.message);
    }
  }
  return problems;
}

export const checkContractsCommand: Command = {
  name: 'check-contracts',
  summary:
    'Phase 8: the contracts are valid (OpenAPI 3.1 for the API), every element cited, no secret, the inventory and the contracts match both ways, and everything is what contracts writes now',
  usage: '--snapshot <label>',
  options: { snapshot: { type: 'string' } },
  run: (ctx: Ctx) => {
    const label = required(ctx, 'snapshot');
    return report(
      ctx,
      'check-contracts',
      checkContracts(ctx.paths, label, gitSources(ctx.paths), ctx.env),
    );
  },
};
