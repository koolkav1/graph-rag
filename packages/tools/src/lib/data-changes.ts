// The contract changelog's data and runtime parts (D41, D42, D43): the
// kit's own diff of data.json and runtime.json from the previous snapshot,
// each change with a level as oasdiff gives one: breaking (what the old
// code or a deployment relied on is gone or different), warning (it may
// behave differently) or info. No tool outside the kit reads these files.

import type { DataContract, RuntimeContract } from './data-contract.js';
import { byCodeUnit } from './shapes.js';

export type Level = 'breaking' | 'warning' | 'info';

export interface KitChange {
  id: string;
  level: Level;
  text: string;
  repo: string;
  /** The database object, or the runtime fact, the change is about. */
  object: string | null;
}

export const KIT_TOOL = 'kit-tools';

type Json = Record<string, unknown>;

/** JSON with object keys sorted, so the order an extractor writes keys in never reads as a change. */
const canonical = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(
          Object.entries(x as Json).sort(([a], [b]) => byCodeUnit(a, b)),
        )
      : x,
  );
const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);
const typeText = (type: unknown) =>
  typeof type === 'string' ? type : 'an unresolved type';
const LEVEL_ORDER: Level[] = ['breaking', 'warning', 'info'];

/** A list keyed for comparison: by name, or by what it says when it has none. */
function keyed(
  list: Json[] | undefined,
  key: (x: Json) => string,
): Map<string, Json> {
  return new Map((list ?? []).map((x) => [key(x), x]));
}
const named = (x: Json) => String(x.name);
const constraintKey = (x: Json) =>
  x.name
    ? `name:${String(x.name)}`
    : `def:${JSON.stringify({ ...x, evidence: undefined })}`;
const withoutEvidence = (x: Json | null | undefined) => {
  if (!x) return x;
  const { evidence: _e, used_by: _u, ...rest } = x;
  return rest;
};

/** Adds, removes and changes between two keyed maps. */
function compare(
  before: Map<string, Json>,
  after: Map<string, Json>,
  on: {
    added(key: string, x: Json): void;
    removed(key: string, x: Json): void;
    both(key: string, a: Json, b: Json): void;
  },
): void {
  for (const [k, a] of before) {
    const b = after.get(k);
    if (b) on.both(k, a, b);
    else on.removed(k, a);
  }
  for (const [k, b] of after) if (!before.has(k)) on.added(k, b);
}

/** A column as one line: type, nullability, default, identity, computed expression. Shared with the graph. */
export function columnText(c: Record<string, unknown>): string {
  return `${typeText(c.type)}${c.nullable ? ' null' : ' not null'}${c.default !== null && c.default !== undefined ? ` default ${String(c.default)}` : ''}${c.identity ? ' identity' : ''}${c.computed ? ` as ${String(c.computed)}` : ''}`;
}

/** The changes from one data.json to the next. */
export function dataChanges(
  base: DataContract,
  revision: DataContract,
): KitChange[] {
  const out: KitChange[] = [];
  const add = (
    id: string,
    level: Level,
    repo: string,
    object: string | null,
    text: string,
  ) => out.push({ id, level, text, repo, object });

  compare(
    keyed(base.databases, (d) => String(d.repo)),
    keyed(revision.databases, (d) => String(d.repo)),
    {
      added: (repo, d) => {
        add(
          'database-added',
          'info',
          repo,
          null,
          `${repo} now defines a ${String(d.engine)} database`,
        );
        // Each object of a new database is new too.
        tableChanges(repo, [], d.tables as Json[], add);
        objectChanges(repo, 'view', [], d.views as Json[], add);
        objectChanges(repo, 'routine', [], d.routines as Json[], add);
        objectChanges(repo, 'trigger', [], d.triggers as Json[], add);
      },
      removed: (repo) =>
        add(
          'database-removed',
          'breaking',
          repo,
          null,
          `${repo} no longer defines a database`,
        ),
      both: (repo, a, b) => {
        if (a.engine !== b.engine)
          add(
            'engine-changed',
            'breaking',
            repo,
            null,
            `the engine changed from ${String(a.engine)} to ${String(b.engine)}`,
          );
        if (a.version !== b.version)
          add(
            'version-changed',
            'warning',
            repo,
            null,
            `the declared version changed from ${String(a.version)} to ${String(b.version)}`,
          );
        tableChanges(repo, a.tables as Json[], b.tables as Json[], add);
        objectChanges(repo, 'view', a.views as Json[], b.views as Json[], add);
        objectChanges(
          repo,
          'routine',
          a.routines as Json[],
          b.routines as Json[],
          add,
        );
        objectChanges(
          repo,
          'trigger',
          a.triggers as Json[],
          b.triggers as Json[],
          add,
        );
      },
    },
  );
  return sorted(out);
}

type Add = (
  id: string,
  level: Level,
  repo: string,
  object: string | null,
  text: string,
) => void;

function tableChanges(
  repo: string,
  before: Json[],
  after: Json[],
  add: Add,
): void {
  compare(keyed(before, named), keyed(after, named), {
    added: (name) =>
      add('table-added', 'info', repo, name, `table ${name} added`),
    removed: (name) =>
      add('table-removed', 'breaking', repo, name, `table ${name} removed`),
    both: (table, a, b) => {
      compare(
        keyed(a.columns as Json[], named),
        keyed(b.columns as Json[], named),
        {
          added: (col, c) => {
            const required =
              !c.nullable &&
              (c.default === null || c.default === undefined) &&
              !c.identity &&
              !c.computed;
            add(
              'column-added',
              required ? 'breaking' : 'info',
              repo,
              table,
              `column ${table}.${col} added (${columnText(c)})${required ? ': an insert that leaves it out fails' : ''}`,
            );
          },
          removed: (col) =>
            add(
              'column-removed',
              'breaking',
              repo,
              table,
              `column ${table}.${col} removed`,
            ),
          both: (col, x, y) => {
            if (!same(x.type, y.type)) {
              // Newly read from the source is no change to the column.
              const resolved = typeof x.type !== 'string';
              add(
                resolved ? 'column-type-resolved' : 'column-type-changed',
                resolved ? 'info' : 'breaking',
                repo,
                table,
                `column ${table}.${col} changed type from ${typeText(x.type)} to ${typeText(y.type)}`,
              );
            }
            if (x.nullable && !y.nullable)
              add(
                'column-became-not-null',
                'breaking',
                repo,
                table,
                `column ${table}.${col} no longer allows null`,
              );
            if (!x.nullable && y.nullable)
              add(
                'column-became-nullable',
                'warning',
                repo,
                table,
                `column ${table}.${col} now allows null: a reader may get null`,
              );
            for (const [k, id] of [
              ['default', 'column-default-changed'],
              ['identity', 'column-identity-changed'],
              ['computed', 'column-computed-changed'],
            ] as const)
              if (!same(x[k], y[k]))
                add(
                  id,
                  'warning',
                  repo,
                  table,
                  `column ${table}.${col} ${k} changed from ${String(x[k])} to ${String(y[k])}`,
                );
          },
        },
      );
      if (
        !same(
          withoutEvidence(a.primary_key as Json),
          withoutEvidence(b.primary_key as Json),
        )
      )
        add(
          'primary-key-changed',
          'breaking',
          repo,
          table,
          `the primary key of ${table} changed`,
        );
      for (const [list, what, addLevel, removeLevel] of [
        ['foreign_keys', 'foreign-key', 'warning', 'info'],
        ['unique', 'unique', 'warning', 'info'],
        ['checks', 'check', 'warning', 'info'],
        ['indexes', 'index', 'info', 'info'],
      ] as const) {
        const key = list === 'indexes' ? named : constraintKey;
        const strip = (xs: Json[]) => xs.map((x) => withoutEvidence(x) as Json);
        compare(
          keyed(strip(a[list] as Json[]), key),
          keyed(strip(b[list] as Json[]), key),
          {
            added: (_k, x) =>
              add(
                `${what}-added`,
                addLevel,
                repo,
                table,
                `${what.replace('-', ' ')} ${String(x.name ?? JSON.stringify(x.columns ?? x.expression))} added on ${table}${addLevel === 'warning' ? ': a write the old code made may be refused' : ''}`,
              ),
            removed: (_k, x) =>
              add(
                `${what}-removed`,
                removeLevel,
                repo,
                table,
                `${what.replace('-', ' ')} ${String(x.name ?? JSON.stringify(x.columns ?? x.expression))} removed from ${table}`,
              ),
            both: (_k, x, y) => {
              if (!same(x, y))
                add(
                  `${what}-changed`,
                  list === 'indexes'
                    ? 'info'
                    : list === 'checks'
                      ? 'warning'
                      : 'breaking',
                  repo,
                  table,
                  `${what.replace('-', ' ')} ${String(x.name)} on ${table} changed`,
                );
            },
          },
        );
      }
    },
  });
}

function objectChanges(
  repo: string,
  kind: 'view' | 'routine' | 'trigger',
  before: Json[],
  after: Json[],
  add: Add,
): void {
  const label = (x: Json) => (kind === 'routine' ? String(x.kind) : kind);
  compare(keyed(before, named), keyed(after, named), {
    added: (name, x) =>
      add(
        `${kind}-added`,
        kind === 'trigger' ? 'warning' : 'info',
        repo,
        name,
        `${label(x)} ${name} added${kind === 'trigger' ? ` on ${String(x.table)}: writes to it now run it` : ''}`,
      ),
    removed: (name, x) =>
      add(
        `${kind}-removed`,
        kind === 'trigger' ? 'warning' : 'breaking',
        repo,
        name,
        `${label(x)} ${name} removed`,
      ),
    both: (name, a, b) => {
      if (kind === 'view' && !same(a.columns, b.columns))
        add(
          'view-columns-changed',
          'breaking',
          repo,
          name,
          `the columns of view ${name} changed`,
        );
      if (kind === 'routine') {
        if (!same(a.parameters, b.parameters))
          add(
            'routine-parameters-changed',
            'breaking',
            repo,
            name,
            `the parameters of ${label(b)} ${name} changed`,
          );
        if (a.returns !== b.returns)
          add(
            'routine-returns-changed',
            'breaking',
            repo,
            name,
            `${label(b)} ${name} returned ${String(a.returns)} and now returns ${String(b.returns)}`,
          );
        if (a.kind !== b.kind)
          add(
            'routine-kind-changed',
            'breaking',
            repo,
            name,
            `${name} is now a ${String(b.kind)}, not a ${String(a.kind)}`,
          );
      }
      if (
        kind === 'trigger' &&
        !same([a.table, a.timing, a.events], [b.table, b.timing, b.events])
      )
        add(
          'trigger-changed',
          'warning',
          repo,
          name,
          `trigger ${name} now runs ${String(b.timing)} ${(b.events as string[]).join(', ')} on ${String(b.table)}`,
        );
      if (a.definition !== b.definition)
        add(
          `${kind}-definition-changed`,
          'warning',
          repo,
          name,
          `the definition of ${label(b)} ${name} changed`,
        );
    },
  });
}

/** Facts of a runtime.json service whose change breaks a rewrite that copied them. */
const BREAKING_FACTS = new Set([
  'database.engine',
  'database.driver',
  'database.sign_in',
  'auth.scheme',
  'auth.roles_claim',
  'tenancy',
]);

/** The changes from one runtime.json to the next. */
export function runtimeChanges(
  base: RuntimeContract,
  revision: RuntimeContract,
): KitChange[] {
  const out: KitChange[] = [];
  const add = (
    id: string,
    level: Level,
    repo: string,
    object: string | null,
    text: string,
  ) => out.push({ id, level, text, repo, object });
  const factChange = (
    repo: string,
    at: string,
    a: Json | undefined,
    b: Json | undefined,
  ) => {
    const av = a && 'value' in a ? a.value : undefined;
    const bv = b && 'value' in b ? b.value : undefined;
    if (same(av, bv)) return;
    if (av === undefined)
      add(
        'fact-resolved',
        'info',
        repo,
        at,
        `${at} is now read from the source: ${JSON.stringify(bv)}`,
      );
    else if (bv === undefined)
      add(
        'fact-unresolved',
        'warning',
        repo,
        at,
        `${at} is no longer read from the source (${String(b?.unresolved)}); it was ${JSON.stringify(av)}`,
      );
    else {
      const driverVersionOnly =
        at === 'database.driver' && (av as Json).name === (bv as Json).name;
      add(
        'fact-changed',
        BREAKING_FACTS.has(at) && !driverVersionOnly ? 'breaking' : 'warning',
        repo,
        at,
        `${at} changed from ${JSON.stringify(av)} to ${JSON.stringify(bv)}`,
      );
    }
  };
  const settingChanges = (
    repo: string,
    at: string,
    a: Json[] = [],
    b: Json[] = [],
  ) =>
    compare(keyed(a, named), keyed(b, named), {
      added: (name, s) =>
        add(
          'setting-added',
          'warning',
          repo,
          at,
          `${at} reads a new setting, ${name} (${String(s.purpose)}): a deployment must set it`,
        ),
      removed: (name) =>
        add(
          'setting-removed',
          'info',
          repo,
          at,
          `${at} no longer reads ${name}`,
        ),
      both: (name, x, y) => {
        if (x.purpose !== y.purpose)
          add(
            'setting-changed',
            'warning',
            repo,
            at,
            `${at} setting ${name} is now the ${String(y.purpose)}, not the ${String(x.purpose)}`,
          );
      },
    });
  compare(
    keyed(base.services, (s) => String(s.repo)),
    keyed(revision.services, (s) => String(s.repo)),
    {
      added: (repo) =>
        add('service-added', 'info', repo, null, `${repo} serves an API`),
      removed: (repo) =>
        add(
          'service-removed',
          'breaking',
          repo,
          null,
          `${repo} no longer serves an API`,
        ),
      both: (repo, a, b) => {
        const da = a.database as Json | null;
        const db = b.database as Json | null;
        if (!da && db) {
          add(
            'database-connection-added',
            'info',
            repo,
            'database',
            `${repo} now connects to a database`,
          );
          settingChanges(repo, 'database', [], db.settings as Json[]);
        } else if (da && !db)
          add(
            'database-connection-removed',
            'breaking',
            repo,
            'database',
            `${repo} no longer connects to a database`,
          );
        else if (da && db) {
          for (const k of ['engine', 'driver', 'sign_in', 'pooling'])
            factChange(repo, `database.${k}`, da[k] as Json, db[k] as Json);
          settingChanges(
            repo,
            'database',
            da.settings as Json[],
            db.settings as Json[],
          );
        }
        const aa = a.auth as Json;
        const ab = b.auth as Json;
        factChange(repo, 'auth.scheme', aa.scheme as Json, ab.scheme as Json);
        factChange(
          repo,
          'auth.roles_claim',
          aa.roles_claim as Json,
          ab.roles_claim as Json,
        );
        settingChanges(
          repo,
          'auth',
          aa.settings as Json[],
          ab.settings as Json[],
        );
        factChange(repo, 'tenancy', a.tenancy as Json, b.tenancy as Json);
      },
    },
  );
  return sorted(out);
}

/** Breaking first, then by repo, object, id and text, in code-unit order. */
function sorted(changes: KitChange[]): KitChange[] {
  const key = (c: KitChange) =>
    `${LEVEL_ORDER.indexOf(c.level)}\0${c.repo}\0${c.object ?? ''}\0${c.id}\0${c.text}`;
  return changes.sort((a, b) => byCodeUnit(key(a), key(b)));
}
