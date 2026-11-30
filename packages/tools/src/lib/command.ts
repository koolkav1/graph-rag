import type { ParseArgsOptionsConfig } from 'node:util';
import { UserError } from './io.js';
import { Paths } from './paths.js';

export type OptionValue = string | boolean | string[] | undefined;

export interface Ctx {
  paths: Paths;
  opts: Record<string, OptionValue>;
  env: NodeJS.ProcessEnv;
  out: (line: string) => void;
  err: (line: string) => void;
}

export interface Command {
  name: string;
  /** One line for the command list. */
  summary: string;
  /** Options after the command name, e.g. "--snapshot <label> [--ids EP-0001,EP-0002]". */
  usage: string;
  options?: ParseArgsOptionsConfig;
  run(ctx: Ctx): number | Promise<number>;
}

export function str(ctx: Ctx, name: string): string | undefined {
  const v = ctx.opts[name];
  return typeof v === 'string' ? v : undefined;
}

export function required(ctx: Ctx, name: string): string {
  const v = str(ctx, name);
  if (!v) throw new UserError(`--${name} is required`);
  return v;
}

export function flag(ctx: Ctx, name: string): boolean {
  return ctx.opts[name] === true;
}

/** Comma-separated list option; repeated flags are joined too. */
export function list(ctx: Ctx, name: string): string[] {
  const v = ctx.opts[name];
  const parts = Array.isArray(v) ? v : typeof v === 'string' ? [v] : [];
  return parts
    .flatMap((p) => p.split(','))
    .map((p) => p.trim())
    .filter(Boolean);
}

/** Print problems and return the exit code: 0 when there are none. */
export function report(
  ctx: Ctx,
  check: string,
  problems: string[],
  okMessage = 'ok',
): number {
  for (const p of problems) ctx.err(`${check}: ${p}`);
  if (problems.length) {
    ctx.err(
      `${check}: FAILED (${problems.length} problem${problems.length === 1 ? '' : 's'})`,
    );
    return 1;
  }
  ctx.out(`${check}: ${okMessage}`);
  return 0;
}
