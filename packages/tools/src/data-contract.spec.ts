// The data and runtime contracts (D42, D43): built from the inventories'
// database and runtime sections, checked for what the schema cannot say,
// merged by extract-data, and compared from one snapshot to the next.

import type { Citation } from './lib/contracts.js';
import { dataChanges, runtimeChanges } from './lib/data-changes.js';
import {
  buildDataContracts,
  type Citer,
  dataFactProblems,
  dataFactSourceProblems,
  factTextProblems,
  mergeDataFacts,
  secretProblems,
} from './lib/data-contract.js';
import { linesHash } from './lib/shapes.js';
import { validate } from './lib/schemas.js';
import type { Inventory, SourceLines } from './lib/types.js';

const COMMIT = 'a'.repeat(40);

const SQL = [
  'CREATE TABLE dbo.Invoices (', // 1
  '  Id uniqueidentifier NOT NULL PRIMARY KEY,', // 2
  "  Status nvarchar(20) NOT NULL DEFAULT 'Open',", // 3
  '  TenantId int NOT NULL', // 4
  ');', // 5
  'CREATE INDEX IX_Invoices_Tenant ON dbo.Invoices (TenantId);', // 6
  'CREATE VIEW dbo.OpenInvoices AS', // 7
  "  SELECT Id FROM dbo.Invoices WHERE Status = 'Open';", // 8
  'CREATE PROCEDURE dbo.LockInvoice @Id uniqueidentifier AS', // 9
  "  UPDATE dbo.Invoices SET Status = 'Locked' WHERE Id = @Id;", // 10
  'CREATE TRIGGER dbo.trg_Invoices_Audit ON dbo.Invoices AFTER UPDATE AS', // 11
  '  SELECT 1;', // 12
].join('\n');
const CONFIG = [
  'const connection = process.env.INVOICING_DB_CONNECTION;', // 1
  'const issuer = process.env.AUTH_ISSUER;', // 2
  "import { Pool } from 'mssql';", // 3
].join('\n');
const FILES: Record<string, string> = {
  'db/schema.sql': SQL,
  'src/config.ts': CONFIG,
};

const at = (file: string, lines: [number, number]): SourceLines => ({
  file,
  lines,
  hash: linesHash(FILES[file]!, lines),
});

function inventory(): Inventory {
  return {
    repo: 'invoicing-backend',
    snapshot: '1.2',
    commit: COMMIT,
    extractor: { name: 'test', version: '1' },
    endpoints: [
      {
        id: 'EP-0004',
        verb: 'POST',
        route: 'api/invoices/{id}/lock',
        entry_class: 'ui',
        action_symbol: 'Invoices.lock',
        file: 'src/config.ts',
        lines: [1, 1],
        auth: [],
        request_type: null,
        response_type: null,
        calls: [],
        db_objects: ['dbo.LockInvoice', 'dbo.Ledger'],
        flags: [],
        unresolved_calls: [],
      },
    ],
    db_objects: [
      {
        name: 'dbo.Invoices',
        type: 'table',
        file: 'db/schema.sql',
        reads: [],
        writes: [],
        executes: [],
        called_by: [],
      },
      {
        name: 'dbo.OpenInvoices',
        type: 'view',
        file: 'db/schema.sql',
        reads: ['dbo.Invoices'],
        writes: [],
        executes: [],
        called_by: [],
      },
      {
        name: 'dbo.LockInvoice',
        type: 'procedure',
        file: 'db/schema.sql',
        reads: [],
        writes: ['dbo.Invoices'],
        executes: [],
        called_by: [],
      },
      {
        name: 'dbo.trg_Invoices_Audit',
        type: 'trigger',
        file: 'db/schema.sql',
        reads: ['dbo.Invoices'],
        writes: [],
        executes: [],
        called_by: [],
      },
    ],
    database: {
      engine: 'sqlserver',
      version: '160',
      evidence: [at('db/schema.sql', [1, 1])],
      tables: [
        {
          name: 'dbo.Invoices',
          ...at('db/schema.sql', [1, 5]),
          columns: [
            {
              name: 'Id',
              type: 'uniqueidentifier',
              nullable: false,
              default: null,
              identity: false,
              computed: null,
            },
            {
              name: 'Status',
              type: 'nvarchar(20)',
              nullable: false,
              default: "'Open'",
              identity: false,
              computed: null,
            },
            {
              name: 'TenantId',
              type: 'int',
              nullable: false,
              default: null,
              identity: false,
              computed: null,
            },
          ],
          primary_key: { name: null, columns: ['Id'] },
          foreign_keys: [],
          unique: [],
          checks: [],
        },
      ],
      indexes: [
        {
          name: 'IX_Invoices_Tenant',
          table: 'dbo.Invoices',
          columns: ['TenantId'],
          include: [],
          unique: false,
          where: null,
          ...at('db/schema.sql', [6, 6]),
        },
      ],
      views: [
        {
          name: 'dbo.OpenInvoices',
          columns: ['Id'],
          ...at('db/schema.sql', [7, 8]),
        },
      ],
      routines: [
        {
          name: 'dbo.LockInvoice',
          kind: 'procedure',
          parameters: [
            {
              name: '@Id',
              type: 'uniqueidentifier',
              mode: 'in',
              default: null,
            },
          ],
          returns: null,
          ...at('db/schema.sql', [9, 10]),
        },
      ],
      triggers: [
        {
          name: 'dbo.trg_Invoices_Audit',
          table: 'dbo.Invoices',
          timing: 'after',
          events: ['update'],
          ...at('db/schema.sql', [11, 12]),
        },
      ],
    },
    runtime: {
      database: {
        engine: { value: 'sqlserver', evidence: [at('src/config.ts', [3, 3])] },
        driver: {
          value: { name: 'mssql', version: null },
          evidence: [at('src/config.ts', [3, 3])],
        },
        sign_in: {
          unresolved:
            'the connection string is a setting; its sign-in keyword is not in the source',
        },
        settings: [
          {
            name: 'INVOICING_DB_CONNECTION',
            purpose: 'connection_string',
            ...at('src/config.ts', [1, 1]),
          },
        ],
        pooling: { unresolved: 'no pool options in the source' },
      },
      auth: {
        scheme: {
          value: 'jwt_bearer',
          evidence: [at('src/config.ts', [2, 2])],
        },
        settings: [
          {
            name: 'AUTH_ISSUER',
            purpose: 'issuer',
            ...at('src/config.ts', [2, 2]),
          },
        ],
        roles_claim: {
          unresolved:
            'the roles claim is the library default; the source names none',
        },
      },
      tenancy: {
        value: { model: 'column', columns: ['TenantId'] },
        evidence: [at('db/schema.sql', [4, 4])],
      },
    },
  };
}

function citer(problems: string[]): Citer {
  return {
    cite: (repo, file, lines): Citation | null => {
      const text = FILES[file];
      if (text === undefined) {
        problems.push(`${repo}: ${file} is not in the repo`);
        return null;
      }
      return { repo, file, lines, hash: linesHash(text, lines) };
    },
    text: (_repo, file) => FILES[file] ?? null,
  };
}

const build = (inv: Inventory, label = '1.2') => {
  const problems: string[] = [];
  const out = buildDataContracts(
    label,
    [inv],
    () => COMMIT,
    citer(problems),
    problems,
  );
  return { ...out, problems };
};

describe('dataFactProblems', () => {
  it('passes a consistent inventory, which the schema accepts', () => {
    expect(validate('inventory', inventory())).toEqual([]);
    expect(dataFactProblems(inventory())).toEqual([]);
  });

  it('names what the schema cannot: twice-defined names, unknown columns, objects missing from db_objects, secrets', () => {
    const inv = inventory();
    const db = inv.database!;
    db.views.push({ ...db.views[0]! });
    db.tables[0]!.primary_key = { name: null, columns: ['Number'] };
    db.indexes[0]!.table = 'dbo.Missing';
    inv.db_objects = inv.db_objects!.filter(
      (o) => o.name !== 'dbo.LockInvoice',
    );
    inv.db_objects.push({
      name: 'dbo.Gone',
      type: 'function',
      file: 'x.sql',
      reads: [],
      writes: [],
      executes: [],
      called_by: [],
    });
    inv.runtime!.auth.settings.push({ ...inv.runtime!.auth.settings[0]! });
    inv.runtime!.database!.pooling = {
      value: { note: 'Server=db;User Id=app;Password=hunter2' },
      evidence: [at('src/config.ts', [1, 1])],
    };
    expect(dataFactProblems(inv)).toEqual([
      'database: dbo.OpenInvoices is defined twice',
      'database: dbo.Invoices primary key names Number, which is not a column of it',
      'database: index IX_Invoices_Tenant is on dbo.Missing, which is not a table or view of this repo',
      'database: procedure dbo.LockInvoice is not a procedure in db_objects, which says what it reads, writes and executes',
      'db_objects: function dbo.Gone is not defined in database',
      "runtime.database.pooling.value.note looks like a credential assignment; record the setting's name, never its value",
      'runtime.auth.settings: AUTH_ISSUER is listed twice',
    ]);
  });

  it('holds a repo with no database to empty lists', () => {
    const inv = inventory();
    inv.database!.engine = null;
    expect(dataFactProblems(inv)[0]).toBe(
      'database: engine is null, so the repo defines no database object, but the section lists some',
    );
  });
});

describe('secretProblems', () => {
  it('flags credentials, keys and URLs with passwords, and passes names', () => {
    expect(
      secretProblems(
        {
          a: 'INVOICING_DB_CONNECTION',
          b: 'postgres://app:pw@db/x',
          c: '-----BEGIN PRIVATE KEY-----',
        },
        'x',
      ),
    ).toEqual([
      "x.b looks like a URL with a password; record the setting's name, never its value",
      "x.c looks like a key or certificate; record the setting's name, never its value",
    ]);
  });
});

describe('buildDataContracts', () => {
  it('writes each object with its definition, citations and users, and the runtime facts', () => {
    const { data, runtime, unresolved, problems } = build(inventory());
    expect(problems).toEqual([]);
    expect(validate('data-contract', data)).toEqual([]);
    expect(validate('runtime-contract', runtime)).toEqual([]);
    const db = data.databases[0] as Record<string, any>;
    expect(db).toMatchObject({
      repo: 'invoicing-backend',
      engine: 'sqlserver',
      version: '160',
    });
    expect(db.tables[0]).toMatchObject({
      name: 'dbo.Invoices',
      indexes: [{ name: 'IX_Invoices_Tenant', columns: ['TenantId'] }],
      triggers: ['dbo.trg_Invoices_Audit'],
      used_by: {
        endpoints: [],
        objects: [
          'dbo.LockInvoice',
          'dbo.OpenInvoices',
          'dbo.trg_Invoices_Audit',
        ],
      },
    });
    expect(db.tables[0].evidence[0]).toEqual({
      repo: 'invoicing-backend',
      ...at('db/schema.sql', [1, 5]),
    });
    expect(db.routines[0]).toMatchObject({
      name: 'dbo.LockInvoice',
      definition:
        "CREATE PROCEDURE dbo.LockInvoice @Id uniqueidentifier AS\n  UPDATE dbo.Invoices SET Status = 'Locked' WHERE Id = @Id;",
      writes: ['dbo.Invoices'],
      used_by: { endpoints: ['EP-0004'], objects: [] },
    });
    // Used, but defined by no repo: only in a database.
    expect(data.unresolved).toEqual([
      expect.objectContaining({
        name: 'dbo.Ledger',
        used_by: { endpoints: ['EP-0004'], objects: [] },
      }),
    ]);
    expect(runtime.services[0]).toMatchObject({
      repo: 'invoicing-backend',
      database: {
        engine: { value: 'sqlserver' },
        sign_in: { unresolved: expect.any(String) },
        settings: [
          { name: 'INVOICING_DB_CONNECTION', purpose: 'connection_string' },
        ],
      },
      tenancy: { value: { model: 'column', columns: ['TenantId'] } },
    });
    expect(unresolved).toContain(
      'runtime invoicing-backend database.sign_in: the connection string is a setting; its sign-in keyword is not in the source',
    );
  });

  it("refuses an inventory whose hash is not the source's", () => {
    const inv = inventory();
    inv.database!.views[0]!.hash = `sha256:${'0'.repeat(64)}`;
    expect(build(inv).problems).toEqual([
      "invoicing-backend dbo.OpenInvoices: the inventory's hash of db/schema.sql:7-8 is not the source's; run the extractor again",
    ]);
  });
});

describe('dataFactSourceProblems', () => {
  it('re-reads every citation of the database and runtime sections', () => {
    const inv = inventory();
    expect(dataFactSourceProblems(inv, (p) => FILES[p] ?? null)).toEqual([]);
    inv.runtime!.auth.settings[0]!.lines = [2, 9];
    expect(dataFactSourceProblems(inv, (p) => FILES[p] ?? null)).toEqual([
      'invoicing-backend runtime.auth.settings AUTH_ISSUER: src/config.ts: lines 2,9 are not in it (3 lines)',
    ]);
  });
});

describe('mergeDataFacts', () => {
  it('adds database and runtime, and refuses any other difference', () => {
    const fresh = inventory();
    const committed = structuredClone(fresh);
    delete committed.database;
    delete committed.runtime;
    const merged = mergeDataFacts(committed, fresh);
    expect(
      'inventory' in merged && merged.inventory.database?.tables[0]?.name,
    ).toBe('dbo.Invoices');
    const other = structuredClone(fresh);
    other.endpoints![0]!.auth = ['Finance.Admin'];
    expect(mergeDataFacts(committed, other)).toEqual({
      problems: [
        'endpoints[0].auth (0 items, now 1) differs from the committed inventory; extract-data may only add database and runtime (fix the extractor so it gives the same facts as before)',
      ],
    });
    const none = structuredClone(fresh);
    delete none.runtime;
    expect(mergeDataFacts(committed, none)).toEqual({
      problems: [
        'the extractor wrote no runtime section; extend it as the build-extractor skill\'s "Database and runtime" section says',
      ],
    });
  });
});

describe('dataChanges and runtimeChanges', () => {
  it('levels each change: what the old code relied on is breaking', () => {
    const before = build(inventory(), '1.1');
    const inv = inventory();
    const t = inv.database!.tables[0]!;
    t.columns = t.columns.filter((c) => c.name !== 'Status');
    t.columns.push({
      name: 'LockedOn',
      type: 'datetime2',
      nullable: false,
      default: null,
      identity: false,
      computed: null,
    });
    inv.database!.triggers = [];
    inv.db_objects = inv.db_objects!.filter((o) => o.type !== 'trigger');
    inv.runtime!.tenancy = { unresolved: 'the filter moved out of the source' };
    inv.runtime!.auth.settings.push({
      name: 'AUTH_AUDIENCE',
      purpose: 'audience',
      ...at('src/config.ts', [2, 2]),
    });
    const after = build(inv);
    expect(after.problems).toEqual([]);
    expect(
      dataChanges(before.data, after.data).map(
        (c) => `${c.level} ${c.id}: ${c.text}`,
      ),
    ).toEqual([
      'breaking column-added: column dbo.Invoices.LockedOn added (datetime2 not null): an insert that leaves it out fails',
      'breaking column-removed: column dbo.Invoices.Status removed',
      'warning trigger-removed: trigger dbo.trg_Invoices_Audit removed',
    ]);
    expect(
      runtimeChanges(before.runtime, after.runtime).map(
        (c) => `${c.level} ${c.id}`,
      ),
    ).toEqual(['warning setting-added', 'warning fact-unresolved']);
    expect(dataChanges(before.data, before.data)).toEqual([]);
  });
});

describe('the secret scan (review of build step 6a, second pull request)', () => {
  it('passes long names and SQL that only names a credential column or parameter', () => {
    expect(
      secretProblems(
        {
          name: 'FK_CreditNoteAllocations_InvoiceLines_InvoiceLineId',
          setting: 'ConnectionStrings__InvoicingReportingReplica',
          definition:
            "UPDATE dbo.Users SET Password = HASHBYTES('SHA2_256', @p) WHERE Token = @Token;\nSET @token = NEWID();",
        },
        'x',
      ),
    ).toEqual([]);
  });

  it('catches literal credentials, tokens and keys, under any key', () => {
    const found = (v: unknown) => secretProblems(v, 'x').length;
    expect(found('DB_PASSWORD=hunter2')).toBe(1);
    expect(found('{"Password": "hunter2"}')).toBe(1);
    expect(found("CREATE LOGIN app WITH PASSWORD 'hunter2!'")).toBe(1);
    expect(found('Server=db;User Id=app;Pwd=s3cret;')).toBe(1);
    expect(
      found(
        // A signed token's shape, built here so no whole token sits in the
        // source (the repository's own secret scan would flag it).
        [
          'eyJ' + 'hbGciOiJub25lIn0',
          'eyJ' + 'zdWIiOiJ4In0',
          'c2lnbmF0dXJl',
        ].join('.'),
      ),
    ).toBe(1);
    expect(found({ max: 10, password: 'hunter2' })).toBe(1);
  });
});

describe('factTextProblems', () => {
  const read = (p: string) => FILES[p] ?? null;
  it('passes facts that are in the lines they cite', () => {
    expect(factTextProblems(inventory(), read)).toEqual([]);
  });

  it('refuses a fact that is not in its citation: an invented column, a borrowed setting line', () => {
    const inv = inventory();
    inv.database!.tables[0]!.columns.push({
      name: 'IsAdmin',
      type: 'bit',
      nullable: false,
      default: null,
      identity: false,
      computed: null,
    });
    inv.runtime!.auth.settings[0] = {
      ...inv.runtime!.auth.settings[0]!,
      name: 'AUTH_AUDIENCE',
    };
    expect(factTextProblems(inv, read)).toEqual([
      'invoicing-backend database dbo.Invoices.IsAdmin: IsAdmin is not in the lines it cites; a fact must be read from its citation',
      'invoicing-backend runtime setting AUTH_AUDIENCE: AUTH_AUDIENCE is not in the lines it cites; a fact must be read from its citation',
    ]);
  });
});

describe('what a profile may leave out of database', () => {
  it('accepts an index on a view, and a DDL trigger listed in detected', () => {
    const inv = inventory();
    inv.database!.indexes.push({
      ...inv.database!.indexes[0]!,
      name: 'IX_OpenInvoices',
      table: 'dbo.OpenInvoices',
      columns: ['Id'],
    });
    inv.db_objects!.push({
      name: 'dbo.trg_ddl_audit',
      type: 'trigger',
      file: 'db/schema.sql',
      reads: [],
      writes: [],
      executes: [],
      called_by: [],
    });
    expect(dataFactProblems(inv)).toEqual([
      'db_objects: trigger dbo.trg_ddl_audit is not defined in database',
    ]);
    inv.detected = { ddl_triggers: ['dbo.trg_ddl_audit'] };
    expect(dataFactProblems(inv)).toEqual([]);
  });

  it('refuses no connection when an endpoint uses database objects', () => {
    const inv = inventory();
    inv.runtime!.database = null;
    expect(dataFactProblems(inv)).toEqual([
      'runtime.database is null, but EP-0004 uses database objects; record the connection, or why the source does not say it, as unresolved facts',
    ]);
  });

  it('withholds a definition that holds a secret, and keeps its citation', () => {
    FILES['db/schema.sql'] = SQL.replace(
      "  UPDATE dbo.Invoices SET Status = 'Locked' WHERE Id = @Id;",
      "  EXEC ('x') AT [Server=db;Pwd=s3cret;];",
    );
    try {
      const inv = inventory();
      inv.database!.routines[0]!.hash = linesHash(
        FILES['db/schema.sql']!,
        [9, 10],
      );
      const { data, unresolved, problems } = build(inv);
      expect(problems).toEqual([]);
      const routine = (data.databases[0] as Record<string, any>).routines[0];
      expect(routine.definition).toBeNull();
      expect(routine.evidence).toHaveLength(1);
      expect(unresolved).toContain(
        'data invoicing-backend dbo.LockInvoice definition: withheld, since it holds what looks like a secret (db/schema.sql:9-10)',
      );
    } finally {
      FILES['db/schema.sql'] = SQL;
    }
  });
});

describe('the kit diff, in detail', () => {
  it('ignores key order, calls a newly read type info, and a changed foreign key breaking', () => {
    const before = build(inventory(), '1.1').data;
    const after = structuredClone(before) as Record<string, any>;
    const table = after.databases[0].tables[0];
    table.primary_key = { columns: ['Id'], name: null };
    expect(dataChanges(before, after as typeof before)).toEqual([]);
    (before.databases[0] as Record<string, any>).tables[0].columns[0].type = {
      unresolved: 'no store type',
    };
    table.foreign_keys = [];
    (before.databases[0] as Record<string, any>).tables[0].foreign_keys = [
      {
        name: 'FK_X',
        columns: ['TenantId'],
        references: { table: 'dbo.T', columns: ['Id'] },
        on_delete: null,
        on_update: null,
      },
    ];
    table.foreign_keys = [
      {
        name: 'FK_X',
        columns: ['TenantId'],
        references: { table: 'dbo.U', columns: ['Id'] },
        on_delete: null,
        on_update: null,
      },
    ];
    expect(
      dataChanges(before, after as typeof before).map(
        (c) => `${c.level} ${c.id}: ${c.text}`,
      ),
    ).toEqual([
      'breaking foreign-key-changed: foreign key FK_X on dbo.Invoices changed',
      'info column-type-resolved: column dbo.Invoices.Id changed type from an unresolved type to uniqueidentifier',
    ]);
  });
});
