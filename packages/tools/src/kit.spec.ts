// The kit installed through its Nx plugin: preflight finds the install, and
// ci fails when a kit-owned file differs from the installed kit's.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { main } from './cli.js';
import { kitBin, kitRoot } from './lib/kit.js';

const dirs: string[] = [];
afterAll(() =>
  dirs.forEach((d) => rmSync(d, { recursive: true, force: true })),
);

async function run(root: string, ...args: string[]) {
  const out: string[] = [];
  const code = await main([...args, '--root', root], process.env, {
    out: (l: string) => out.push(l),
    err: (l: string) => out.push(l),
  });
  return { code, out: out.join('\n') };
}

/** A repo with the kit-owned files written the way the init generator writes them. */
async function installed(): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), 'kit-installed-'));
  dirs.push(root);
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root });
  const kit = kitRoot()!;
  const files = (await import(
    pathToFileURL(join(kit, 'scripts', 'lib', 'kit-files.mjs')).href
  )) as {
    kitFiles(o: { kitRoot: string; packageManager: string }): {
      owned: { path: string; content: string }[];
    };
  };
  for (const f of files.kitFiles({ kitRoot: kit, packageManager: 'npm' })
    .owned) {
    mkdirSync(dirname(join(root, f.path)), { recursive: true });
    writeFileSync(join(root, f.path), f.content);
  }
  writeFileSync(
    join(root, 'kit-install.json'),
    JSON.stringify({ package: '@graph-rag-kit/nx', packageManager: 'npm' }),
  );
  return root;
}

describe('the kit installed with its Nx plugin', () => {
  it('finds its own files and commands in the kit repository', () => {
    expect(kitRoot()).not.toBeNull();
    expect(kitBin('kit-graph')).toMatch(/kit-graph\.mjs$/);
  });

  it('passes ci with the kit-owned files as installed, and fails on any change to them', async () => {
    const root = await installed();
    const clean = await run(root, 'ci');
    expect(clean.out).toContain('ok    check-kit-files');
    writeFileSync(join(root, 'prompts', 'continue-flow.md'), 'edited\n');
    writeFileSync(join(root, 'prompts', 'extra.md'), 'mine\n');
    const edited = await run(root, 'ci');
    expect(edited.code).toBe(1);
    expect(edited.out).toContain('FAIL  check-kit-files');
    expect(edited.out).toContain(
      "prompts/continue-flow.md: differs from the kit's copy; never edit kit-owned files",
    );
    expect(edited.out).toContain(
      "prompts/extra.md: not part of the kit's prompts/",
    );
  });

  it('preflight for setup needs an Nx workspace with the kit installed', async () => {
    const root = mkdtempSync(join(tmpdir(), 'kit-empty-'));
    dirs.push(root);
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root });
    const bare = await run(root, 'preflight', '--phase', 'bootstrap');
    expect(bare.code).toBe(1);
    expect(bare.out).toContain(
      'FAIL  nx workspace: no nx.json: create the repo with npx create-nx-workspace@24',
    );
    expect(bare.out).toContain(
      'FAIL  kit: no kit-install.json: run npx nx add @graph-rag-kit/nx',
    );
    writeFileSync(join(root, 'nx.json'), '{}\n');
    writeFileSync(
      join(root, 'kit-install.json'),
      JSON.stringify({ version: '0.1.0' }),
    );
    const ready = await run(root, 'preflight', '--phase', 'bootstrap');
    expect(ready.out).toContain('ok    nx workspace');
    expect(ready.out).toContain('ok    kit: @graph-rag-kit/nx 0.1.0');
  });
});
