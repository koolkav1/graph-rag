// The contract changelog of a walked snapshot (D41): what changed in the API
// contract since the previous snapshot, from oasdiff for openapi.yaml (each
// change with its level; breaking ones flagged) and buf breaking for the
// copied .proto files. Both tools are pinned: contracts writes
// contracts/changes.json, render adds it to the changelog, and ci runs the
// tools again and compares.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { previousSnapshot } from './config.js';
import { exists, readJson, UserError, writeText } from './io.js';
import type { Config } from './types.js';
import type { Paths } from './paths.js';
import type { ProtoIndex } from './contracts.js';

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
        ['changelog', 'base.yaml', 'revision.yaml', '--format', 'json'],
        {
          cwd: dir,
          stdio: ['ignore', 'pipe', 'pipe'],
          env,
        },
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
    return items
      .map((c) => ({
        id: c.id,
        level: LEVELS[c.level] ?? 'info',
        text: c.text,
        operation: c.operation ?? null,
        path: c.path ?? null,
        operation_id: c.operationId ?? null,
      }))
      .sort((a, b) => key(a).localeCompare(key(b)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const key = (c: {
  path: string | null;
  operation: string | null;
  id: string;
  text: string;
}) => `${c.path ?? ''}\0${c.operation ?? ''}\0${c.id}\0${c.text}`;

/** The copied .proto tree of a snapshot: its index and each copy's text, by `<repo>/<path>`. */
export interface ProtoTree {
  index: ProtoIndex | null;
  read: (repoPath: string) => string;
}

/** buf.yaml for a copied tree: one module per repo, at the folder its imports are written from. */
function bufYaml(index: ProtoIndex): string {
  const modules = index.repos.map(
    (r) =>
      `  - path: ${JSON.stringify(`${r.repo}/${r.root}`.replace(/\/+$/, ''))}`,
  );
  return `version: v2\nmodules:\n${modules.join('\n')}\nbreaking:\n  use:\n    - ${BUF_RULES}\n`;
}

function writeTree(dir: string, tree: ProtoTree): void {
  writeText(join(dir, 'buf.yaml'), bufYaml(tree.index!));
  for (const r of tree.index!.repos)
    for (const f of r.files)
      writeText(join(dir, r.repo, f.path), tree.read(`${r.repo}/${f.path}`));
}

/** buf breaking from one copied tree to the next. */
export function protoBreaking(
  base: ProtoTree,
  revision: ProtoTree,
  env: NodeJS.ProcessEnv,
): ContractChanges['proto']['breaking'] {
  const baseFiles =
    base.index?.repos.flatMap((r) =>
      r.files.map((f) => `${r.repo}/${f.path}`),
    ) ?? [];
  if (!baseFiles.length) return [];
  const revFiles = revision.index?.repos.flatMap((r) => r.files) ?? [];
  if (!revFiles.length)
    // buf compares two builds, and a tree with no file does not build: every
    // file was deleted, as buf's FILE_NO_DELETE would say.
    return baseFiles.sort().map((path) => ({
      path,
      line: null,
      type: 'FILE_NO_DELETE',
      message: `Previously present file "${path}" was deleted.`,
    }));
  const bin = requireTool('buf', env);
  const dir = mkdtempSync(join(tmpdir(), 'kit-buf-'));
  try {
    writeTree(join(dir, 'base'), base);
    writeTree(join(dir, 'revision'), revision);
    let out = '';
    try {
      execFileSync(
        bin,
        ['breaking', '.', '--against', '../base', '--error-format', 'json'],
        {
          cwd: join(dir, 'revision'),
          stdio: ['ignore', 'pipe', 'pipe'],
          env: { ...env, BUF_CACHE_DIR: join(dir, 'cache') },
        },
      );
    } catch (err) {
      const e = err as { status?: number; stdout?: Buffer; stderr?: Buffer };
      if (e.status !== 100)
        throw new UserError(
          `buf breaking failed: ${e.stderr?.toString().trim() || e.stdout?.toString().trim() || (err as Error).message}`,
        );
      out = e.stdout?.toString() ?? '';
    }
    return out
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
      )
      .map((b) => ({
        path: b.path ?? '',
        line: b.start_line ?? null,
        type: b.type,
        message: b.message,
      }))
      .sort((a, b) =>
        `${a.path}\0${a.line ?? 0}\0${a.type}\0${a.message}`.localeCompare(
          `${b.path}\0${b.line ?? 0}\0${b.type}\0${b.message}`,
        ),
      );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The snapshot before `label` that the contract changelog compares with, or null for the baseline. */
export function contractBase(config: Config, label: string): string | null {
  return label === config.baseline ? null : previousSnapshot(config, label);
}

/** The committed contract of a snapshot as the changelog tools read it. */
export function committedContract(
  paths: Paths,
  label: string,
): { openapi: string; proto: ProtoTree } | null {
  if (!exists(paths.openapi(label))) return null;
  return {
    openapi: readFileSync(paths.openapi(label), 'utf8'),
    proto: {
      index: exists(paths.protoIndex(label))
        ? readJson<ProtoIndex>(paths.protoIndex(label))
        : null,
      read: (repoPath) =>
        readFileSync(join(paths.protoDir(label), repoPath), 'utf8'),
    },
  };
}

/** The changes from one contract to the next. */
export function contractChanges(
  label: string,
  from: string,
  base: { openapi: string; proto: ProtoTree },
  revision: { openapi: string; proto: ProtoTree },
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
      breaking: protoBreaking(base.proto, revision.proto, env),
    },
  };
}
