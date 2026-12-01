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
import { main } from './cli.js';
import { hashFiles } from './lib/graph-inputs.js';
import { toJson } from './lib/io.js';
import { kitRoot } from './lib/kit.js';
import { redesignWebDrift } from './lib/redesign-web.js';
import {
  jsonDifferences,
  mergeShapes,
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
            endpoints: [endpoint(), other],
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
  ENV_TARGET: { command: string; cache: boolean };
  ownedFiles(f: string): { path: string; content: string }[];
  styleEntry(f: string): string;
  withStyleHeader(t: string, f: string): string;
  withLintBlock(t: string, f: string): string;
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
      JSON.stringify({ targets: { 'redesign-env': w.ENV_TARGET } }),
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
    const lint = read(`${w.APP}/eslint.config.mjs`)
      .replaceAll("'", '"')
      .replace(/\n {2}/g, '\n    ');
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
        "'better-tailwindcss/no-unknown-classes': 'error',\n",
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
      "apps/redesign-web/eslint.config.mjs lacks the kit's token-only Tailwind block, or it was edited",
      'apps/redesign-web/project.json: the redesign-env target is missing or changed',
      'nx.json: namedInputs.sharedGlobals lacks { "env": "REDESIGN_SHOW_DISCLAIMER_BANNER" }',
      'nx.json: namedInputs.default does not include sharedGlobals',
      'package.json has tailwindcss ^4.0.0, the kit pins 4.3.5',
    ])
      expect(problems.join('\n')).toContain(p);
  });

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
  });
});
