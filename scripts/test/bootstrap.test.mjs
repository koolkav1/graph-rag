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
  const bundle = join(dir, 'kit-tools.mjs');
  writeFileSync(
    bundle,
    "import { writeFileSync } from 'node:fs';\n" +
      "const root = process.argv[process.argv.indexOf('--root') + 1];\n" +
      "writeFileSync(root + '/capabilities.config.yaml', '# from ' + process.argv[2] + '\\n');\n",
  );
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
      '.cursor/skills/decipher/SKILL.md',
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
      bootstrap({ target, bundle: stubBundle(), env: {}, log: () => {} })
        .config,
      'kept existing capabilities.config.yaml',
    );
    const empty = temp();
    assert.match(
      bootstrap({ target: empty, bundle: stubBundle(), env: {}, log: () => {} })
        .config,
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
      /npx nx run tools:build/,
    );
  });
});
