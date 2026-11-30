import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { bootstrap } from '../bootstrap.mjs';

const dirs = [];
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), 'kit-boot-'));
  dirs.push(d);
  return d;
};
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** A stand-in tools bundle: records its arguments instead of doing work. */
function stubBundle() {
  const dir = temp();
  mkdirSync(join(dir, 'schemas'));
  writeFileSync(join(dir, 'schemas', 'config.schema.json'), '{}\n');
  mkdirSync(join(dir, 'chat'));
  writeFileSync(join(dir, 'chat', 'chat-client.ts'), '// chat client\n');
  const bundle = join(dir, 'kit-tools.mjs');
  writeFileSync(
    bundle,
    "import { writeFileSync } from 'node:fs';\n" +
      "const root = process.argv[process.argv.indexOf('--root') + 1];\n" +
      "writeFileSync(root + '/capabilities.config.yaml', '# from ' + process.argv[2] + '\\n');\n",
  );
  return bundle;
}

/** A stand-in graph bundle. */
function stubGraphBundle() {
  const bundle = join(temp(), 'kit-graph.mjs');
  writeFileSync(bundle, '// kit-graph stand-in\n');
  return bundle;
}

describe('bootstrap', () => {
  it('installs template, prompts, schemas, tools and skills; keeps team-owned files', () => {
    const target = temp();
    writeFileSync(join(target, 'README.md'), '# ours\n');
    writeFileSync(join(target, 'AGENTS.md'), 'stale\n');
    const { kept } = bootstrap({
      target,
      bundle: stubBundle(),
      graphBundle: stubGraphBundle(),
      env: { SOURCE_REPO_1_URL: 'https://github.com/example-org/app' },
      log: () => {},
    });
    assert.deepEqual(kept, ['README.md']);
    assert.equal(readFileSync(join(target, 'README.md'), 'utf8'), '# ours\n');
    assert.match(
      readFileSync(join(target, 'AGENTS.md'), 'utf8'),
      /Rules for every agent/,
    );
    for (const path of [
      '.github/workflows/checks.yml',
      'prompts/0.1-bootstrap.md',
      'prompts/phase1-batch.md',
      'schemas/config.schema.json',
      'tools/kit/kit-tools.mjs',
      'tools/kit/kit-graph.mjs',
      'tools/kit/chat/chat-client.ts',
      'prompts/phase3-graph.md',
      'prompts/phase55-design.md',
      'prompts/phase6-chat.md',
      'prompts/phase6-jobs.md',
      'schemas/config.schema.json',
      '.cursor/skills/decipher/SKILL.md',
      '.claude/skills/triage-judge/SKILL.md',
      '.claude/agents/triage-judge.md',
      '.claude/agents/gap-analyst.md',
      'prompts/phase5-roadmap.md',
      '.claude/agents/verifier.md',
      '.github/agents/backend-explorer.agent.md',
      'skills-lock.json',
      'kit.lock',
    ]) {
      assert.ok(existsSync(join(target, path)), `${path} installed`);
    }
    assert.equal(
      readFileSync(join(target, 'capabilities.config.yaml'), 'utf8'),
      '# from config-from-env\n',
    );
  });

  it('leaves an existing config alone and explains a missing one', () => {
    const target = temp();
    writeFileSync(join(target, 'capabilities.config.yaml'), 'mine\n');
    assert.equal(
      bootstrap({
        target,
        bundle: stubBundle(),
        graphBundle: stubGraphBundle(),
        env: {},
        log: () => {},
      }).config,
      'kept existing capabilities.config.yaml',
    );
    const empty = temp();
    assert.match(
      bootstrap({
        target: empty,
        bundle: stubBundle(),
        graphBundle: stubGraphBundle(),
        env: {},
        log: () => {},
      }).config,
      /set SOURCE_REPO_1_URL/,
    );
  });

  it('refuses to run without the tools bundle', () => {
    assert.throws(
      () =>
        bootstrap({
          target: temp(),
          bundle: '/nope/kit-tools.mjs',
          log: () => {},
        }),
      /tools bundle not found/,
    );
  });

  it('refuses to run without the graph bundle', () => {
    assert.throws(
      () =>
        bootstrap({
          target: temp(),
          bundle: stubBundle(),
          graphBundle: '/nope/kit-graph.mjs',
          log: () => {},
        }),
      /graph bundle not found.*npx nx run-many -t build -p tools graph/,
    );
  });
});
