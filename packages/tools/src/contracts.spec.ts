// Phase 8's API contract (D40, D41): openapi.yaml from the inventory, the
// .proto copies of the gRPC services, the checks, and the contract
// changelog from oasdiff and buf. The example's walk (graph e2e) covers the
// HTTP-only case end to end; this covers gRPC, entry points and the edges.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import YAML from 'yaml';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main } from './cli.js';
import {
  BUF_VERSION,
  contractChanges,
  OASDIFF_VERSION,
  toolProblem,
  type ProtoTree,
} from './lib/contract-changes.js';
import {
  buildContracts,
  componentName,
  openapiPath,
  openapiSchemaProblems,
  type ProtoIndex,
  type Sources,
} from './lib/contracts.js';
import { contractMatchProblems } from './commands/contracts.js';
import { Paths } from './lib/paths.js';
import { parseProto, selectProtoFiles } from './lib/proto.js';
import { EXAMPLE } from './testing.js';
import type { Endpoint, Inventory } from './lib/types.js';

const COMMIT = 'c0ffee'.padEnd(40, '0');

describe('parseProto', () => {
  it('reads package, imports, services and rpcs, ignoring comments but not strings', () => {
    const facts = parseProto(`
      syntax = "proto3";
      // package wrong.one;
      package invoicing.v1;
      import public "invoicing/v1/common.proto";
      import "google/protobuf/timestamp.proto";
      option go_package = "example.com/x//y"; // a // in a string
      /* service Hidden { rpc Nope(A) returns (B); } */
      service InvoiceService {
        rpc GetInvoice(GetInvoiceRequest) returns (Invoice) {
          option (google.api.http) = { get: "/v1/{id}" };
        }
        rpc ListInvoices (ListRequest) returns (stream Invoice);
      }
      service Admin { rpc LockInvoice(LockRequest) returns (Invoice); }
    `);
    expect(facts).toEqual({
      package: 'invoicing.v1',
      imports: ['invoicing/v1/common.proto', 'google/protobuf/timestamp.proto'],
      services: [
        { name: 'InvoiceService', rpcs: ['GetInvoice', 'ListInvoices'] },
        { name: 'Admin', rpcs: ['LockInvoice'] },
      ],
    });
  });
});

const SERVICE = `syntax = "proto3";
package invoicing.v1;
import "invoicing/v1/common.proto";
import "google/protobuf/timestamp.proto";
service InvoiceService {
  rpc GetInvoice(GetInvoiceRequest) returns (Invoice);
  rpc DeleteInvoice(GetInvoiceRequest) returns (Invoice);
}
message GetInvoiceRequest { string id = 1; }
`;
const COMMON = `syntax = "proto3";
package invoicing.v1;
import "google/protobuf/timestamp.proto";
message Invoice { string id = 1; int64 total = 2; google.protobuf.Timestamp issued = 3; }
`;
const OTHER = `syntax = "proto3";
package billing.v1;
service Unrelated { rpc Ping(P) returns (P); }
message P {}
`;

describe('selectProtoFiles', () => {
  const files: Record<string, string> = {
    'proto/invoicing/v1/service.proto': SERVICE,
    'proto/invoicing/v1/common.proto': COMMON,
    'proto/billing/v1/other.proto': OTHER,
  };
  const read = (p: string) => files[p] ?? null;

  it('copies the files that declare a served service and what they import, from one root', () => {
    const s = selectProtoFiles('backend', Object.keys(files), read, [
      'invoicing.v1.InvoiceService/GetInvoice',
    ]);
    expect(s.problems).toEqual([]);
    expect(s.files).toEqual([
      'proto/invoicing/v1/common.proto',
      'proto/invoicing/v1/service.proto',
    ]);
    expect(s.root).toBe('proto/');
    expect(s.services.get('invoicing.v1.InvoiceService')).toEqual({
      file: 'proto/invoicing/v1/service.proto',
      rpcs: ['GetInvoice', 'DeleteInvoice'],
    });
  });

  it('names a service no file declares, an import not in the repo, and an ambiguous one', () => {
    const more = {
      ...files,
      'proto/invoicing/v1/service.proto': SERVICE.replace(
        'import "invoicing/v1/common.proto";',
        'import "invoicing/v1/common.proto";\nimport "vendor/missing.proto";',
      ),
      'third_party/invoicing/v1/common.proto': COMMON,
    };
    const s = selectProtoFiles(
      'backend',
      Object.keys(more),
      (p) => more[p as keyof typeof more] ?? null,
      ['invoicing.v1.InvoiceService/GetInvoice', 'nope.v1.Gone/Get'],
    );
    expect(s.problems).toEqual([
      "backend: no .proto at the snapshot's commit declares the service nope.v1.Gone, which its GRPC endpoints name",
      'backend: proto/invoicing/v1/service.proto imports invoicing/v1/common.proto, which more than one .proto in the repo could be (proto/invoicing/v1/common.proto, third_party/invoicing/v1/common.proto)',
      "backend: proto/invoicing/v1/service.proto imports vendor/missing.proto, which is not in the repo at the snapshot's commit",
    ]);
  });
});

describe('names', () => {
  it('writes routes as OpenAPI paths and type names as component names', () => {
    expect(openapiPath('api/invoices/{id}')).toBe('/api/invoices/{id}');
    expect(openapiPath('files/{*rest}')).toBe('/files/{rest}');
    expect(openapiPath('')).toBe('/');
    expect(componentName('invoicing.v1.Invoice')).toBe('invoicing.v1.Invoice');
    expect(componentName('PagedResult<Invoice>')).toBe('PagedResultOfInvoice');
  });
});

// A capabilities repo whose backend serves HTTP, gRPC and a job.
let root: string;
let paths: Paths;
const write = (rel: string, text: string) => {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
};
const repoFiles: Record<string, string> = {};
const sources: Sources = {
  read: (_repo, _commit, path) => repoFiles[path] ?? null,
  list: () => Object.keys(repoFiles),
};

function endpoint(
  e: Partial<Endpoint> &
    Pick<Endpoint, 'id' | 'verb' | 'route' | 'action_symbol'>,
): Endpoint {
  return {
    entry_class: 'public_api',
    file: 'src/api.ts',
    lines: [1, 2],
    auth: [],
    request_type: null,
    response_type: null,
    calls: [],
    db_objects: [],
    flags: [],
    unresolved_calls: [],
    params: [],
    ...e,
  };
}

function inventory(
  endpoints: Endpoint[],
  extra: Partial<Inventory> = {},
): Inventory {
  return {
    repo: 'invoicing-backend',
    snapshot: '1.1',
    commit: COMMIT,
    extractor: { name: 'test', version: '1' },
    endpoints,
    types: [
      {
        name: 'Invoice',
        file: 'src/invoice.ts',
        lines: [1, 3],
        hash: 'sha256:aa',
        schema: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            meta: { $ref: '#/types/Meta' },
            extra: { unresolved: 'a dynamic dictionary' },
          },
          required: ['id'],
        },
      },
      {
        name: 'Meta',
        file: null,
        lines: null,
        hash: null,
        schema: { type: 'object' },
      },
    ],
    ...extra,
  };
}

const HTTP = [
  endpoint({
    id: 'EP-0001',
    verb: 'GET',
    route: 'api/invoices/{id}',
    action_symbol: 'Invoices.get',
    auth: ['Finance.Read'],
    response_type: 'Invoice',
    params: [
      { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
    ],
  }),
  endpoint({
    id: 'EP-0002',
    verb: 'JOB',
    route: 'nightly-close',
    action_symbol: 'Jobs.close',
    entry_class: 'job',
  }),
  endpoint({
    id: 'EP-0003',
    verb: 'GRPC',
    route: 'invoicing.v1.InvoiceService/GetInvoice',
    action_symbol: 'InvoiceGrpc.GetInvoice',
    request_type: 'invoicing.v1.GetInvoiceRequest',
    response_type: 'invoicing.v1.Invoice',
  }),
];

function setInventory(inv: Inventory) {
  write(
    'snapshots/1.1/inventory/invoicing-backend.json',
    `${JSON.stringify(inv, null, 2)}\n`,
  );
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'kit-contracts-'));
  paths = new Paths(root);
  const out: string[] = [];
  const code = await main(
    [
      'config-from-env',
      '--env-file',
      join(EXAMPLE, 'example.env'),
      '--root',
      root,
    ],
    process.env,
    { out: (l) => out.push(l), err: (l) => out.push(l) },
  );
  expect(code, out.join('\n')).toBe(0);
  for (const label of ['1.0', '1.1'])
    write(
      `snapshots/${label}/manifest.json`,
      JSON.stringify({
        snapshot: label,
        repos: {
          'invoicing-backend': {
            url: 'https://example.com/b',
            role: 'backend',
            ref: label,
            commit: COMMIT,
          },
          'invoicing-frontend': {
            url: 'https://example.com/f',
            role: 'frontend',
            ref: label,
            commit: COMMIT,
          },
        },
        kit: { commit: null, tag: null },
      }),
    );
  for (const k of Object.keys(repoFiles)) delete repoFiles[k];
  Object.assign(repoFiles, {
    'src/api.ts': 'export class Invoices {\n  get() {}\n}\n',
    'src/invoice.ts': 'export interface Invoice {\n  id: string;\n}\n',
    'proto/invoicing/v1/service.proto': SERVICE,
    'proto/invoicing/v1/common.proto': COMMON,
    'proto/billing/v1/other.proto': OTHER,
  });
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

const unimplemented = {
  detected: {
    grpc_unimplemented: ['invoicing.v1.InvoiceService/DeleteInvoice'],
  },
};

describe('buildContracts', () => {
  it('puts HTTP endpoints in paths, other entry points in x-entry-points, and gRPC services in proto/', () => {
    setInventory(inventory(HTTP, unimplemented));
    const files = buildContracts(paths, '1.1', sources);
    const doc = YAML.parse(files.openapi) as Record<string, any>;
    expect(openapiSchemaProblems(doc)).toEqual([]);
    expect(Object.keys(doc.paths)).toEqual(['/api/invoices/{id}']);
    expect(doc.paths['/api/invoices/{id}'].get).toMatchObject({
      operationId: 'EP-0001',
      'x-roles': ['Finance.Read'],
      'x-evidence': [
        { repo: 'invoicing-backend', file: 'src/api.ts', lines: [1, 2] },
      ],
    });
    expect(doc['x-entry-points']).toEqual([
      expect.objectContaining({
        id: 'EP-0002',
        kind: 'JOB',
        name: 'nightly-close',
        request: null,
        response: null,
      }),
    ]);
    // A part the compiler could not resolve says why; a library type has no source to cite.
    expect(doc.components.schemas.Invoice.properties.extra).toEqual({
      'x-unresolved': 'a dynamic dictionary',
    });
    expect(files.unresolved).toEqual([
      'openapi.components.schemas.Invoice.properties.extra: a dynamic dictionary',
    ]);
    expect(doc.components.schemas.Meta).toEqual({
      type: 'object',
      'x-library': true,
      'x-repos': ['invoicing-backend'],
    });
    // The gRPC service's .proto and what it imports, copied as they are.
    expect([...files.proto.keys()].sort()).toEqual([
      'index.json',
      'invoicing-backend/proto/invoicing/v1/common.proto',
      'invoicing-backend/proto/invoicing/v1/service.proto',
    ]);
    expect(
      files.proto.get('invoicing-backend/proto/invoicing/v1/service.proto'),
    ).toBe(SERVICE);
    const index = JSON.parse(files.proto.get('index.json')!) as ProtoIndex;
    expect(index.repos[0]).toMatchObject({
      repo: 'invoicing-backend',
      commit: COMMIT,
      root: 'proto/',
    });
    expect(index.repos[0]!.files[1]).toMatchObject({
      path: 'proto/invoicing/v1/service.proto',
      services: ['invoicing.v1.InvoiceService'],
    });
    expect(index.repos[0]!.files[1]!.sha256).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('matches gRPC both ways: an rpc that is neither an endpoint nor unimplemented, an endpoint with no rpc', () => {
    setInventory(
      inventory([
        ...HTTP,
        endpoint({
          id: 'EP-0004',
          verb: 'GRPC',
          route: 'invoicing.v1.InvoiceService/VoidInvoice',
          action_symbol: 'InvoiceGrpc.VoidInvoice',
        }),
      ]),
    );
    expect(() => buildContracts(paths, '1.1', sources)).toThrow(
      /EP-0004 is invoicing\.v1\.InvoiceService\/VoidInvoice, but proto\/invoicing\/v1\/service\.proto declares no rpc VoidInvoice[\s\S]*declares invoicing\.v1\.InvoiceService\/DeleteInvoice, which is neither a GRPC endpoint of the inventory nor in its detected\.grpc_unimplemented/,
    );
  });

  it('refuses missing shapes, two endpoints on one method and path, and a cited file not at the commit', () => {
    const noTypes = inventory(HTTP, unimplemented);
    delete noTypes.types;
    setInventory(noTypes);
    expect(() => buildContracts(paths, '1.1', sources)).toThrow(
      'the inventories of 1.1 lack shapes: invoicing-backend: its inventory has no types section',
    );
    setInventory(
      inventory(
        [
          ...HTTP,
          endpoint({
            id: 'EP-0005',
            verb: 'GET',
            route: 'api/invoices/{id}',
            action_symbol: 'Other.get',
            file: 'src/gone.ts',
            params: [
              {
                name: 'id',
                in: 'path',
                required: true,
                schema: { type: 'string' },
              },
            ],
          }),
        ],
        unimplemented,
      ),
    );
    const err = (() => {
      try {
        buildContracts(paths, '1.1', sources);
        return '';
      } catch (e) {
        return (e as Error).message;
      }
    })();
    expect(err).toContain(
      'EP-0005 and EP-0001 are both GET /api/invoices/{id}',
    );
    expect(err).toContain(
      `invoicing-backend: src/gone.ts is not in the repo at ${COMMIT.slice(0, 12)}`,
    );
  });

  it('checks the committed contract against the inventory both ways', () => {
    setInventory(inventory(HTTP, unimplemented));
    const files = buildContracts(paths, '1.1', sources);
    for (const [rel, text] of files.proto)
      write(`snapshots/1.1/contracts/proto/${rel}`, text);
    const doc = YAML.parse(files.openapi) as Record<string, any>;
    expect(contractMatchProblems(paths, '1.1', doc)).toEqual([]);
    doc['x-entry-points'] = [];
    doc.paths['/api/invoices/{id}'].get.operationId = 'EP-0003';
    expect(contractMatchProblems(paths, '1.1', doc)).toEqual([
      'EP-0001 (GET api/invoices/{id}, invoicing-backend) is not an operation of openapi.yaml',
      "EP-0002 (JOB nightly-close, invoicing-backend) is not in openapi.yaml's x-entry-points",
      'EP-0003 is a GRPC endpoint; its contract is its .proto, not openapi.yaml',
    ]);
  });
});

// The changelog tools are pinned; ci installs both (D41).
const tools =
  !toolProblem('oasdiff', process.env) && !toolProblem('buf', process.env);

describe.runIf(tools)('contractChanges (oasdiff and buf)', () => {
  const tree = (
    files: Record<string, string>,
    rootDir = 'proto/',
  ): ProtoTree => ({
    index: {
      snapshot: 'x',
      repos: [
        {
          repo: 'backend',
          commit: COMMIT,
          root: rootDir,
          files: Object.keys(files).map((path) => ({
            path,
            sha256: 'sha256:00',
            services: [],
          })),
        },
      ],
    },
    read: (repoPath) => files[repoPath.slice('backend/'.length)]!,
  });

  it('flags a breaking change in each contract, and a deleted .proto', () => {
    setInventory(inventory(HTTP, unimplemented));
    const base = buildContracts(paths, '1.1', sources).openapi;
    const revision = base.replace(/(id:\n\s+type: )string/, '$1integer');
    expect(revision).not.toBe(base);
    const before = tree({ 'proto/invoicing/v1/common.proto': COMMON });
    const after = tree({
      'proto/invoicing/v1/common.proto': COMMON.replace(
        'int64 total',
        'string total',
      ),
    });
    const changes = contractChanges(
      '1.1',
      '1.0',
      { openapi: base, proto: before },
      { openapi: revision, proto: after },
      process.env,
    );
    expect(changes.openapi.tool).toBe(`oasdiff ${OASDIFF_VERSION}`);
    expect(changes.proto.tool).toBe(`buf ${BUF_VERSION}`);
    expect(
      changes.openapi.changes.some(
        (c) => c.level === 'breaking' && c.path === '/api/invoices/{id}',
      ),
    ).toBe(true);
    expect(changes.proto.breaking).toEqual([
      expect.objectContaining({
        path: 'backend/proto/invoicing/v1/common.proto',
        line: 4,
        type: 'FIELD_SAME_TYPE',
      }),
    ]);
    const gone = contractChanges(
      '1.1',
      '1.0',
      { openapi: base, proto: before },
      { openapi: base, proto: { index: null, read: () => '' } },
      process.env,
    );
    expect(gone.openapi.changes).toEqual([]);
    expect(gone.proto.breaking).toEqual([
      {
        path: 'backend/proto/invoicing/v1/common.proto',
        line: null,
        type: 'FILE_NO_DELETE',
        message:
          'Previously present file "backend/proto/invoicing/v1/common.proto" was deleted.',
      },
    ]);
  });

  it('says which pinned version is needed when a tool is another', () => {
    expect(
      toolProblem('oasdiff', {
        ...process.env,
        OASDIFF_BIN: '/nonexistent/oasdiff',
      }),
    ).toBe(
      `oasdiff ${OASDIFF_VERSION} is needed, not found: install oasdiff ${OASDIFF_VERSION} on PATH (a release from github.com/oasdiff/oasdiff; the shipped capabilities-checks workflow installs it), or set OASDIFF_BIN`,
    );
  });
});
