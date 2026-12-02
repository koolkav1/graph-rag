// The redesign app's API client (D36, build step 5g): generated from the
// screens brief's endpoints and the inventory's type shapes, checked by ci,
// and as the generated code behaves (the nx-e2e runs its specs in each
// framework's real app).

import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { format } from 'prettier';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { main } from './cli.js';
import { API_DIR, apiClientDrift } from './lib/api-client.js';
import { camel, literal, sample, shapeType, typeName } from './lib/api-code.js';
import { Paths } from './lib/paths.js';
import { EXAMPLE } from './testing.js';
import type { Inventory, Shape } from './lib/types.js';

const REPO_ROOT = join(import.meta.dirname, '..', '..', '..');
const INVENTORY = 'snapshots/1.1/inventory/invoicing-backend.json';

/** The example's 1.1 backend inventory as it stands once extract-types has run. */
export function exampleShapedInventory(): Inventory {
  const inv = JSON.parse(
    readFileSync(
      join(EXAMPLE, 'recorded', '1.1', 'inventory', 'invoicing-backend.json'),
      'utf8',
    ),
  ) as Inventory;
  const shapes = JSON.parse(
    readFileSync(
      join(EXAMPLE, 'recorded', '1.1', 'types', 'invoicing-backend.json'),
      'utf8',
    ),
  ) as { types: Inventory['types']; params: Record<string, unknown> };
  const ids: Record<string, string> = {
    'InvoicesController.getInvoice': 'EP-0001',
    'InvoicesController.issueCreditNote': 'EP-0002',
    'HealthController.check': 'EP-0003',
    'InvoicesController.lockInvoice': 'EP-0004',
  };
  // The stand-in extractor writes the commit it ran at.
  inv.commit = 'c0ffee'.padEnd(40, '0');
  inv.types = shapes.types;
  inv.endpoints = inv.endpoints!.map((e) => ({
    id: ids[e.action_symbol]!,
    ...e,
    params: shapes.params[e.action_symbol] as NonNullable<typeof e.params>,
  }));
  return inv;
}

let root: string;
const write = (rel: string, text: string) => {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
};
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');
const readJsonAt = <T>(rel: string) => JSON.parse(read(rel)) as T;

async function run(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main([...args, '--root', root], process.env, {
    out: (l) => out.push(l),
    err: (l) => err.push(l),
  });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

/** A capabilities repo with the example's shaped 1.1 inventory, its screens brief and an installed app. */
async function workspace(framework = 'react') {
  // Inside the kit repository (tmp/ is ignored), so the generated code's
  // imports of vitest resolve when it is type-checked.
  mkdirSync(join(REPO_ROOT, 'tmp'), { recursive: true });
  root = mkdtempSync(join(REPO_ROOT, 'tmp', 'api-client-'));
  const config = await run(
    'config-from-env',
    '--env-file',
    join(EXAMPLE, 'example.env'),
  );
  expect(config.code, config.err).toBe(0);
  write(INVENTORY, `${JSON.stringify(exampleShapedInventory(), null, 2)}\n`);
  mkdirSync(join(root, 'redesign', 'screens'), { recursive: true });
  cpSync(
    join(EXAMPLE, 'recorded', 'redesign', 'screens', 'brief.json'),
    join(root, 'redesign', 'screens', 'brief.json'),
  );
  write('apps/redesign-web/project.json', '{ "name": "redesign-web" }\n');
  write(
    'kit-install.json',
    JSON.stringify({ redesignWeb: { framework, state: 'none' } }),
  );
}

afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  vi.unstubAllGlobals();
});

describe('api-client on the example', () => {
  beforeEach(() => workspace());

  it('writes one method per endpoint the brief names, with the inventory types', async () => {
    const result = await run('api-client');
    expect(result.code, result.err).toBe(0);
    expect(result.out).toContain(
      'api-client: apps/redesign-web/src/app/api (react): 3 methods, 4 types from snapshot 1.1; 10 files written',
    );
    const client = read(`${API_DIR}/client.ts`);
    expect(client).toContain(
      '  /** GET api/invoices/{id} (EP-0001: InvoicesController.getInvoice in invoicing-backend) */\n  getInvoice(args: {\n    id: string;\n  }): Promise<Invoice>;',
    );
    expect(client).toContain(
      '  issueCreditNote(args: {\n    id: string;\n    body: CreditNoteRequest;\n  }): Promise<void>;',
    );
    expect(client).toContain('lockInvoice(args: {');
    expect(client).not.toContain('check(');
    const types = read(`${API_DIR}/types.ts`);
    expect(types).toContain(
      'export type InvoiceStatus = "Open" | "Paid" | "Locked";',
    );
    expect(types).toContain(
      '  lines: InvoiceLine[];\n  creditedAmount?: number;',
    );
    expect(types).toContain(
      '/** From Invoice in invoicing-backend, src/invoices/invoice.ts:8-17. */',
    );
    const index = read(`${API_DIR}/index.ts`);
    expect(index).toContain(
      'export const api: ApiClient = createApiClient(redesignEnv.apiUrl);',
    );
    expect(index).toContain(
      "export type { CreditNoteRequest, Invoice, InvoiceLine, InvoiceStatus } from './types';",
    );
    // Every file with code has a spec (D31).
    for (const f of ['errors', 'index', 'mock', 'rest'])
      expect(existsSync(join(root, API_DIR, `${f}.spec.ts`)), f).toBe(true);

    // A second run changes nothing, and ci agrees.
    expect((await run('api-client')).out).toContain('; unchanged');
    expect(apiClientDrift(new Paths(root))).toEqual([]);
  });

  it('injects the client in Angular', async () => {
    write(
      'kit-install.json',
      JSON.stringify({
        redesignWeb: { framework: 'angular', state: 'ngrx-signalstore' },
      }),
    );
    expect((await run('api-client')).code).toBe(0);
    const index = read(`${API_DIR}/index.ts`);
    expect(index).toContain(
      "export const API_CLIENT = new InjectionToken<ApiClient>('API_CLIENT', {",
    );
    expect(index).not.toContain('export const api');
    expect(read(`${API_DIR}/index.spec.ts`)).toContain(
      'TestBed.inject(API_CLIENT)',
    );
  });

  it('type-checks in strict mode, and answers from the mock or over REST', async () => {
    expect((await run('api-client')).code).toBe(0);
    write(
      'apps/redesign-web/src/redesign-env.ts',
      "export const redesignEnv = { showDisclaimerBanner: true, apiUrl: '' } as const;\n",
    );
    const dir = join(root, API_DIR);
    const files = [
      'client.ts',
      'errors.ts',
      'errors.spec.ts',
      'index.ts',
      'index.spec.ts',
      'mock.ts',
      'mock.spec.ts',
      'rest.ts',
      'rest.spec.ts',
      'types.ts',
    ].map((f) => join(dir, f));
    // The compiler options an Angular app is generated with, which are the
    // strictest of the four.
    const program = ts.createProgram(files, {
      strict: true,
      noImplicitOverride: true,
      noPropertyAccessFromIndexSignature: true,
      noImplicitReturns: true,
      noFallthroughCasesInSwitch: true,
      noUncheckedIndexedAccess: true,
      noUnusedLocals: true,
      noUnusedParameters: true,
      isolatedModules: true,
      verbatimModuleSyntax: false,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
      types: [],
      skipLibCheck: true,
      noEmit: true,
    });
    const diagnostics = ts
      .getPreEmitDiagnostics(program)
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
    expect(diagnostics).toEqual([]);

    const api = (await import(join(dir, 'index.ts'))) as {
      api: Record<string, (args?: unknown) => Promise<unknown>>;
      createApiClient(
        url: string,
      ): Record<string, (args?: unknown) => Promise<unknown>>;
      ApiError: new (...a: unknown[]) => Error;
    };
    expect(await api.api['getInvoice']!({ id: 'x' })).toEqual({
      id: 'id-1',
      number: 'number-1',
      customer: 'customer-1',
      issuedOn: 'issued-on-1',
      status: 'Open',
      total: 100,
      lines: [
        { description: 'description-1', amount: 100 },
        { description: 'description-2', amount: 200 },
      ],
      creditedAmount: 100,
    });
    const sent: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      sent.push({ url, init });
      return Promise.resolve({
        ok: !url.endsWith('/lock'),
        status: url.endsWith('/lock') ? 409 : 204,
        headers: { get: () => 'application/problem+json' },
        text: () =>
          Promise.resolve(url.endsWith('/lock') ? '{"title":"Locked"}' : ''),
      });
    });
    const backend = api.createApiClient('https://invoices.example.test/');
    await backend['issueCreditNote']!({ id: 'INV 1', body: { amount: 5 } });
    expect(sent[0]!.url).toBe(
      'https://invoices.example.test/api/invoices/INV%201/credit-notes',
    );
    expect(sent[0]!.init.method).toBe('POST');
    expect(sent[0]!.init.body).toBe('{"amount":5}');
    await expect(backend['lockInvoice']!({ id: 'a' })).rejects.toMatchObject({
      name: 'ApiError',
      status: 409,
      endpoint: 'EP-0004',
      body: { title: 'Locked' },
    });
  });
});

describe('api-client refusals and ci', () => {
  beforeEach(() => workspace());

  it('needs the installed app and its recorded framework', async () => {
    rmSync(join(root, 'kit-install.json'));
    const unrecorded = await run('api-client');
    expect(unrecorded.code).toBe(1);
    expect(unrecorded.err).toContain(
      'kit-install.json does not record the framework of apps/redesign-web',
    );
    rmSync(join(root, 'apps'), { recursive: true });
    expect((await run('api-client')).err).toContain(
      'apps/redesign-web is not installed: a person runs npx nx g @graph-rag-kit/nx:redesign-web first',
    );
  });

  it('leaves out an endpoint whose shapes are unresolved, and refuses when none is left', async () => {
    const inv = readJsonAt<Inventory>(INVENTORY);
    inv.types!.find((t) => t.name === 'CreditNoteRequest')!.schema = {
      unresolved: 'a conditional type',
    };
    write(INVENTORY, JSON.stringify(inv));
    const partial = await run('api-client');
    expect(partial.code, partial.err).toBe(0);
    expect(partial.err).toContain(
      'api-client: left out EP-0002 (invoicing-backend): CreditNoteRequest is unresolved: a conditional type; the mock cannot serve it yet',
    );
    expect(read(`${API_DIR}/client.ts`)).not.toContain('issueCreditNote');

    delete inv.types;
    for (const e of inv.endpoints ?? []) delete e.params;
    write(INVENTORY, JSON.stringify(inv));
    const none = await run('api-client');
    expect(none.code).toBe(1);
    expect(none.err).toContain(
      'no endpoint the screens brief names can be served yet (EP-0001, EP-0002, EP-0004)',
    );
  });

  it('fails ci when the client is edited, stale, or holds another file; a run puts it back', async () => {
    // Before the client exists, status asks for it and ci has nothing to compare.
    expect(apiClientDrift(new Paths(root))).toEqual([]);
    await run('api-client');
    const paths = new Paths(root);
    write(
      `${API_DIR}/mock.ts`,
      read(`${API_DIR}/mock.ts`).replace("'Open'", "'Paid'"),
    );
    write(`${API_DIR}/auth.ts`, 'export const token = 1;\n');
    write(`${API_DIR}/generated/invoices_pb.ts`, 'export {};\n');
    const brief = readJsonAt<{ screens: { endpoints: string[] }[] }>(
      'redesign/screens/brief.json',
    );
    brief.screens = brief.screens.filter(
      (s) => !s.endpoints.includes('EP-0004'),
    );
    write('redesign/screens/brief.json', JSON.stringify(brief));
    const problems = apiClientDrift(paths);
    expect(problems).toContain(
      'apps/redesign-web/src/app/api/mock.ts differs from what api-client writes from the screens brief and the inventory shapes; run npx --no kit-tools api-client and commit the result',
    );
    expect(problems).toContain(
      'apps/redesign-web/src/app/api/client.ts differs from what api-client writes from the screens brief and the inventory shapes; run npx --no kit-tools api-client and commit the result',
    );
    expect(problems).toContain(
      "apps/redesign-web/src/app/api/auth.ts is not the generated client's; apps/redesign-web/src/app/api holds only what api-client writes, and code generated for a transport in generated/ (D36)",
    );
    expect(problems.join('\n')).not.toContain('generated/invoices_pb.ts');
    const check = await run('check-api-client');
    expect(check.code).toBe(1);
    expect(check.err).toContain('check-api-client: FAILED (');

    // The run rewrites its own files, and leaves the person's alone.
    const again = await run('api-client');
    expect(again.err).toContain(
      'api-client: apps/redesign-web/src/app/api/auth.ts was not written by api-client',
    );
    expect(apiClientDrift(paths)).toEqual([
      "apps/redesign-web/src/app/api/auth.ts is not the generated client's; apps/redesign-web/src/app/api holds only what api-client writes, and code generated for a transport in generated/ (D36)",
    ]);
    rmSync(join(root, API_DIR, 'auth.ts'));
    expect((await run('check-api-client')).code).toBe(0);
  });
});

describe('a formatter on the client', () => {
  beforeEach(() => workspace());

  it('changes nothing ci compares; a changed value still fails', async () => {
    await run('api-client');
    const dir = join(root, API_DIR);
    for (const options of [
      { singleQuote: true },
      { singleQuote: false, printWidth: 120, trailingComma: 'none' as const },
    ]) {
      for (const f of readdirSync(dir)) {
        const path = join(dir, f);
        writeFileSync(
          path,
          await format(readFileSync(path, 'utf8'), {
            ...options,
            filepath: path,
          }),
        );
      }
      expect(apiClientDrift(new Paths(root)), JSON.stringify(options)).toEqual(
        [],
      );
    }
    const mock = join(dir, 'mock.ts');
    writeFileSync(
      mock,
      readFileSync(mock, 'utf8').replace('"customer-1"', '"customer-2"'),
    );
    expect(apiClientDrift(new Paths(root))).toEqual([
      'apps/redesign-web/src/app/api/mock.ts differs from what api-client writes from the screens brief and the inventory shapes; run npx --no kit-tools api-client and commit the result',
    ]);
  });
});

describe('the code the client is written in', () => {
  const resolve = (types: Record<string, Shape>) => (name: string) =>
    types[name];

  it('names types and methods as TypeScript can write them', () => {
    expect(typeName('Invoice[]')).toBe('InvoiceList');
    expect(typeName('PagedResult<Invoice>')).toBe('PagedResultOfInvoice');
    expect(typeName('Billing.Invoice')).toBe('BillingInvoice');
    expect(typeName('Date')).toBe('DateType');
    expect(typeName('2fa')).toBe('T2fa');
    expect(camel('GetInvoice')).toBe('getInvoice');
    expect(camel('get_invoice')).toBe('getInvoice');
    expect(camel('X-Tenant-Id')).toBe('xTenantId');
  });

  it('writes shapes as types', () => {
    const named = (n: string) => typeName(n);
    expect(
      shapeType(
        {
          type: 'array',
          items: { oneOf: [{ $ref: '#/types/A' }, { type: 'null' }] },
        },
        named,
      ),
    ).toBe('(A | null)[]');
    expect(shapeType({ type: ['string', 'null'] }, named)).toBe(
      'string | null',
    );
    expect(
      shapeType(
        { type: 'object', additionalProperties: { type: 'integer' } },
        named,
      ),
    ).toBe('Record<string, number>');
    expect(
      shapeType(
        {
          type: 'object',
          properties: {
            'x-y': { type: 'string', description: 'see */ @ts-ignore' },
          },
        },
        named,
      ),
    ).toBe('{\n  /** see * / @ ts-ignore */\n  "x-y"?: string;\n}');
  });

  it('samples every shape the same way, and stops at a type that needs itself', () => {
    const types: Record<string, Shape> = {
      Node: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          at: { type: 'string', format: 'date-time' },
          children: { type: 'array', items: { $ref: '#/types/Node' } },
          parent: { $ref: '#/types/Node' },
        },
        required: ['name', 'children'],
      },
      Loop: {
        type: 'object',
        properties: { next: { $ref: '#/types/Loop' } },
        required: ['next'],
      },
    };
    expect(sample({ $ref: '#/types/Node' }, resolve(types))).toEqual({
      name: 'name-1',
      at: '2026-01-15T09:30:00Z',
      children: [],
    });
    expect(() => sample({ $ref: '#/types/Loop' }, resolve(types))).toThrow(
      'Loop refers to itself through required members',
    );
  });

  it('writes literals with bare keys and quoted strings', () => {
    expect(literal({ a: "it's", 'b-c': [1, null] })).toBe(
      "{\n  a: 'it\\'s',\n  'b-c': [\n    1,\n    null,\n  ],\n}".replace(
        "'b-c'",
        '"b-c"',
      ),
    );
  });
});
