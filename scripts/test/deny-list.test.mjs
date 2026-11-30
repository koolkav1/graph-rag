import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { loadTerms, parseTerms, scan } from '../check-deny-list.mjs';

const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function repoWith(files) {
  const dir = mkdtempSync(join(tmpdir(), 'deny-test-'));
  dirs.push(dir);
  execFileSync('git', ['init', '-q'], { cwd: dir });
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(dir, name), content);
  }
  execFileSync('git', ['add', '.'], { cwd: dir });
  return dir;
}

describe('check-deny-list', () => {
  it('ignores blank lines and comments, and lowercases terms', () => {
    assert.deepEqual(parseTerms('# private\n\nAcme Corp\n  PROJ- \n'), [
      'acme corp',
      'proj-',
    ]);
  });

  it('prefers DENY_LIST over the private file', () => {
    const root = repoWith({});
    mkdirSync(join(root, '.private'));
    writeFileSync(join(root, '.private', 'deny-list.txt'), 'from-file\n');
    assert.deepEqual(loadTerms(root, { DENY_LIST: 'from-env' }).terms, [
      'from-env',
    ]);
    assert.deepEqual(loadTerms(root, {}).terms, ['from-file']);
  });

  it('finds terms in tracked files and file names, case-insensitively', () => {
    const root = repoWith({
      'notes.md': 'line one\nWe ship for ACME CORP.\n',
      'acme-corp.txt': 'clean\n',
      'clean.md': 'nothing here\n',
    });
    const findings = scan(root, ['acme corp', 'acme-corp']);
    assert.deepEqual(findings, [
      { file: 'acme-corp.txt', line: 0, term: 2 },
      { file: 'notes.md', line: 2, term: 1 },
    ]);
  });

  it('skips files that are not tracked', () => {
    const root = repoWith({ 'tracked.md': 'fine\n' });
    writeFileSync(join(root, 'untracked.md'), 'acme corp\n');
    assert.deepEqual(scan(root, ['acme corp']), []);
  });

  it('never prints the term itself', () => {
    const root = repoWith({ 'leak.md': 'secret-client-name\n' });
    const script = join(import.meta.dirname, '..', 'check-deny-list.mjs');
    let output = '';
    try {
      execFileSync('node', [script, '--root', root], {
        cwd: root,
        env: { ...process.env, DENY_LIST: 'secret-client-name' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      output = err.stdout.toString() + err.stderr.toString();
    }
    // The finding must name the file and term number, never the term.
    assert.match(output, /matches term #1/);
    assert.ok(!output.includes('secret-client-name'));
  });
});
