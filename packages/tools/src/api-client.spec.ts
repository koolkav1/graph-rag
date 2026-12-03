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
  symlinkSync,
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
  // The settings module the app's redesign-env target writes.
  write(
    'apps/redesign-web/src/redesign-env.ts',
    "export const redesignEnv = { showDisclaimerBanner: true, apiUrl: '' } as const;\n",
  );
  write(
    'kit-install.json',
    JSON.stringify({ redesignWeb: { framework, state: 'none' } }),
  );
}

/** TypeScript's errors in the client's files, with the options of an Angular app (the strictest of the four). */
function typecheck(dir: string): string[] {
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.ts'))
    .map((f) => join(dir, f));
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
    verbatimModuleSyntax: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
    types: [],
    skipLibCheck: true,
    noEmit: true,
  });
  return ts
    .getPreEmitDiagnostics(program)
    .map(
      (d) =>
        `${d.file?.fileName.split('/').pop() ?? ''}: ${ts.flattenDiagnosticMessageText(d.messageText, '\n')}`,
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
      'api-client: apps/redesign-web/src/app/api (react): 3 methods, 4 types from snapshot 1.1; 15 files written',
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
    // The entry hands out the app's client, never a way to make another.
    expect(index).not.toMatch(/export (function|\{[^}]*)createApiClient/);
    expect(read(`${API_DIR}/rest.ts`)).not.toContain(
      'export async function send',
    );
    expect(index).toContain(
      "export type { CreditNoteRequest, Invoice, InvoiceLine, InvoiceStatus } from './types';",
    );
    // Every file with code has a spec (D31).
    for (const f of ['create', 'errors', 'mock', 'rest'])
      expect(existsSync(join(root, API_DIR, `${f}.spec.ts`)), f).toBe(true);
    // Each screen gets a view of its own endpoints' methods (D36).
    expect(index).toContain(
      "export const closeTheMonthApi: Pick<ApiClient, 'lockInvoice'> = {\n  lockInvoice: (args) => api.lockInvoice(args),\n};",
    );
    expect(index).toContain(
      "export const resolveABillingQueryApi: Pick<ApiClient, 'getInvoice' | 'issueCreditNote'> = {",
    );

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
    expect(typecheck(dir)).toEqual([]);

    const api = (await import(join(dir, 'index.ts'))) as {
      api: Record<string, (args?: unknown) => Promise<unknown>>;
    };
    const { createApiClient } = (await import(join(dir, 'create.ts'))) as {
      createApiClient(
        url: string,
      ): Record<string, (args?: unknown) => Promise<unknown>>;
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
    const backend = createApiClient('https://invoices.example.test/');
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

describe('answers a test sets for the mock (5g)', () => {
  beforeEach(() => workspace());

  it('puts them in front of the mock, matched by method and arguments', async () => {
    expect((await run('api-client')).code).toBe(0);
    const { createApiClient } = (await import(
      join(root, API_DIR, 'create.ts')
    )) as {
      createApiClient(
        url: string,
      ): Record<string, (args?: unknown) => Promise<unknown>>;
    };
    const store = globalThis as unknown as Record<string, unknown>;
    store['__REDESIGN_MOCK__'] = [
      {
        method: 'getInvoice',
        args: { id: 'missing-1' },
        reject: { status: 404, body: { title: 'No invoice with that id' } },
      },
      {
        method: 'getInvoice',
        args: { id: 'locked-1' },
        resolve: { id: 'locked-1', status: 'Locked' },
      },
    ];
    try {
      const api = createApiClient('');
      await expect(
        api['getInvoice']!({ id: 'missing-1' }),
      ).rejects.toMatchObject({
        name: 'ApiError',
        status: 404,
        body: { title: 'No invoice with that id' },
      });
      expect(await api['getInvoice']!({ id: 'locked-1' })).toEqual({
        id: 'locked-1',
        status: 'Locked',
      });
      expect(await api['getInvoice']!({ id: 'other' })).toMatchObject({
        id: 'id-1',
      });
      // An object is held in any key order; the error names the endpoint.
      store['__REDESIGN_MOCK__'] = [
        {
          method: 'issueCreditNote',
          args: { body: { amount: 5 } },
          reject: { status: 422 },
        },
      ];
      await expect(
        api['issueCreditNote']!({ id: 'a', body: { reason: 'x', amount: 5 } }),
      ).rejects.toMatchObject({ status: 422, endpoint: 'EP-0002' });
      // Once a test has set answers, a write no answer matches is refused
      // (a read gets the sample, above); with none set, it succeeds.
      await expect(
        api['issueCreditNote']!({ id: 'a', body: { amount: 6 } }),
      ).rejects.toMatchObject({ status: 501, endpoint: 'EP-0002' });
      delete store['__REDESIGN_MOCK__'];
      expect(
        await api['issueCreditNote']!({ id: 'a', body: { amount: 6 } }),
      ).toBeUndefined();
    } finally {
      delete store['__REDESIGN_MOCK__'];
    }
    const helper = read('apps/redesign-web-e2e/src/support/mock-api.ts');
    expect(helper).toContain(
      "export type MockMethod = 'getInvoice' | 'issueCreditNote' | 'lockInvoice';",
    );
    expect(helper).not.toContain('/mock-api');
    expect(existsSync(join(root, 'apps/redesign-web/src/app/mock-api'))).toBe(
      false,
    );
  });

  it('in Next.js, takes them on the server through the mock-api route, and ci holds those files', async () => {
    write(
      'kit-install.json',
      JSON.stringify({
        redesignWeb: { framework: 'next', state: 'server-components' },
      }),
    );
    const result = await run('api-client');
    expect(result.code, result.err).toBe(0);
    expect(read('apps/redesign-web/src/app/mock-api/route.ts')).toContain(
      'export async function POST(request: Request): Promise<Response> {',
    );
    expect(read('apps/redesign-web-e2e/src/support/mock-api.ts')).toContain(
      "await page.request.post('/mock-api', {\n    data: answers,\n    headers: { 'x-redesign-mock': 'on' },\n  });",
    );
    expect(read(`${API_DIR}/index.ts`)).toContain(
      "export { addMockAnswers, type MockAnswer } from './seed';",
    );
    const { POST } = (await import(
      join(root, 'apps/redesign-web/src/app/mock-api/route.ts')
    )) as { POST(request: Request): Promise<Response> };
    const { api } = (await import(join(root, API_DIR, 'index.ts'))) as {
      api: Record<string, (args?: unknown) => Promise<unknown>>;
    };
    const sent: Record<string, string> = {
      'x-redesign-mock': 'on',
      'content-type': 'application/json',
    };
    const posted = (body: unknown) =>
      ({
        headers: { get: (name: string) => sent[name] ?? null },
        json: () => Promise.resolve(body),
      }) as unknown as Request;
    try {
      expect(
        (
          await POST(
            posted([
              {
                method: 'lockInvoice',
                args: { id: 'x' },
                reject: { status: 409 },
              },
            ]),
          )
        ).status,
      ).toBe(204);
      await expect(api['lockInvoice']!({ id: 'x' })).rejects.toMatchObject({
        status: 409,
      });
    } finally {
      delete (globalThis as unknown as Record<string, unknown>)[
        '__REDESIGN_MOCK__'
      ];
    }
    expect(apiClientDrift(new Paths(root))).toEqual([]);
    write('apps/redesign-web/src/app/mock-api/route.ts', 'export {};\n');
    rmSync(join(root, 'apps/redesign-web-e2e/src/support/mock-api.ts'));
    expect(apiClientDrift(new Paths(root))).toEqual([
      'apps/redesign-web-e2e/src/support/mock-api.ts is missing; run npx --no kit-tools api-client and commit the result',
      "apps/redesign-web/src/app/mock-api/route.ts differs from what api-client writes for the acceptance tests' mock answers; run npx --no kit-tools api-client and commit the result",
    ]);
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

  it('fails ci when the client is edited, reformatted, stale, or holds another file or a link; a run puts its own files back', async () => {
    // Before the client exists, status asks for it and ci has nothing to compare.
    expect(apiClientDrift(new Paths(root))).toEqual([]);
    await run('api-client');
    const paths = new Paths(root);
    const differs = (f: string) =>
      `apps/redesign-web/src/app/api/${f} differs from what api-client writes from the screens brief and the inventory shapes; run npx --no kit-tools api-client and commit the result`;
    // Compared byte for byte: a formatter's change is a change (the
    // generator lists the folder in .prettierignore).
    const errorsPath = join(root, API_DIR, 'errors.ts');
    writeFileSync(
      errorsPath,
      await format(readFileSync(errorsPath, 'utf8'), {
        filepath: errorsPath,
        semi: false,
      }),
    );
    write(
      `${API_DIR}/mock.ts`,
      read(`${API_DIR}/mock.ts`).replace("'Open'", "'Paid'"),
    );
    write(`${API_DIR}/auth.ts`, 'export const token = 1;\n');
    write(`${API_DIR}/generated/invoices_pb.ts`, 'export {};\n');
    mkdirSync(join(root, 'outside'));
    writeFileSync(join(root, 'outside', 'extra.ts'), 'export {};\n');
    symlinkSync(
      join(root, 'outside', 'extra.ts'),
      join(root, API_DIR, 'extra.ts'),
    );
    const brief = readJsonAt<{ screens: { endpoints: string[] }[] }>(
      'redesign/screens/brief.json',
    );
    brief.screens = brief.screens.filter(
      (s) => !s.endpoints.includes('EP-0004'),
    );
    write('redesign/screens/brief.json', JSON.stringify(brief));
    const problems = apiClientDrift(paths);
    for (const f of ['errors.ts', 'mock.ts', 'client.ts'])
      expect(problems).toContain(differs(f));
    expect(problems).toContain(
      "apps/redesign-web/src/app/api/auth.ts is not the generated client's; apps/redesign-web/src/app/api holds only what api-client writes (D36)",
    );
    expect(problems).toContain(
      'apps/redesign-web/src/app/api/generated/invoices_pb.ts: nothing generates code for a transport yet, so apps/redesign-web/src/app/api/generated/ stays empty (D36)',
    );
    expect(problems).toContain(
      'apps/redesign-web/src/app/api/extra.ts is a symbolic link; apps/redesign-web/src/app/api holds only the files api-client writes (D36)',
    );
    const check = await run('check-api-client');
    expect(check.code).toBe(1);
    expect(check.err).toContain('check-api-client: FAILED (');

    // The run rewrites its own files, removes one it wrote before, and
    // leaves the person's alone.
    write(
      `${API_DIR}/old.ts`,
      '// Generated by npx --no kit-tools api-client from an older brief\n',
    );
    const again = await run('api-client');
    expect(existsSync(join(root, API_DIR, 'old.ts'))).toBe(false);
    expect(again.err).toContain(
      'api-client: apps/redesign-web/src/app/api/auth.ts was not written by api-client',
    );
    expect(apiClientDrift(paths)).toHaveLength(3);
    for (const f of ['auth.ts', 'extra.ts', 'generated'])
      rmSync(join(root, API_DIR, f), { recursive: true });
    expect((await run('check-api-client')).code).toBe(0);
  });
});

describe('api-client on shapes the example lacks', () => {
  beforeEach(() => workspace());

  const edit = (change: (inv: Inventory) => void) => {
    const inv = readJsonAt<Inventory>(INVENTORY);
    change(inv);
    write(INVENTORY, JSON.stringify(inv));
  };
  const endpoint = (inv: Inventory, id: string) =>
    inv.endpoints!.find((e) => e.id === id)!;

  it('samples a nullable self-reference as null, and leaves out a type that needs itself', async () => {
    edit((inv) => {
      const invoice = inv.types!.find((t) => t.name === 'Invoice')!;
      invoice.schema.properties!['replaces'] = {
        oneOf: [{ $ref: '#/types/Invoice' }, { type: 'null' }],
      };
      invoice.schema.required!.push('replaces');
      inv.types!.push({
        name: 'Loop',
        file: null,
        lines: null,
        hash: null,
        schema: {
          type: 'object',
          properties: { next: { $ref: '#/types/Loop' } },
          required: ['next'],
        },
      });
      endpoint(inv, 'EP-0004').response_type = 'Loop';
    });
    const result = await run('api-client');
    expect(result.code, result.err).toBe(0);
    expect(result.err).toContain(
      'api-client: left out EP-0004 (invoicing-backend): Loop refers to itself through required members, so no finite sample exists',
    );
    expect(read(`${API_DIR}/mock.ts`)).toContain('replaces: null,');
    expect(typecheck(join(root, API_DIR))).toEqual([]);
  });

  it('names clashing methods after their controller, then their id, and renames names lint or JavaScript would trip on', async () => {
    edit((inv) => {
      endpoint(inv, 'EP-0001').action_symbol = 'InvoicesController.then';
      endpoint(inv, 'EP-0002').action_symbol = 'CreditNotesController.fetch';
      endpoint(inv, 'EP-0004').action_symbol = 'LocksController.fetch';
    });
    expect((await run('api-client')).code).toBe(0);
    const client = read(`${API_DIR}/client.ts`);
    expect(client).toContain('  callThen(args');
    expect(client).toContain('  creditNotesCallFetch(args');
    expect(client).toContain('  locksCallFetch(args');
    expect(typecheck(join(root, API_DIR))).toEqual([]);
  });

  it('declares a type two repos share once, and refuses one name with two shapes', async () => {
    const frontend = 'snapshots/1.1/inventory/invoicing-frontend.json';
    const backend = readJsonAt<Inventory>(INVENTORY);
    const other: Inventory = {
      ...backend,
      repo: 'invoicing-frontend',
      endpoints: [
        {
          ...endpoint(backend, 'EP-0001'),
          id: 'EP-0009',
          action_symbol: 'ArchiveController.getArchived',
          route: 'archive/{id}',
        },
      ],
      symbols: [],
    };
    write(frontend, JSON.stringify(other));
    const brief = readJsonAt<{ screens: { endpoints: string[] }[] }>(
      'redesign/screens/brief.json',
    );
    brief.screens[0]!.endpoints.push('EP-0009');
    write('redesign/screens/brief.json', JSON.stringify(brief));
    const result = await run('api-client');
    expect(result.code, result.err).toBe(0);
    expect(result.out).toContain('4 methods, 4 types');
    expect(
      read(`${API_DIR}/types.ts`).match(/export interface Invoice /g),
    ).toHaveLength(1);
    expect(typecheck(join(root, API_DIR))).toEqual([]);

    other.types!.find((t) => t.name === 'Invoice')!.schema.properties![
      'total'
    ] = { type: 'string' };
    write(frontend, JSON.stringify(other));
    const clash = await run('api-client');
    expect(clash.code).toBe(1);
    expect(clash.err).toContain(
      'invoicing-backend type Invoice and invoicing-frontend type Invoice would both be Invoice in the client, with different shapes',
    );
  });

  it('leaves out an endpoint whose parameters the client would name alike', async () => {
    edit((inv) => {
      endpoint(inv, 'EP-0001').params!.push(
        {
          name: 'queryId',
          in: 'query',
          required: false,
          schema: { type: 'string' },
        },
        {
          name: 'id',
          in: 'query',
          required: false,
          schema: { type: 'string' },
        },
      );
    });
    const result = await run('api-client');
    expect(result.err).toContain(
      'api-client: left out EP-0001 (invoicing-backend): two of its parameters would both be queryId in the client',
    );
  });

  it('serves a brief with no HTTP verb from the mock, with a REST transport that refuses it, and keeps inventory text out of the code', async () => {
    edit((inv) => {
      for (const e of inv.endpoints!) e.verb = "JOB'+x+'";
    });
    const result = await run('api-client');
    expect(result.code, result.err).toBe(0);
    const spec = read(`${API_DIR}/rest.spec.ts`);
    expect(spec).not.toContain("JOB'+X+'");
    expect(spec).toContain("JOB\\'+X+\\'");
    expect(read(`${API_DIR}/rest.ts`)).not.toContain('async function send');
    expect(typecheck(join(root, API_DIR))).toEqual([]);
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
