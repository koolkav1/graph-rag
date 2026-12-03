// Phase 7, the sample app: type shapes in the inventory (D14, D36), the
// redesign app's wiring check and its build-time settings.

import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { format } from 'prettier';
import { main } from './cli.js';
import { hashFiles } from './lib/graph-inputs.js';
import { toJson } from './lib/io.js';
import { kitRoot } from './lib/kit.js';
import { redesignWebDrift } from './lib/redesign-web.js';
import {
  jsonDifferences,
  linesHash,
  mergeShapes,
  typeSourceProblems,
  unresolvedReasons,
  shapeGaps,
  shapeProblems,
} from './lib/shapes.js';
import type { Endpoint, Inventory } from './lib/types.js';

const endpoint = (o: Partial<Endpoint> = {}): Endpoint => ({
  id: 'EP-0001',
  verb: 'GET',
  route: 'api/invoices/{id}',
  entry_class: 'ui',
  action_symbol: 'InvoicesController.getInvoice',
  file: 'src/invoices/invoices.controller.ts',
  lines: [9, 16],
  auth: [],
  request_type: null,
  response_type: 'Invoice',
  calls: [],
  db_objects: [],
  flags: [],
  unresolved_calls: [],
  ...o,
});

const inventory = (o: Partial<Inventory> = {}): Inventory => ({
  repo: 'invoicing-backend',
  snapshot: '1.1',
  commit: 'a'.repeat(40),
  extractor: { name: 'x', version: '1' },
  endpoints: [endpoint()],
  ...o,
});

const invoice = {
  name: 'Invoice',
  file: 'src/invoices/invoice.ts',
  lines: [8, 17] as [number, number],
  hash: 'sha256:1',
  schema: {
    type: 'object' as const,
    properties: {
      id: { type: 'string' as const },
      status: { $ref: '#/types/InvoiceStatus' },
    },
    required: ['id', 'status'],
  },
};
const status = {
  name: 'InvoiceStatus',
  file: 'src/invoices/invoice.ts',
  lines: [1, 1] as [number, number],
  hash: 'sha256:2',
  schema: { type: 'string' as const, enum: ['Open', 'Paid'] },
};
const idParam = {
  name: 'id',
  in: 'path' as const,
  required: true,
  schema: { type: 'string' as const },
};

describe('type shapes in the inventory', () => {
  it('accepts names, refs and path params that agree', () => {
    expect(
      shapeProblems(
        inventory({
          types: [invoice, status],
          endpoints: [endpoint({ params: [idParam] })],
        }),
      ),
    ).toEqual([]);
    // An inventory from an older extractor has no shapes, and that is valid.
    expect(shapeProblems(inventory())).toEqual([]);
  });

  it('finds a dangling ref, a missing type, a duplicate and path params that do not fit the route', () => {
    const problems = shapeProblems(
      inventory({
        types: [
          invoice,
          { ...status, name: 'Status' },
          { ...status, name: 'Status' },
        ],
        endpoints: [
          endpoint({
            request_type: 'CreditNoteRequest',
            params: [{ ...idParam, name: 'invoiceId' }],
          }),
        ],
      }),
    );
    expect(problems).toEqual([
      'types: Status appears twice',
      'types: Invoice refers to #/types/InvoiceStatus, which is not in types',
      'EP-0001: CreditNoteRequest has no entry in types',
      'EP-0001: route api/invoices/{id} has {id} but no path param id',
      'EP-0001: path param invoiceId is not in route api/invoices/{id}',
    ]);
  });

  it('adds types and params to a committed inventory, and refuses any other change', () => {
    const committed = inventory();
    const fresh = inventory({
      extractor: { name: 'x', version: '2' },
      types: [status, invoice],
      endpoints: [endpoint({ id: undefined, params: [idParam] })],
    });
    delete fresh.endpoints![0].id;
    const merged = mergeShapes(committed, fresh);
    expect('inventory' in merged && merged.inventory).toEqual({
      ...committed,
      types: [invoice, status],
      endpoints: [endpoint({ params: [idParam] })],
    });

    const changed = mergeShapes(committed, {
      ...fresh,
      endpoints: [endpoint({ id: undefined, auth: ['Finance.Read'] })],
    });
    expect('problems' in changed && changed.problems[0]).toContain(
      'endpoints[0].auth (0 items, now 1) differs from the committed inventory',
    );
    expect(mergeShapes(committed, inventory())).toEqual({
      problems: [
        'the extractor wrote no types section; extend it as the build-extractor skill\'s "Types and parameters" section says',
      ],
    });
  });

  it('names what the mock API cannot serve: no types section, a missing entry, an unresolved type', () => {
    const ids = ['EP-0001', 'EP-0002', 'EP-0009'];
    const other = endpoint({
      id: 'EP-0002',
      route: 'api/invoices/{id}/credit-notes',
      verb: 'POST',
      request_type: 'CreditNoteRequest',
      response_type: null,
    });
    expect(
      shapeGaps([inventory({ endpoints: [endpoint(), other] })], ids),
    ).toEqual([
      {
        endpoint: 'EP-0001',
        repo: 'invoicing-backend',
        reason: 'the invoicing-backend inventory has no types section',
        extractor: true,
      },
      {
        endpoint: 'EP-0002',
        repo: 'invoicing-backend',
        reason: 'the invoicing-backend inventory has no types section',
        extractor: true,
      },
      {
        endpoint: 'EP-0009',
        repo: '?',
        reason: 'not in the snapshot inventory',
        extractor: true,
      },
    ]);
    const unresolved = {
      ...status,
      schema: {
        unresolved: 'a type from a package the compiler could not load',
      },
    };
    expect(
      shapeGaps(
        [
          inventory({
            types: [invoice, unresolved],
            endpoints: [
              endpoint({ params: [idParam] }),
              { ...other, params: [idParam] },
            ],
          }),
        ],
        ['EP-0001', 'EP-0002'],
      ),
    ).toEqual([
      {
        endpoint: 'EP-0001',
        repo: 'invoicing-backend',
        reason:
          'Invoice is unresolved: a type from a package the compiler could not load',
        extractor: false,
      },
      {
        endpoint: 'EP-0002',
        repo: 'invoicing-backend',
        reason: 'CreditNoteRequest has no shape',
        extractor: true,
      },
    ]);
  });

  it('counts missing params, an unresolved param and an unresolved field as gaps (review of 5e)', () => {
    // Before: an inventory with types but no params passed every gate, and
    // an unresolved field inside a type passed extract-types' count.
    const withField = {
      ...invoice,
      schema: {
        ...invoice.schema,
        properties: {
          ...invoice.schema.properties,
          extra: { unresolved: 'any' },
        },
      },
    };
    expect(unresolvedReasons(withField.schema)).toEqual(['any']);
    expect(
      shapeGaps(
        [
          inventory({
            types: [invoice, status],
            endpoints: [
              endpoint(),
              endpoint({
                id: 'EP-0002',
                params: [{ ...idParam, schema: { unresolved: 'a map type' } }],
              }),
            ],
          }),
        ],
        ['EP-0001', 'EP-0002'],
      ),
    ).toEqual([
      {
        endpoint: 'EP-0001',
        repo: 'invoicing-backend',
        reason: 'it has no params',
        extractor: true,
      },
      {
        endpoint: 'EP-0002',
        repo: 'invoicing-backend',
        reason: 'param id is unresolved: a map type',
        extractor: false,
      },
    ]);
    expect(
      shapeProblems(
        inventory({
          types: [
            {
              ...invoice,
              schema: { ...invoice.schema, properties: { id: {} } },
            },
            status,
          ],
        }),
      ),
    ).toEqual([
      'EP-0001: no params, though the inventory has types (an endpoint without parameters has params: [])',
      'types: Invoice.id is an empty shape; write { "unresolved": "<reason>" } when the compiler cannot tell',
    ]);
  });

  it("re-reads each type's declaration from the source (review of 5e)", () => {
    // Before: once shapes were exempt from the freeze, a made-up file,
    // lines or hash passed ci.
    const source = [
      "export type InvoiceStatus = 'Open' | 'Paid';",
      '',
      'export interface Invoice {',
      '  id: string;',
      '  status: InvoiceStatus;',
      '}',
    ].join('\n');
    const good = {
      ...invoice,
      lines: [3, 6] as [number, number],
      hash: linesHash(source, [3, 6]),
    };
    const read = (path: string) =>
      path === 'src/invoices/invoice.ts' ? source : null;
    expect(typeSourceProblems(inventory({ types: [good] }), read)).toEqual([]);
    expect(
      typeSourceProblems(
        inventory({
          types: [
            { ...good, hash: 'sha256:feedface' },
            { ...good, name: 'Far', lines: [900, 901] },
            { ...good, name: 'Gone', file: 'src/nowhere.ts' },
            { ...good, name: 'Library', file: null, lines: null, hash: null },
            { ...good, name: 'Half', file: null },
          ],
        }),
        read,
      ),
    ).toEqual([
      'invoicing-backend type Invoice: src/invoices/invoice.ts:3-6 does not hash to sha256:feedface; the shape is not from this source',
      'invoicing-backend type Far: lines 900-901 are not in src/invoices/invoice.ts (6 lines)',
      'invoicing-backend type Gone: src/nowhere.ts is not in invoicing-backend at aaaaaaaaaaaa',
      'invoicing-backend type Half: file, lines and hash are all set or all null',
    ]);
  });

  it('hashes a malformed inventory as it is, without failing (review of 5e)', () => {
    // Before: status crashed on an inventory that parses but is not an object.
    const dir = mkdtempSync(join(tmpdir(), 'kit-hash-'));
    try {
      const rel = 'snapshots/1.1/inventory/invoicing-backend.json';
      mkdirSync(join(dir, 'snapshots', '1.1', 'inventory'), {
        recursive: true,
      });
      for (const text of ['null', '{"endpoints":{}}', '[1]']) {
        writeFileSync(join(dir, rel), text);
        expect(hashFiles(dir, [rel])).toMatch(/^sha256:/);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('leaves the graph current: its hash reads an inventory without the shapes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kit-hash-'));
    try {
      const rel = 'snapshots/1.1/inventory/invoicing-backend.json';
      mkdirSync(join(dir, 'snapshots', '1.1', 'inventory'), {
        recursive: true,
      });
      const committed = inventory();
      writeFileSync(join(dir, rel), toJson(committed));
      const before = hashFiles(dir, [rel]);
      const merged = mergeShapes(committed, {
        ...committed,
        types: [invoice, status],
        endpoints: [endpoint({ params: [idParam] })],
      });
      if (!('inventory' in merged)) throw new Error('not merged');
      writeFileSync(join(dir, rel), toJson(merged.inventory));
      expect(hashFiles(dir, [rel])).toBe(before);
      // Anything else that changes still moves it.
      writeFileSync(
        join(dir, rel),
        toJson({ ...merged.inventory, commit: 'b'.repeat(40) }),
      );
      expect(hashFiles(dir, [rel])).not.toBe(before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('lists differences by path', () => {
    expect(
      jsonDifferences(
        { a: [1, { b: 2 }], c: 'x' },
        { a: [1, { b: 3 }], c: 'x', d: 1 },
      ),
    ).toEqual(['a[1].b', 'd']);
  });
});

interface Wiring {
  APP: string;
  withPrettierIgnore(text: string): string;
  ENV_TARGET: { command: string; cache: boolean };
  ENV_TARGETS: Record<string, string[]>;
  wiringProblems(o: {
    framework: string;
    state: string;
    read(rel: string): string | null;
  }): string[];
  ownedFiles(f: string): { path: string; content: string }[];
  styleEntry(f: string): string;
  withStyleHeader(t: string, f: string): string;
  withLintBlock(t: string, f: string, s?: string): string;
  styleHeader(f: string): string;
  lintBlock(f: string, s?: string): string;
  withVitePlugin(t: string): string;
  withEnvInputs<T>(nx: T): T;
  packages(
    f: string,
    s: string,
  ): {
    devDependencies: Record<string, string>;
    dependencies: Record<string, string>;
  };
}

const ESLINT = `import nx from "@nx/eslint-plugin";
import baseConfig from "../../eslint.config.mjs";

const eslintConfig = [
    ...nx.configs["flat/react"],
    ...baseConfig,
];

export default eslintConfig;
`;
const VITE = `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(() => ({
  plugins: [react()],
}));
`;

describe('the redesign app', () => {
  let root: string;
  let w: Wiring;
  const write = (rel: string, text: string) => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  };
  const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

  beforeAll(async () => {
    w = (await import(
      pathToFileURL(join(kitRoot()!, 'scripts', 'lib', 'redesign-web.mjs')).href
    )) as Wiring;
  });
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'kit-app-'));
    // What the redesign-web generator leaves for a React app.
    const app = (rel: string) => `${w.APP}/${rel}`;
    for (const f of w.ownedFiles('react')) write(app(f.path), f.content);
    write(app('src/styles.css'), w.withStyleHeader('', 'react'));
    write(app('eslint.config.mjs'), w.withLintBlock(ESLINT, 'react'));
    write(app('vite.config.mts'), w.withVitePlugin(VITE));
    write(
      app('project.json'),
      JSON.stringify({
        targets: {
          'redesign-env': w.ENV_TARGET,
          ...Object.fromEntries(
            w.ENV_TARGETS.react.map((t) => [
              t,
              { dependsOn: ['redesign-env'] },
            ]),
          ),
        },
      }),
    );
    const pins = w.packages('react', 'tanstack-query');
    write('package.json', JSON.stringify(pins));
    write(
      'nx.json',
      JSON.stringify(
        w.withEnvInputs({
          namedInputs: { default: ['{projectRoot}/**/*', 'sharedGlobals'] },
        }),
      ),
    );
    write('.gitignore', `node_modules\n${w.APP}/src/redesign-env.ts\n`);
    write('.prettierignore', w.withPrettierIgnore(''));
    write(
      'kit-install.json',
      JSON.stringify({
        redesignWeb: { framework: 'react', state: 'tanstack-query' },
      }),
    );
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('passes as the generator wrote it, and after a formatter rewrote it', async () => {
    expect(await redesignWebDrift(root)).toEqual([]);
    const lint = await format(read(`${w.APP}/eslint.config.mjs`), {
      parser: 'babel',
      singleQuote: false,
      printWidth: 60,
    });
    write(`${w.APP}/eslint.config.mjs`, lint);
    write(
      `${w.APP}/src/redesign-base.css`,
      read(`${w.APP}/src/redesign-base.css`).replaceAll("'", '"'),
    );
    write(
      `${w.APP}/src/styles.css`,
      `${read(`${w.APP}/src/styles.css`).replaceAll("'", '"')}\n.extra { color: red; }\n`,
    );
    expect(await redesignWebDrift(root)).toEqual([]);
  });

  it('fails when the lint block, the theme import, a pin, the cache inputs or the settings target drift', async () => {
    write(
      `${w.APP}/eslint.config.mjs`,
      read(`${w.APP}/eslint.config.mjs`).replace(
        "'better-tailwindcss/no-unknown-classes': ['error', {}],\n",
        '',
      ),
    );
    write(`${w.APP}/src/styles.css`, "@import 'tailwindcss';\n");
    const pkg = JSON.parse(read('package.json'));
    pkg.devDependencies.tailwindcss = '^4.0.0';
    write('package.json', JSON.stringify(pkg));
    write(
      'nx.json',
      JSON.stringify({ namedInputs: { default: ['{projectRoot}/**/*'] } }),
    );
    write(`${w.APP}/project.json`, JSON.stringify({ targets: {} }));
    write(`${w.APP}/src/redesign-base.css`, '@theme {}\n');
    const problems = await redesignWebDrift(root);
    for (const p of [
      "apps/redesign-web/src/redesign-base.css differs from the kit's",
      "apps/redesign-web/src/styles.css does not start with the kit's Tailwind and theme imports",
      "apps/redesign-web/eslint.config.mjs lacks the kit's lint block (token-only Tailwind, the code rules and the API client seam) as the last entry of its config, or it was edited",
      'apps/redesign-web/project.json: the redesign-env target is missing or changed',
      'apps/redesign-web/project.json: target build does not depend on redesign-env',
      'nx.json: namedInputs.sharedGlobals lacks { "env": "REDESIGN_SHOW_DISCLAIMER_BANNER" }',
      'nx.json: namedInputs.default does not include sharedGlobals',
      'package.json has tailwindcss ^4.0.0, the kit pins 4.3.5',
    ])
      expect(problems.join('\n')).toContain(p);
  });

  it('fails when the settings target fixes a setting in the repo (review of 5g)', async () => {
    const project = JSON.parse(read(`${w.APP}/project.json`));
    project.targets['redesign-env'].options = {
      env: { REDESIGN_PREVIEW_CHAT: 'true' },
    };
    write(`${w.APP}/project.json`, JSON.stringify(project));
    expect((await redesignWebDrift(root)).join('\n')).toContain(
      'the redesign-env target is missing or changed (it has options; the settings come from the environment, never the repo)',
    );
  });

  it('fails when the wiring is there but not in effect (review of 5e)', async () => {
    // Before: each of these passed check-redesign-web while lint no longer
    // held the app to the theme's tokens.
    const lintPath = `${w.APP}/eslint.config.mjs`;
    const lint = read(lintPath);
    const cases: [string, string, string][] = [
      [
        lintPath,
        lint.replace(
          /(\/\/ graph-rag kit: token-only[\s\S]*?\/\/ end of the graph-rag kit block)/,
          '/*\n$1\n*/',
        ),
        "lacks the kit's lint block (token-only Tailwind, the code rules and the API client seam)",
      ],
      [
        lintPath,
        lint.replace(
          /\n\];\s*\n\s*export default/,
          "\n  { rules: { 'better-tailwindcss/no-unknown-classes': 'off' } },\n];\n\nexport default",
        ),
        "lacks the kit's lint block (token-only Tailwind, the code rules and the API client seam) as the last entry",
      ],
      [
        `${w.APP}/src/styles.css`,
        `${read(`${w.APP}/src/styles.css`)}@import 'tailwindcss/theme.css';\n`,
        'imports Tailwind again',
      ],
      [
        `${w.APP}/src/styles.css`,
        `${read(`${w.APP}/src/styles.css`)}@theme { --color-blue-500: #3b82f6; }\n`,
        'adds theme values',
      ],
      [
        `${w.APP}/vite.config.mts`,
        read(`${w.APP}/vite.config.mts`).replace(
          'plugins: [tailwindcss(), react()],',
          'plugins: [react()], // plugins: [tailwindcss()]',
        ),
        'does not load @tailwindcss/vite first',
      ],
    ];
    for (const [path, text, problem] of cases) {
      const before = read(path);
      write(path, text);
      expect((await redesignWebDrift(root)).join('\n'), problem).toContain(
        problem,
      );
      write(path, before);
    }
    expect(await redesignWebDrift(root)).toEqual([]);
  });

  it('reports a recorded state it does not know instead of failing, and leaves the state library to the framework (review of 5e)', async () => {
    // Before: an unknown state threw a TypeError out of ci.
    write(
      'kit-install.json',
      JSON.stringify({ redesignWeb: { framework: 'react', state: 'redux' } }),
    );
    expect(await redesignWebDrift(root)).toEqual([
      'kit-install.json records redesign-web state redux, not one of tanstack-query, none for react',
    ]);
    // A framework upgrade may move @tanstack/react-query; ci does not hold it.
    write(
      'kit-install.json',
      JSON.stringify({
        redesignWeb: { framework: 'react', state: 'tanstack-query' },
      }),
    );
    const pkg = JSON.parse(read('package.json'));
    pkg.dependencies = { '@tanstack/react-query': '^6.0.0' };
    write('package.json', JSON.stringify(pkg));
    expect(await redesignWebDrift(root)).toEqual([]);
  });

  it('puts the wiring back once, whatever the formatter did, and accepts the usual config shapes (review of 5e)', () => {
    // Before: a repair after Prettier imported Tailwind twice, a second
    // tailwindcss() was added, and export default [...] threw.
    const style = w
      .withStyleHeader('', 'react')
      .replaceAll("'", '"')
      .concat('.ours {}\n');
    const repaired = w.withStyleHeader(style, 'react');
    expect(repaired.match(/tailwindcss/g)).toHaveLength(1);
    expect(repaired).toContain('.ours {}');
    const vite = w.withVitePlugin(
      VITE.replace('plugins: [react()]', 'plugins: [react(), tailwindcss()]'),
    );
    expect(vite.match(/tailwindcss\(\)/g)).toHaveLength(1);
    expect(vite).toContain('plugins: [tailwindcss(), react()');
    for (const config of [
      'import nx from "@nx/eslint-plugin";\n\nexport default [\n  ...nx.configs["flat/react"],\n];\n',
      'import { defineConfig } from "eslint/config";\n\nexport default defineConfig([\n  { rules: {} },\n]);\n',
    ]) {
      const once = w.withLintBlock(config, 'react');
      expect(w.withLintBlock(once, 'react')).toBe(once);
      expect(
        w.wiringProblems({
          framework: 'react',
          state: 'tanstack-query',
          read: (rel) => (rel.endsWith('eslint.config.mjs') ? once : null),
        }),
      ).not.toContainEqual(expect.stringContaining('eslint.config.mjs'));
    }
  });

  it("holds D31's Angular rules and the API client seam, and fails an edited block (5f)", async () => {
    const appConfig = (
      JSON.parse(
        readFileSync(
          join(
            kitRoot()!,
            'packages/nx/src/generators/redesign-web/fixtures/angular.json',
          ),
          'utf8',
        ),
      ) as { files: Record<string, string> }
    ).files['apps/redesign-web/eslint.config.mjs']!;
    const lintProblems = (config: string, state = 'ngrx-signalstore') =>
      w
        .wiringProblems({
          framework: 'angular',
          state,
          read: (rel) => (rel.endsWith('eslint.config.mjs') ? config : null),
        })
        .filter((p) => p.includes('eslint.config.mjs'));
    const config = w.withLintBlock(appConfig, 'angular', 'ngrx-signalstore');
    expect(lintProblems(config)).toEqual([]);
    expect(w.withLintBlock(config, 'angular', 'ngrx-signalstore')).toBe(config);
    // A formatter changes quotes and layout, not what the strings hold.
    for (const singleQuote of [true, false])
      expect(
        lintProblems(
          await format(config, {
            parser: 'babel',
            singleQuote,
            printWidth: 60,
          }),
        ),
      ).toEqual([]);

    // Only the API client, the app config and the DevTools switch may
    // reach a transport.
    const angularBlock = w
      .lintBlock('angular', 'ngrx-signalstore')
      .replace(/\s/g, '');
    expect(angularBlock).toContain("files:['src/app/api/**/*.{ts,tsx,vue}']");
    expect(angularBlock).toContain("files:['src/app/app.config.ts']");
    expect(angularBlock).toContain(
      "files:['src/app/devtools.ts','src/app/devtools.prod.ts']",
    );

    const edits: [string, string][] = [
      [
        "'@angular-eslint/prefer-standalone': 'error',",
        "'@angular-eslint/prefer-standalone': 'off',",
      ],
      ['allowExplicitOnPush: true', 'allowExplicitOnPush: false'],
      // A space inside a string: the glob then matches nothing (review of 5f).
      [
        "files: ['src/**/*.ts'],\n    rules",
        "files: ['src/**/*.ts '],\n    rules",
      ],
      ["'@angular-eslint/no-queries-metadata-property': 'error',", ''],
      ['max: 200', 'max: 400'],
      [
        "files: ['src/app/api/**/*.{ts,tsx,vue}']",
        "files: ['src/app/**/*.{ts,tsx,vue}']",
      ],
      // Anchored to the app's folder wherever ESLint runs (review of 5f).
      ['basePath: import.meta.dirname,\n    files', 'files'],
      ['|axios|ky|ofetch', ''],
      ["'no-restricted-globals': [", "'no-restricted-globals': ['off',"],
      ["'@angular-eslint/template/prefer-control-flow': 'error',", ''],
    ];
    for (const [from, to] of edits) {
      expect(config, from).toContain(from);
      expect(lintProblems(config.replace(from, to)), from).toEqual([
        expect.stringContaining(
          "lacks the kit's lint block (token-only Tailwind, the code rules and the API client seam)",
        ),
      ]);
    }
    // A later entry that turns the import rule off.
    expect(
      lintProblems(
        config.replace(
          /\n\];\s*\n\s*export default/,
          "\n  { rules: { 'no-restricted-imports': 'off' } },\n];\n\nexport default",
        ),
      ),
    ).toHaveLength(1);
    // The block follows the recorded state: SignalStore's block fails an
    // app made with none, which bans @ngrx/signals too.
    expect(lintProblems(config, 'none')).toHaveLength(1);
    const none = w.withLintBlock(appConfig, 'angular', 'none');
    expect(lintProblems(none, 'none')).toEqual([]);
    expect(none).toContain('REDESIGN_STATE is none (D32)');
    // A lint target written by hand could lint less than the app.
    expect(
      w
        .wiringProblems({
          framework: 'angular',
          state: 'ngrx-signalstore',
          read: (rel) =>
            rel.endsWith('project.json')
              ? JSON.stringify({
                  targets: {
                    lint: { command: 'eslint src/main.ts' },
                  },
                })
              : null,
        })
        .join('\n'),
    ).toContain('the lint target is set by hand');
    // The production build must take the DevTools out (D32).
    expect(
      w
        .wiringProblems({
          framework: 'angular',
          state: 'ngrx-signalstore',
          read: (rel) =>
            rel.endsWith('project.json')
              ? JSON.stringify({ targets: { build: {} } })
              : null,
        })
        .join('\n'),
    ).toContain('so the DevTools would ship');
    // Found by the review of the fourth pull request.
    const projectWith = (targets: unknown) => (rel: string) =>
      rel.endsWith('project.json') ? JSON.stringify({ targets }) : null;
    const angularProblems = (read: (rel: string) => string | null) =>
      w
        .wiringProblems({
          framework: 'angular',
          state: 'ngrx-signalstore',
          read,
        })
        .join('\n');
    const replace = {
      replace: 'apps/redesign-web/src/app/devtools.ts',
      with: 'apps/redesign-web/src/app/devtools.prod.ts',
    };
    expect(
      angularProblems(
        projectWith({
          build: {
            configurations: {
              production: {
                fileReplacements: [
                  replace,
                  { ...replace, with: replace.replace },
                ],
              },
            },
          },
        }),
      ),
    ).toContain('so the DevTools would ship');
    expect(
      angularProblems(
        projectWith({
          lint: { configurations: { ci: { args: ['--quiet'] } } },
        }),
      ),
    ).toContain('the lint target is set by hand');
    expect(
      angularProblems((rel) =>
        rel === 'nx.json'
          ? JSON.stringify({
              targetDefaults: { lint: { options: { args: ['--quiet'] } } },
            })
          : null,
      ),
    ).toContain('targetDefaults.lint changes how lint runs');
    expect(
      angularProblems((rel) =>
        rel === 'nx.json' ? JSON.stringify({ namedInputs: {} }) : null,
      ),
    ).toContain('so lint would replay results from before a kit upgrade');
    for (const css of [
      '@utility brand-card { padding: 1rem; }',
      '.brand { background-color: #ff0000; }',
      '.brand { color: oklch(0.6 0.2 30); }',
    ])
      expect(
        angularProblems((rel) =>
          rel.endsWith('src/styles.css')
            ? `${w.styleHeader('angular')}\n${css}\n`
            : null,
        ),
        css,
      ).toContain('adds theme values, utilities, plugins or colours');
  });

  it.each(['angular', 'react', 'next', 'vue'])(
    'holds every rule frontend-rules-%s marks "lint:" as an error in that framework\'s block (5f)',
    (framework) => {
      const skill = readFileSync(
        join(kitRoot()!, 'skills', `frontend-rules-${framework}`, 'SKILL.md'),
        'utf8',
      );
      const claimed = [...skill.matchAll(/lint:\s+`([^`]+)`/g)].map(
        (m) => m[1]!,
      );
      expect(claimed.length).toBeGreaterThanOrEqual(10);
      const block = w.lintBlock(framework).replace(/\s/g, '');
      for (const id of new Set(claimed))
        expect(
          block.includes(`'${id}':'error'`) ||
            block.includes(`'${id}':['error'`),
          id,
        ).toBe(true);
    },
  );

  it('runs in ci next to the kit-owned files, and not without them', async () => {
    write(`${w.APP}/src/styles.css`, '');
    const ci = async () => {
      const out: string[] = [];
      await main(['ci', '--root', root], process.env, {
        out: (l) => out.push(l),
        err: (l) => out.push(l),
      });
      return out.join('\n');
    };
    const out = await ci();
    expect(out).toContain('FAIL  check-redesign-web');
    expect(out).toContain(
      "check-redesign-web: apps/redesign-web/src/styles.css does not start with the kit's Tailwind and theme imports",
    );
    // The kit repository's own tests (no kit-install.json) skip it, as they
    // skip the kit-owned files.
    rmSync(join(root, 'kit-install.json'));
    expect(await ci()).not.toContain('check-redesign-web');
  });

  it('writes the build-time settings from the environment, then .env, and refuses a value it cannot read', async () => {
    const run = async (env: NodeJS.ProcessEnv) => {
      const out: string[] = [];
      const code = await main(
        ['redesign-env', '--root', root],
        { ...process.env, ...env },
        { out: (l) => out.push(l), err: (l) => out.push(l) },
      );
      return { code, out: out.join('\n') };
    };
    const module = `${w.APP}/src/redesign-env.ts`;
    expect(
      (await run({ REDESIGN_SHOW_DISCLAIMER_BANNER: undefined })).code,
    ).toBe(0);
    expect(read(module)).toContain('showDisclaimerBanner: true,');
    write('.env', 'REDESIGN_SHOW_DISCLAIMER_BANNER=false\n');
    await run({ REDESIGN_SHOW_DISCLAIMER_BANNER: undefined });
    expect(read(module)).toContain('showDisclaimerBanner: false,');
    await run({ REDESIGN_SHOW_DISCLAIMER_BANNER: 'true' });
    expect(read(module)).toContain('showDisclaimerBanner: true,');
    const bad = await run({ REDESIGN_SHOW_DISCLAIMER_BANNER: 'no' });
    expect(bad.code).not.toBe(0);
    expect(bad.out).toContain(
      'REDESIGN_SHOW_DISCLAIMER_BANNER must be true or false',
    );
    // D36: the API client's backend; empty means the mock.
    expect(read(module)).toContain('apiUrl: "",');
    await run({ REDESIGN_API_URL: 'https://invoices.example.test/api' });
    expect(read(module)).toContain(
      'apiUrl: "https://invoices.example.test/api",',
    );
    await run({ REDESIGN_API_URL: '/api' });
    expect(read(module)).toContain('apiUrl: "/api",');
    const notUrl = await run({ REDESIGN_API_URL: 'invoices.example.test' });
    expect(notUrl.code).not.toBe(0);
    expect(notUrl.out).toContain(
      'REDESIGN_API_URL must be an http or https URL, or a path starting with /',
    );
    const quoted = await run({
      REDESIGN_API_URL: "https://x.test/'+alert(1)+'",
    });
    expect(quoted.code).not.toBe(0);
    expect(quoted.out).toContain(
      'REDESIGN_API_URL must be an http or https URL',
    );
    // A protocol-relative URL is another origin, not a path on the app's.
    for (const other of ['//collector.example.test/api', '/\\x.test/api'])
      expect((await run({ REDESIGN_API_URL: other })).code, other).not.toBe(0);
  });

  it('keeps formatters off the generated API client (D36)', async () => {
    write('.prettierignore', 'dist\n');
    expect((await redesignWebDrift(root)).join('\n')).toContain(
      '.prettierignore does not list apps/redesign-web/src/app/api/, apps/redesign-web/src/app/mock-api/, apps/redesign-web-e2e/src/support/mock-api.ts, apps/redesign-web/src/app/preview/, so a formatter would rewrite what api-client and chat-preview write; a person puts it back with npx nx g @graph-rag-kit/nx:redesign-web',
    );
    // An older install that lists only the client gets the other lines.
    const older =
      'dist\n\n# graph-rag kit: the generated API client is compared byte for byte (D36)\napps/redesign-web/src/app/api/\n';
    expect(w.withPrettierIgnore(older)).toBe(
      `${older}apps/redesign-web/src/app/mock-api/\napps/redesign-web-e2e/src/support/mock-api.ts\napps/redesign-web/src/app/preview/\n`,
    );
    // Nx Cloud, and a command in place of a framework target, fail.
    write(
      'nx.json',
      JSON.stringify({
        ...JSON.parse(read('nx.json')),
        nxCloudAccessToken: 'x',
        targetDefaults: { e2e: { command: 'true' } },
      }),
    );
    const project = JSON.parse(read(`${w.APP}/project.json`));
    project.targets.test = { ...project.targets.test, command: 'true' };
    write(`${w.APP}/project.json`, JSON.stringify(project));
    write(
      'apps/redesign-web-e2e/project.json',
      JSON.stringify({ targets: { e2e: { executor: 'nx:run-commands' } } }),
    );
    const drift = (await redesignWebDrift(root)).join('\n');
    for (const problem of [
      'nx.json: nxCloudAccessToken is set',
      'nx.json: targetDefaults.e2e runs a command of its own',
      'apps/redesign-web/project.json: target test runs a command of its own',
      "apps/redesign-web-e2e/project.json: target e2e is not the Playwright plugin's",
    ])
      expect(drift).toContain(problem);
    write(
      '.prettierignore',
      `${w.withPrettierIgnore('dist\n')}!apps/redesign-web/src/app/api/client.ts\n`,
    );
    expect((await redesignWebDrift(root)).join('\n')).toContain(
      '.prettierignore takes part of apps/redesign-web back with a ! line',
    );
  });
});
