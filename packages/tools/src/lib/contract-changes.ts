// The contract changelog of a walked snapshot (D41): what changed in the
// contracts since the previous snapshot, from oasdiff for openapi.yaml (each
// change with its level; breaking ones flagged), buf breaking for the
// copied .proto files, and the kit's own diff for data.json and
// runtime.json (data-changes.ts). Both tools are pinned: contracts writes
// contracts/changes.json, render adds it to the changelog, and ci runs the
// tools again and compares.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { previousSnapshot } from './config.js';
import { UserError, writeText } from './io.js';
import type { Config } from './types.js';
import type { ContractFiles, ProtoIndex } from './contracts.js';
import {
  dataChanges,
  KIT_TOOL,
  type KitChange,
  runtimeChanges,
} from './data-changes.js';
import type { DataContract, RuntimeContract } from './data-contract.js';

export const OASDIFF_VERSION = '1.42.0';
export const BUF_VERSION = '1.76.0';
/** buf's breaking rule category: FILE, its default and the strictest (D41). */
export const BUF_RULES = 'FILE';

export interface ContractChanges {
  snapshot: string;
  from: string;
  openapi: {
    tool: string;
    changes: {
      id: string;
      level: 'breaking' | 'warning' | 'info';
      text: string;
      operation: string | null;
      path: string | null;
      operation_id: string | null;
    }[];
  };
  proto: {
    tool: string;
    rules: string;
    breaking: {
      path: string;
      line: number | null;
      type: string;
      message: string;
    }[];
  };
  /** The kit's own diff of data.json (D42). */
  data: { tool: string; changes: KitChange[] };
  /** The kit's own diff of runtime.json (D43). */
  runtime: { tool: string; changes: KitChange[] };
}

export type ToolName = 'oasdiff' | 'buf';

/**
 * The command that runs a tool. buf comes with the kit (`@bufbuild/buf`, a
 * dependency of `@graph-rag-kit/nx`); oasdiff is a person's install, on
 * PATH. Either may be given by path in OASDIFF_BIN and BUF_BIN.
 */
export function toolCommand(name: ToolName, env: NodeJS.ProcessEnv): string {
  const set = env[name === 'oasdiff' ? 'OASDIFF_BIN' : 'BUF_BIN'];
  if (set) return set;
  if (name === 'buf') {
    try {
      const require = createRequire(import.meta.url);
      const bin = join(
        dirname(require.resolve('@bufbuild/buf/package.json')),
        'bin',
        'buf',
      );
      if (existsSync(bin)) return bin;
    } catch {
      // not installed beside the kit: fall back to PATH
    }
  }
  return name;
}

/** The version a tool reports, or null when it cannot be run. */
export function toolVersion(
  name: ToolName,
  env: NodeJS.ProcessEnv,
): string | null {
  try {
    const out = execFileSync(toolCommand(name, env), ['--version'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
    }).toString();
    return out.match(/(\d+\.\d+\.\d+\S*)/)?.[1] ?? null;
  } catch {
    return null;
  }
}

const INSTALL: Record<ToolName, string> = {
  oasdiff: `install oasdiff ${OASDIFF_VERSION} on PATH (a release from github.com/oasdiff/oasdiff; the shipped capabilities-checks workflow installs it), or set OASDIFF_BIN`,
  buf: `buf ${BUF_VERSION} comes with @graph-rag-kit/nx (@bufbuild/buf); run npm ci, or set BUF_BIN`,
};

/** Null when the pinned version of the tool runs, else what to do. */
export function toolProblem(
  name: ToolName,
  env: NodeJS.ProcessEnv,
): string | null {
  const want = name === 'oasdiff' ? OASDIFF_VERSION : BUF_VERSION;
  const got = toolVersion(name, env);
  if (got === want) return null;
  return `${name} ${want} is needed${got ? `, found ${got}` : ', not found'}: ${INSTALL[name]}`;
}

function requireTool(name: ToolName, env: NodeJS.ProcessEnv): string {
  const problem = toolProblem(name, env);
  if (problem) throw new UserError(problem);
  return toolCommand(name, env);
}

const LEVELS: Record<
  number,
  ContractChanges['openapi']['changes'][number]['level']
> = {
  3: 'breaking',
  2: 'warning',
  1: 'info',
};

/** Code-unit order, the same on every machine (localeCompare follows the locale). */
const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The environment the tools run in: oasdiff's own settings file is not read, so its texts are the same everywhere. */
function toolEnv(env: NodeJS.ProcessEnv, extra: Record<string, string> = {}) {
  const { OASDIFF_CONFIG: _config, ...rest } = env;
  return { ...rest, ...extra };
}

/** oasdiff's changelog between two openapi.yaml texts, sorted. */
export function openapiChanges(
  base: string,
  revision: string,
  env: NodeJS.ProcessEnv,
): ContractChanges['openapi']['changes'] {
  const bin = requireTool('oasdiff', env);
  const dir = mkdtempSync(join(tmpdir(), 'kit-oasdiff-'));
  try {
    writeText(join(dir, 'base.yaml'), base);
    writeText(join(dir, 'revision.yaml'), revision);
    let out: string;
    try {
      out = execFileSync(
        bin,
        [
          'changelog',
          'base.yaml',
          'revision.yaml',
          '--format',
          'json',
          '--lang',
          'en',
        ],
        { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], env: toolEnv(env) },
      ).toString();
    } catch (err) {
      throw new UserError(
        `oasdiff failed: ${(err as { stderr?: Buffer }).stderr?.toString().trim() || (err as Error).message}`,
      );
    }
    const items = (JSON.parse(out.trim() || '[]') ?? []) as {
      id: string;
      level: number;
      text: string;
      operation?: string;
      path?: string;
      operationId?: string;
    }[];
    const key = (c: {
      path: string | null;
      operation: string | null;
      id: string;
      text: string;
    }) => `${c.path ?? ''}\0${c.operation ?? ''}\0${c.id}\0${c.text}`;
    return items
      .map((c) => ({
        id: c.id,
        level: LEVELS[c.level] ?? 'info',
        text: c.text,
        operation: c.operation ?? null,
        path: c.path ?? null,
        operation_id: c.operationId ?? null,
      }))
      .sort((a, b) => byCodeUnit(key(a), key(b)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The .proto copies of a contract: its index and each copy's text, by `<repo>/<path>`. */
export interface ProtoTree {
  index: ProtoIndex | null;
  read: (repoPath: string) => string;
}

/** The .proto copies of contract files contracts wrote (never read from a pull request's files, D41). */
export function protoTree(files: ContractFiles): ProtoTree {
  const index = files.proto.get('index.json');
  return {
    index: index ? (JSON.parse(index) as ProtoIndex) : null,
    read: (repoPath) => files.proto.get(repoPath) ?? '',
  };
}

type Breaking = ContractChanges['proto']['breaking'][number];

/**
 * One repo's copies, laid out from the folder their imports are written
 * from (so a root that moves between snapshots does not look like every
 * file deleted), with a buf.yaml. Paths that would leave `dir` are refused.
 */
function writeRepoTree(
  dir: string,
  repo: ProtoIndex['repos'][number],
  tree: ProtoTree,
): void {
  writeText(
    join(dir, 'buf.yaml'),
    `version: v2\nbreaking:\n  use:\n    - ${BUF_RULES}\n`,
  );
  for (const f of repo.files) {
    if (!f.path.startsWith(repo.root))
      throw new UserError(
        `${repo.repo}: ${f.path} is outside ${repo.root}, the folder its imports are written from`,
      );
    const target = resolve(dir, f.path.slice(repo.root.length));
    const rel = relative(dir, target);
    if (!rel || rel.startsWith('..') || resolve(dir, rel) !== target)
      throw new UserError(
        `${repo.repo}: ${f.path} is not a path inside the repo`,
      );
    writeText(target, tree.read(`${repo.repo}/${f.path}`));
  }
}

/** Each file of a repo's copies reported deleted, as buf's FILE_NO_DELETE would. */
const deleted = (repo: ProtoIndex['repos'][number]): Breaking[] =>
  repo.files.map((f) => ({
    path: `${repo.repo}/${f.path}`,
    line: null,
    type: 'FILE_NO_DELETE',
    message: `Previously present file "${repo.repo}/${f.path}" was deleted.`,
  }));

/**
 * buf breaking from one contract's .proto copies to the next, one repo at a
 * time (buf pairs a workspace's modules by position, and refuses a path in
 * two of them). A repo that no longer serves gRPC has every file deleted; a
 * repo new in the revision breaks nothing.
 */
export function protoBreaking(
  base: ProtoTree,
  revision: ProtoTree,
  env: NodeJS.ProcessEnv,
): Breaking[] {
  const out: Breaking[] = [];
  for (const before of base.index?.repos ?? []) {
    if (!before.files.length) continue;
    const after = revision.index?.repos.find((r) => r.repo === before.repo);
    if (!after?.files.length) {
      out.push(...deleted(before));
      continue;
    }
    const bin = requireTool('buf', env);
    const dir = mkdtempSync(join(tmpdir(), 'kit-buf-'));
    try {
      writeRepoTree(join(dir, 'base'), before, base);
      writeRepoTree(join(dir, 'revision'), after, revision);
      let stdout = '';
      try {
        execFileSync(
          bin,
          ['breaking', '.', '--against', '../base', '--error-format', 'json'],
          {
            cwd: join(dir, 'revision'),
            stdio: ['ignore', 'pipe', 'pipe'],
            env: toolEnv(env, { BUF_CACHE_DIR: join(dir, 'cache') }),
          },
        );
      } catch (err) {
        const e = err as { status?: number; stdout?: Buffer; stderr?: Buffer };
        stdout = e.stdout?.toString() ?? '';
        if (e.status !== 100)
          throw new UserError(
            `buf breaking failed for ${before.repo}: ${e.stderr?.toString().trim() || stdout.trim() || (err as Error).message}`,
          );
      }
      const findings = stdout
        .split('\n')
        .filter((l) => l.trim())
        .map(
          (l) =>
            JSON.parse(l) as {
              path?: string;
              start_line?: number;
              type: string;
              message: string;
            },
        );
      // buf also exits 100 when a tree does not compile: that is a failure,
      // never a finding.
      const compile = findings.filter((b) => b.type === 'COMPILE');
      if (compile.length)
        throw new UserError(
          `buf could not compile the .proto copies of ${before.repo}: ${compile.map((b) => b.message).join('; ')}`,
        );
      for (const b of findings) {
        // A deleted file has no path in the revision; buf names it in the message.
        const path = b.path || /"([^"]+)"/.exec(b.message)?.[1] || '';
        out.push({
          path: `${before.repo}/${(b.path ? after.root : before.root) + path}`,
          line: b.path ? (b.start_line ?? null) : null,
          type: b.type,
          message: b.message,
        });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  const key = (b: Breaking) =>
    `${b.path}\0${String(b.line ?? 0).padStart(9, '0')}\0${b.type}\0${b.message}`;
  return out.sort((a, b) => byCodeUnit(key(a), key(b)));
}

/** The snapshot before `label` that the contract changelog compares with, or null for the baseline. */
export function contractBase(config: Config, label: string): string | null {
  return label === config.baseline ? null : previousSnapshot(config, label);
}

/** The changes from one contract to the next, both as contracts writes them now. */
export function contractChanges(
  label: string,
  from: string,
  base: ContractFiles,
  revision: ContractFiles,
  env: NodeJS.ProcessEnv,
): ContractChanges {
  return {
    snapshot: label,
    from,
    openapi: {
      tool: `oasdiff ${OASDIFF_VERSION}`,
      changes: openapiChanges(base.openapi, revision.openapi, env),
    },
    proto: {
      tool: `buf ${BUF_VERSION}`,
      rules: BUF_RULES,
      breaking: protoBreaking(protoTree(base), protoTree(revision), env),
    },
    data: {
      tool: KIT_TOOL,
      changes: dataChanges(
        JSON.parse(base.data) as DataContract,
        JSON.parse(revision.data) as DataContract,
      ),
    },
    runtime: {
      tool: KIT_TOOL,
      changes: runtimeChanges(
        JSON.parse(base.runtime) as RuntimeContract,
        JSON.parse(revision.runtime) as RuntimeContract,
      ),
    },
  };
}
