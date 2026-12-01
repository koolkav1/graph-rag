// The init generator on an in-memory workspace: what it installs, what it
// leaves alone, and that running it again (as the sync migration does) puts
// the kit-owned files back exactly.

import { createTreeWithEmptyWorkspace } from '@nx/devkit/testing';
import type { Tree } from '@nx/devkit';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import syncKitFiles from '../../migrations/sync-kit-files';
import { initGenerator, kitRoot } from './init';

const kit = kitRoot();
const kitText = (rel: string) => readFileSync(join(kit, rel), 'utf8');

describe('init', () => {
  let tree: Tree;
  beforeEach(() => {
    tree = createTreeWithEmptyWorkspace();
    tree.write('README.md', '# My workspace\n');
    tree.write('AGENTS.md', '# Nx guidelines\n\nUse nx run.\n');
    tree.write('.gitignore', 'node_modules\n.env\n');
  });

  it('installs the kit-owned files, skills and record, and keeps what the workspace had', async () => {
    await initGenerator(tree, { packageManager: 'npm', harnesses: 'claude' });
    expect(tree.read('AGENTS.md', 'utf-8')).toBe(
      kitText('templates/capabilities-repo/AGENTS.md'),
    );
    expect(tree.read('CLAUDE.md', 'utf-8')).toBe('@AGENTS.md\n');
    // The workspace's own agent notes move to AGENTS.local.md.
    expect(tree.read('AGENTS.local.md', 'utf-8')).toContain('Use nx run.');
    // Its README stays; the kit's goes beside it.
    expect(tree.read('README.md', 'utf-8')).toBe('# My workspace\n');
    expect(tree.exists('CAPABILITIES.md')).toBe(true);
    expect(tree.read('prompts/continue-flow.md', 'utf-8')).toBe(
      kitText('prompts/continue-flow.md'),
    );
    expect(tree.exists('schemas/manifest.schema.json')).toBe(true);
    expect(tree.read('project.json', 'utf-8')).toContain('"kit-tools ci"');
    const workflow = tree.read(
      '.github/workflows/capabilities-checks.yml',
      'utf-8',
    )!;
    expect(workflow).toContain('      - run: npm ci');
    expect(workflow).not.toContain('kit:install');
    const ignore = tree.read('.gitignore', 'utf-8')!;
    expect(ignore.match(/^\.env$/gm)).toHaveLength(1);
    expect(ignore).toContain('MEMORIES.md');
    // Skills in the master folder and the chosen harness, with wrappers.
    expect(tree.exists('.agents/skills/preflight/SKILL.md')).toBe(true);
    expect(tree.exists('.claude/skills/preflight/SKILL.md')).toBe(true);
    expect(tree.exists('.cursor/skills/preflight')).toBe(false);
    expect(tree.exists('.claude/agents/verifier.md')).toBe(true);
    const record = JSON.parse(tree.read('kit-install.json', 'utf-8')!);
    expect(record).toMatchObject({
      package: '@graph-rag-kit/nx',
      packageManager: 'npm',
      harnesses: ['agents', 'claude'],
    });
    expect(record.sets).toContain('pipeline');
    expect(record.sets).not.toContain('design');
  });

  it('writes the pnpm steps into the workflows', async () => {
    await initGenerator(tree, { packageManager: 'pnpm', harnesses: 'agents' });
    const workflow = tree.read(
      '.github/workflows/capabilities-agent-continue.yml',
      'utf-8',
    )!;
    expect(workflow).toContain('      - uses: pnpm/action-setup@v4');
    expect(workflow).toContain('      - run: pnpm install --frozen-lockfile');
  });

  it('restores the kit-owned files on a rerun with the recorded choices, and removes what the kit no longer ships', async () => {
    await initGenerator(tree, {
      packageManager: 'pnpm',
      harnesses: 'agents,cursor',
      design: true,
    });
    tree.write('prompts/continue-flow.md', 'edited by hand\n');
    tree.write('prompts/retired-prompt.md', 'from an old release\n');
    tree.write('README.md', '# Ours, edited\n');
    await syncKitFiles(tree);
    expect(tree.read('prompts/continue-flow.md', 'utf-8')).toBe(
      kitText('prompts/continue-flow.md'),
    );
    expect(tree.exists('prompts/retired-prompt.md')).toBe(false);
    expect(tree.read('README.md', 'utf-8')).toBe('# Ours, edited\n');
    // The recorded choices carry over: pnpm, the harnesses, the design set.
    expect(
      tree.read('.github/workflows/capabilities-checks.yml', 'utf-8'),
    ).toContain('pnpm install');
    expect(tree.exists('.cursor/skills/design-brief/SKILL.md')).toBe(true);
    // AGENTS.md is the kit's now, so nothing moves to AGENTS.local.md twice.
    expect(
      tree.read('AGENTS.local.md', 'utf-8')!.match(/moved from AGENTS.md/g),
    ).toHaveLength(1);
  });

  it('syncs an install that recorded a framework set the kit has since dropped', async () => {
    // Upstream framework skills need the network, so only the design set here.
    await initGenerator(tree, { harnesses: 'agents', design: true });
    const record = JSON.parse(tree.read('kit-install.json', 'utf-8')!);
    tree.write(
      'kit-install.json',
      JSON.stringify({
        ...record,
        sets: [...record.sets, 'framework-astro'].sort(),
      }),
    );
    await syncKitFiles(tree);
    const after = JSON.parse(tree.read('kit-install.json', 'utf-8')!);
    expect(after.sets).toContain('design');
    expect(after.sets).not.toContain('framework-astro');
    await expect(initGenerator(tree, { frameworks: 'astro' })).rejects.toThrow(
      /Astro is deferred \(D30\)/,
    );
  });

  it('refuses to replace a skill the workspace wrote itself', async () => {
    tree.write(
      '.agents/skills/preflight/SKILL.md',
      '---\nname: preflight\n---\nmine\n',
    );
    await expect(initGenerator(tree, { harnesses: 'agents' })).rejects.toThrow(
      /was not installed by the kit/,
    );
  });

  it('the sync migration does nothing in a workspace without the kit', async () => {
    await syncKitFiles(tree);
    expect(tree.exists('kit-install.json')).toBe(false);
  });
});

describe('init in the kit repository', () => {
  it('refuses to install the kit into itself', async () => {
    const tree = createTreeWithEmptyWorkspace();
    tree.write('scripts/lib/kit-files.mjs', '');
    tree.write('templates/capabilities-repo/AGENTS.md', '');
    await expect(initGenerator(tree, {})).rejects.toThrow(
      /the graph-rag kit itself/,
    );
  });
});

describe('init and the role models', () => {
  it("takes the role wrappers' models from .env", async () => {
    const tree = createTreeWithEmptyWorkspace();
    tree.write('.env', 'MODEL_VERIFIER=example-verifier-model\n');
    await initGenerator(tree, { harnesses: 'claude' });
    expect(tree.read('.claude/agents/verifier.md', 'utf-8')).toContain(
      'model: "example-verifier-model"',
    );
  });
});

describe('init, review of build step 5c', () => {
  it('removes a file a release dropped from a skill folder', async () => {
    const tree = createTreeWithEmptyWorkspace();
    await initGenerator(tree, { harnesses: 'agents' });
    tree.write('.agents/skills/verifier/old-notes.md', 'from an old release\n');
    await syncKitFiles(tree);
    expect(tree.exists('.agents/skills/verifier/old-notes.md')).toBe(false);
    expect(tree.exists('.agents/skills/verifier/SKILL.md')).toBe(true);
  });

  it("stops on the first install rather than delete the team's files in prompts/", async () => {
    const tree = createTreeWithEmptyWorkspace();
    tree.write('prompts/team.md', 'ours\n');
    await expect(initGenerator(tree, { harnesses: 'agents' })).rejects.toThrow(
      /prompts\/team\.md: not the kit's/,
    );
    expect(tree.read('prompts/team.md', 'utf-8')).toBe('ours\n');
  });

  it("refuses a team's skill in a harness folder the kit has not installed into before", async () => {
    const tree = createTreeWithEmptyWorkspace();
    await initGenerator(tree, { harnesses: 'agents' });
    tree.write(
      '.cursor/skills/verifier/SKILL.md',
      '---\nname: verifier\n---\nours\n',
    );
    await expect(
      initGenerator(tree, { harnesses: 'agents,cursor' }),
    ).rejects.toThrow(
      /\.cursor\/skills\/verifier exists and was not installed/,
    );
  });

  it('writes the team files once: no CAPABILITIES.md beside its own README, and nothing comes back after a delete', async () => {
    const tree = createTreeWithEmptyWorkspace();
    if (tree.exists('README.md')) tree.delete('README.md');
    await initGenerator(tree, { harnesses: 'agents' });
    expect(tree.exists('README.md')).toBe(true);
    tree.delete('inputs/jira/README.md');
    await syncKitFiles(tree);
    expect(tree.exists('CAPABILITIES.md')).toBe(false);
    expect(tree.exists('inputs/jira/README.md')).toBe(false);
    expect(tree.read('.gitignore', 'utf-8')).toContain('!.env.example');
    expect(tree.exists('.env.example')).toBe(true);
  });
});
