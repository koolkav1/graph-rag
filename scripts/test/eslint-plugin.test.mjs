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
      lint(
        'src/app/x.spec.ts',
        "it('runs', () => expect(1).toBe(1));\n",
        rules,
      ),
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

describe('the kit rules after the review of the fourth pull request', () => {
  it('asks a spec to test something', () => {
    const rules = { 'graph-rag-kit/spec-file': 'error' };
    assert.deepEqual(lint('src/app/a/x.spec.ts', 'export {};\n', rules), [
      'graph-rag-kit/spec-file',
    ]);
    assert.deepEqual(
      lint('src/app/a/x.spec.ts', "it.todo('later');\n// expect(1)\n", rules),
      ['graph-rag-kit/spec-file'],
    );
    assert.deepEqual(
      lint(
        'src/app/a/x.spec.ts',
        "it('adds', () => expect(1).toBe(1));\n",
        rules,
      ),
      [],
    );
  });

  it('reads paths from the root it is given, wherever ESLint runs', () => {
    const app = join(root, 'apps', 'web');
    write('apps/web/src/app/ui/card.html', '<div>Fixed</div>');
    const linter = new Linter({ cwd: root });
    const ids = linter
      .verify(
        '<div>Fixed</div>',
        [
          {
            files: ['**/*.html'],
            plugins: { 'graph-rag-kit': plugin },
            languageOptions: { parser: textParser },
            rules: { 'graph-rag-kit/ui-projection': ['error', { root: app }] },
          },
        ],
        { filename: join(app, 'src/app/ui/card.html') },
      )
      .map((m) => m.ruleId);
    assert.deepEqual(ids, ['graph-rag-kit/ui-projection']);
  });

  it('follows one local re-export of RxJS, and counts toObservable', () => {
    const rules = { 'graph-rag-kit/marble-tests': 'error' };
    const spec = "import { it } from 'vitest';\nit('runs', () => {});\n";
    write('src/app/b/ops.ts', "export { debounceTime } from 'rxjs';\n");
    write(
      'src/app/b/search.ts',
      "import{debounceTime}from'./ops';\nexport const d = debounceTime;\n",
    );
    assert.deepEqual(lint('src/app/b/search.spec.ts', spec, rules), [
      'graph-rag-kit/marble-tests',
    ]);
    write(
      'src/app/b/bridge.ts',
      "import { toObservable } from '@angular/core/rxjs-interop';\nexport const b = toObservable;\n",
    );
    assert.deepEqual(lint('src/app/b/bridge.spec.ts', spec, rules), [
      'graph-rag-kit/marble-tests',
    ]);
    // A scheduler named only in a comment does not count.
    assert.deepEqual(
      lint(
        'src/app/b/bridge.spec.ts',
        "// from 'rxjs/testing' new TestScheduler(\nit('runs', () => {});\n",
        rules,
      ),
      ['graph-rag-kit/marble-tests'],
    );
  });

  it('counts no projection that sits in a comment', () => {
    const rules = { 'graph-rag-kit/ui-projection': 'error' };
    assert.deepEqual(
      lint(
        'src/app/ui/later.html',
        '<!-- <ng-content /> later -->\n<p>x</p>',
        rules,
      ),
      ['graph-rag-kit/ui-projection'],
    );
  });

  it('works in a checkout under a folder named like a file', () => {
    const rules = { 'graph-rag-kit/spec-file': 'error' };
    assert.deepEqual(
      lint('billing.ts/src/app/total.ts', 'export const t = () => 1;\n', rules),
      ['graph-rag-kit/spec-file'],
    );
  });
});

describe('graph-rag-kit/marble-tests through local modules', () => {
  it('asks nothing of a component whose store uses RxJS (review of the fourth pull request)', () => {
    const rules = { 'graph-rag-kit/marble-tests': 'error' };
    write(
      'src/app/c/list.store.ts',
      "import { rxMethod } from '@ngrx/signals/rxjs-interop';\nexport const s = rxMethod;\n",
    );
    write(
      'src/app/c/list.ts',
      "import { s } from './list.store';\nexport const c = () => s;\n",
    );
    assert.deepEqual(
      lint(
        'src/app/c/list.spec.ts',
        "it('runs', () => expect(1).toBe(1));\n",
        rules,
      ),
      [],
    );
  });
});

describe('graph-rag-kit/screen-api (5g)', () => {
  const rules = (style = 'camel') => ({
    'graph-rag-kit/screen-api': ['error', { root, style }],
  });
  const screen = 'src/app/close-the-month/close-the-month.ts';

  it('lets a screen import its own view and ApiError', () => {
    assert.deepEqual(
      lint(
        screen,
        "import { ApiError, closeTheMonthApi } from '../api';\nexport const c = [ApiError, closeTheMonthApi];\n",
        rules(),
      ),
      [],
    );
    assert.deepEqual(
      lint(
        'src/app/close-the-month/parts/row.ts',
        "import { closeTheMonthApi } from '../../api/index';\nexport const c = closeTheMonthApi;\n",
        rules(),
      ),
      [],
    );
    assert.deepEqual(
      lint(
        screen,
        "import { CLOSE_THE_MONTH_API } from '../api';\nexport const c = CLOSE_THE_MONTH_API;\n",
        rules('constant'),
      ),
      [],
    );
  });

  it("refuses the whole client, another screen's view, a namespace and import()", () => {
    for (const code of [
      "import { api } from '../api';\nexport const c = api;\n",
      "import { API_CLIENT } from '../api';\nexport const c = API_CLIENT;\n",
      "import { checkAnInvoiceApi } from '../api';\nexport const c = checkAnInvoiceApi;\n",
      "import { createMockApi } from '../api';\nexport const c = createMockApi;\n",
      "import * as client from '../api';\nexport const c = client;\n",
      "import client from '../api';\nexport const c = client;\n",
      "export const c = () => import('../api');\n",
      "export { api } from '../api';\n",
      "export * from '../api';\n",
    ])
      assert.deepEqual(
        lint(screen, code, rules()),
        ['graph-rag-kit/screen-api'],
        code,
      );
  });

  it('lets nothing outside a screen import a value but ApiError', () => {
    assert.deepEqual(
      lint(
        'src/app/ui/card.ts',
        "import { closeTheMonthApi } from '../api';\nexport const c = closeTheMonthApi;\n",
        rules(),
      ),
      ['graph-rag-kit/screen-api'],
    );
    assert.deepEqual(
      lint(
        'src/app/app.ts',
        "import { ApiError } from './api';\nexport const c = ApiError;\n",
        rules(),
      ),
      [],
    );
  });

  it('leaves the client itself, its specs and the mock-api route alone', () => {
    for (const file of [
      'src/app/api/create.ts',
      'src/app/close-the-month/close-the-month.spec.ts',
      'src/app/mock-api/route.ts',
    ])
      assert.deepEqual(
        lint(
          file,
          "import { api } from '../api';\nexport const c = api;\n",
          rules(),
        ),
        [],
        file,
      );
  });
});
