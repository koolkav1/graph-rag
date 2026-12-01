import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { Linter } from 'eslint';
import plugin from '../lib/eslint-plugin.mjs';

const root = mkdtempSync(join(tmpdir(), 'kit-eslint-plugin-'));
after(() => rmSync(root, { recursive: true, force: true }));
const write = (rel, text) => {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
  return join(root, rel);
};

/** A parser that gives an empty program, for markup the rules read as text. */
const textParser = {
  parse: (code) => ({
    type: 'Program',
    body: [],
    sourceType: 'module',
    range: [0, code.length],
    loc: {
      start: { line: 1, column: 0 },
      end: { line: code.split('\n').length, column: 0 },
    },
    tokens: [],
    comments: [],
  }),
};

/** The rule ids a file fails with, linted as the app's block lints it. */
function lint(rel, text, rules) {
  const file = write(rel, text);
  const linter = new Linter({ cwd: root });
  return linter
    .verify(
      text,
      [
        {
          files: ['**/*.ts', '**/*.tsx', '**/*.html', '**/*.vue'],
          plugins: { 'graph-rag-kit': plugin },
          rules,
        },
        // Markup files as plain text: the rules read the text.
        {
          files: ['**/*.html', '**/*.vue'],
          languageOptions: { parser: textParser },
        },
      ],
      { filename: file },
    )
    .map((m) => m.ruleId ?? m.message);
}

describe('graph-rag-kit/spec-file', () => {
  const rules = {
    'graph-rag-kit/spec-file': ['error', { ignore: ['(^|/)src/main\\.ts$'] }],
  };

  it('asks for a spec beside a file with behaviour, and accepts one', () => {
    const code = 'export const total = (a, b) => a + b;\n';
    assert.deepEqual(lint('src/app/total.ts', code, rules), [
      'graph-rag-kit/spec-file',
    ]);
    write('src/app/total.spec.ts', 'export {};\n');
    assert.deepEqual(lint('src/app/total.ts', code, rules), []);
  });

  it('asks nothing of data, specs and the files it is told to leave', () => {
    assert.deepEqual(
      lint('src/app/screens.ts', 'export const screens = [{ a: 1 }];\n', rules),
      [],
    );
    assert.deepEqual(
      lint('src/app/x.spec.ts', 'export const f = () => 1;\n', rules),
      [],
    );
    assert.deepEqual(
      lint('src/main.ts', 'export const start = () => 1;\n', rules),
      [],
    );
  });

  it('counts a class as behaviour', () => {
    assert.deepEqual(
      lint('src/app/start.ts', 'export class Start {}\n', rules),
      ['graph-rag-kit/spec-file'],
    );
  });
});

describe('graph-rag-kit/marble-tests', () => {
  const rules = { 'graph-rag-kit/marble-tests': 'error' };
  const spec = "import { it } from 'vitest';\nit('runs', () => {});\n";

  it('asks a spec of code with RxJS streams for TestScheduler', () => {
    write(
      'src/app/stream.ts',
      "import { map } from 'rxjs';\nexport const f = (s) => s.pipe(map((n) => n));\n",
    );
    assert.deepEqual(lint('src/app/stream.spec.ts', spec, rules), [
      'graph-rag-kit/marble-tests',
    ]);
    assert.deepEqual(
      lint(
        'src/app/stream.spec.ts',
        "import { TestScheduler } from 'rxjs/testing';\nexport const s = new TestScheduler(() => true);\n",
        rules,
      ),
      [],
    );
  });

  it('leaves code that only turns an observable into a promise, and type imports', () => {
    write(
      'src/app/once.ts',
      "import { firstValueFrom, type Observable } from 'rxjs';\nimport type { Subject } from 'rxjs';\nexport const f = (s) => firstValueFrom(s);\n",
    );
    assert.deepEqual(lint('src/app/once.spec.ts', spec, rules), []);
  });

  it('counts rxMethod as streams', () => {
    write(
      'src/app/search.store.ts',
      "import { rxMethod } from '@ngrx/signals/rxjs-interop';\nexport const m = rxMethod;\n",
    );
    assert.deepEqual(lint('src/app/search.store.spec.ts', spec, rules), [
      'graph-rag-kit/marble-tests',
    ]);
  });
});

describe('graph-rag-kit/ui-projection', () => {
  const rules = {
    'graph-rag-kit/ui-projection': ['error', { folder: 'src/app/ui/' }],
  };

  it('asks a reusable component for projected content, per framework', () => {
    for (const [rel, without, withIt] of [
      ['src/app/ui/card.html', '<div>Fixed</div>', '<div><ng-content /></div>'],
      [
        'src/app/ui/Card.vue',
        '<template><div>Fixed</div></template>',
        '<template><div><slot /></div></template>',
      ],
    ]) {
      assert.deepEqual(lint(rel, without, rules), [
        'graph-rag-kit/ui-projection',
      ]);
      assert.deepEqual(lint(rel, withIt, rules), []);
    }
  });

  it('leaves components outside the folder', () => {
    assert.deepEqual(lint('src/app/invoices/list.html', '<p>x</p>', rules), []);
  });
});
