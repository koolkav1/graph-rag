import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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
import { after, before, describe, it } from 'node:test';
import {
  check,
  install,
  recordedFrameworks,
  resolveSets,
} from '../install-skills.mjs';
import {
  hashDir,
  kitSkillDir,
  loadManifest,
  readFrontmatterName,
} from '../lib/skills.mjs';
import { check as vendorCheck, vendor } from '../vendor-skills.mjs';

const roots = [];
function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'kit-test-'));
  roots.push(dir);
  return dir;
}
after(() => roots.forEach((d) => rmSync(d, { recursive: true, force: true })));

function writeSkill(dir, name, body = 'Do the thing.') {
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'SKILL.md'),
    `---\nname: ${name}\ndescription: test skill\n---\n${body}\n`,
  );
}

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
    .toString()
    .trim();
}

/** A git repo standing in for a third-party skills repo. Returns { path, sha }. */
function makeUpstreamRepo() {
  const repo = tempDir();
  git(repo, 'init', '-q');
  git(repo, 'config', 'user.email', 'test@example.com');
  git(repo, 'config', 'user.name', 'test');
  git(repo, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
  writeSkill(join(repo, 'skills', 'up-one'), 'up-one');
  writeSkill(join(repo, 'skills', 'odd'), 'vendor::odd');
  writeSkill(join(repo, 'skills', 'not-wanted'), 'not-wanted');
  writeFileSync(join(repo, 'LICENSE'), 'MIT License (fixture)\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'fixture');
  return { path: repo, sha: git(repo, 'rev-parse', 'HEAD') };
}

function makeKit(upstream) {
  const kit = tempDir();
  writeSkill(join(kit, 'skills', 'local-core'), 'local-core');
  writeSkill(join(kit, 'skills', 'local-angular'), 'local-angular');
  writeSkill(join(kit, 'skills', 'local-role'), 'local-role');
  const source = (path, extra = {}) => ({
    repo: upstream.path,
    sha: upstream.sha,
    path,
    license: 'MIT',
    licenseFile: 'LICENSE',
    ...extra,
  });
  const manifest = {
    sets: {
      core: { description: 'core', default: true },
      extra: { description: 'extra', default: false },
      'framework-angular': { description: 'ng', default: false },
      design: { description: 'design', default: false },
    },
    skills: [
      { name: 'local-core', set: 'core', mode: 'local' },
      {
        name: 'vendored-odd',
        set: 'core',
        mode: 'vendored',
        source: source('skills/odd', { renameFrom: 'vendor::odd' }),
      },
      {
        name: 'up-one',
        set: 'extra',
        mode: 'upstream',
        source: source('skills/up-one'),
      },
      { name: 'local-angular', set: 'framework-angular', mode: 'local' },
      {
        name: 'local-role',
        set: 'core',
        mode: 'local',
        agent: { tier: 'reader', description: 'A test role.' },
      },
    ],
  };
  mkdirSync(join(kit, 'skills', 'vendor'), { recursive: true });
  writeFileSync(
    join(kit, 'skills', 'manifest.json'),
    JSON.stringify(manifest, null, 2),
  );
  return kit;
}

describe('vendor-skills', () => {
  let kit;
  before(() => {
    kit = makeKit(makeUpstreamRepo());
    vendor(kit);
  });
  const oddDir = () =>
    kitSkillDir(
      kit,
      loadManifest(kit).skills.find((s) => s.name === 'vendored-odd'),
    );

  it('copies vendored skills with the rename, licence and notice', () => {
    const dir = oddDir();
    assert.ok(existsSync(dir), 'vendored folder exists');
    assert.equal(readFrontmatterName(dir), 'vendored-odd');
    assert.match(
      readFileSync(join(dir, 'LICENSE.upstream'), 'utf8'),
      /MIT License/,
    );
    assert.match(
      readFileSync(join(kit, 'skills', 'vendor', 'NOTICE.md'), 'utf8'),
      /Renamed from `vendor::odd`/,
    );
    assert.deepEqual(vendorCheck(kit), []);
  });

  it('reports a vendored skill edited by hand', () => {
    const file = join(oddDir(), 'SKILL.md');
    const original = readFileSync(file, 'utf8');
    writeFileSync(file, original + 'tampered\n');
    try {
      assert.match(
        vendorCheck(kit).join('\n'),
        /vendored-odd: content differs/,
      );
    } finally {
      writeFileSync(file, original);
    }
  });
});

describe('install-skills', () => {
  let kit;
  before(() => {
    kit = makeKit(makeUpstreamRepo());
    vendor(kit);
  });

  it('installs the default sets into every harness folder and passes check', () => {
    const target = tempDir();
    const plan = install({ kitRoot: kit, target });
    assert.deepEqual(plan.sets, ['core']);
    assert.deepEqual(plan.install.sort(), [
      'local-core',
      'local-role',
      'vendored-odd',
    ]);
    for (const h of ['.agents', '.claude', '.cursor', '.github']) {
      assert.ok(
        existsSync(join(target, h, 'skills', 'local-core', 'SKILL.md')),
        `${h} has local-core`,
      );
    }
    const lock = JSON.parse(
      readFileSync(join(target, 'skills-lock.json'), 'utf8'),
    );
    assert.equal(
      lock.skills['local-core'].hash,
      hashDir(join(target, '.agents/skills/local-core')),
    );
    assert.ok(!existsSync(join(target, 'kit.lock')));
    assert.deepEqual(check({ target }), []);
  });

  it('fetches upstream skills at the pinned commit, adds framework sets', () => {
    const target = tempDir();
    install({
      kitRoot: kit,
      target,
      sets: ['core', 'extra'],
      frameworks: ['angular'],
    });
    assert.equal(
      readFrontmatterName(join(target, '.cursor/skills/up-one')),
      'up-one',
    );
    assert.ok(existsSync(join(target, '.claude/skills/local-angular')));
    assert.ok(
      !existsSync(join(target, '.claude/skills/not-wanted')),
      'only listed paths are copied',
    );
  });

  it('check reports a skill edited after install', () => {
    const target = tempDir();
    install({ kitRoot: kit, target });
    writeFileSync(join(target, '.cursor/skills/local-core/SKILL.md'), 'edited');
    assert.deepEqual(check({ target }), [
      '.cursor/skills/local-core: changed since install',
    ]);
  });

  it('removes skills it installed earlier but keeps the target own skills', () => {
    const target = tempDir();
    writeSkill(join(target, '.claude/skills/my-own'), 'my-own');
    install({ kitRoot: kit, target, frameworks: ['angular'] });
    const plan = install({ kitRoot: kit, target });
    assert.deepEqual(plan.remove, ['local-angular']);
    assert.ok(!existsSync(join(target, '.agents/skills/local-angular')));
    assert.ok(existsSync(join(target, '.claude/skills/my-own')));
  });

  it('removes skills from a harness that is dropped', () => {
    const target = tempDir();
    install({ kitRoot: kit, target });
    install({ kitRoot: kit, target, harnesses: ['agents', 'claude'] });
    assert.ok(!existsSync(join(target, '.cursor/skills/local-core')));
    assert.ok(existsSync(join(target, '.claude/skills/local-core')));
  });

  it('refuses to overwrite a skill it did not install, unless forced', () => {
    const target = tempDir();
    writeSkill(join(target, '.cursor/skills/local-core'), 'local-core', 'mine');
    assert.throws(
      () => install({ kitRoot: kit, target }),
      /was not installed by the kit/,
    );
    install({ kitRoot: kit, target, force: true });
    assert.deepEqual(check({ target }), []);
  });

  it('writes agent wrappers with the model for the role tier, per harness', () => {
    const target = tempDir();
    install({
      kitRoot: kit,
      target,
      env: {
        MODEL_READER: 'strong-model',
        CURSOR_MODEL_READER: 'cursor-model',
      },
    });
    const cursor = readFileSync(
      join(target, '.cursor/agents/local-role.md'),
      'utf8',
    );
    const claude = readFileSync(
      join(target, '.claude/agents/local-role.md'),
      'utf8',
    );
    const copilot = readFileSync(
      join(target, '.github/agents/local-role.agent.md'),
      'utf8',
    );
    assert.match(
      cursor,
      /^---\nname: local-role\ndescription: "A test role."\nmodel: "cursor-model"\n---/,
    );
    assert.match(claude, /model: "strong-model"/);
    assert.match(copilot, /\.github\/skills\/local-role\/SKILL\.md/);
    install({ kitRoot: kit, target, env: {}, harnesses: ['agents', 'claude'] });
    assert.ok(
      !existsSync(join(target, '.cursor/agents/local-role.md')),
      'dropped harness loses its wrapper',
    );
    assert.doesNotMatch(
      readFileSync(join(target, '.claude/agents/local-role.md'), 'utf8'),
      /model:/,
    );
  });

  it('dry run changes nothing', () => {
    const target = tempDir();
    install({ kitRoot: kit, target, dryRun: true });
    assert.ok(!existsSync(join(target, 'skills-lock.json')));
  });

  it('refuses a dropped framework with its reason, and leaves it out of a recorded install', () => {
    const manifest = loadManifest(kit);
    assert.throws(
      () => resolveSets(manifest, { frameworks: ['astro'] }),
      /no skill set for "astro": Astro is deferred \(D30\)/,
    );
    assert.equal(manifest.sets['framework-astro'], undefined);
    const recorded = recordedFrameworks([
      'core',
      'framework-angular',
      'framework-astro',
    ]);
    assert.deepEqual(recorded.frameworks, ['angular']);
    assert.match(recorded.dropped[0], /^astro: Astro is deferred/);
    assert.throws(
      () => resolveSets(manifest, { frameworks: ['constructor'] }),
      /unknown framework/,
    );
  });

  it('rejects unknown frameworks, sets and harnesses', () => {
    const manifest = loadManifest(kit);
    assert.throws(
      () => resolveSets(manifest, { frameworks: ['ember'] }),
      /unknown framework/,
    );
    assert.throws(
      () => resolveSets(manifest, { sets: ['nope'] }),
      /unknown skill set/,
    );
    assert.throws(
      () => install({ kitRoot: kit, target: tempDir(), harnesses: ['vim'] }),
      /unknown harness/,
    );
  });
});

describe('manifest validation', () => {
  it('rejects names that break the agentskills.io rule', () => {
    const kit = tempDir();
    mkdirSync(join(kit, 'skills'), { recursive: true });
    writeFileSync(
      join(kit, 'skills', 'manifest.json'),
      JSON.stringify({
        sets: { core: {} },
        skills: [{ name: 'Bad::Name', set: 'core', mode: 'local' }],
      }),
    );
    assert.throws(() => loadManifest(kit), /invalid skill name/);
  });
});

describe('the kit manifest', () => {
  it('is valid and every vendored copy matches its pin', () => {
    const kitRoot = join(import.meta.dirname, '..', '..');
    loadManifest(kitRoot);
    assert.deepEqual(vendorCheck(kitRoot), []);
  });

  it('has a folder for every local skill, named as the manifest names it, framework sets included', () => {
    const kitRoot = join(import.meta.dirname, '..', '..');
    const manifest = loadManifest(kitRoot);
    for (const skill of manifest.skills.filter((s) => s.mode === 'local'))
      assert.equal(
        readFrontmatterName(kitSkillDir(kitRoot, skill)),
        skill.name,
        skill.name,
      );
    const angular = manifest.skills
      .filter((s) => s.set === 'framework-angular' && s.mode === 'local')
      .map((s) => s.name)
      .sort();
    assert.deepEqual(angular, ['frontend-rules-angular', 'ngrx-signalstore']);
    for (const fw of ['react', 'next', 'vue'])
      assert.deepEqual(
        manifest.skills
          .filter((s) => s.set === `framework-${fw}` && s.mode === 'local')
          .map((s) => s.name),
        [`frontend-rules-${fw}`],
      );
  });
});
