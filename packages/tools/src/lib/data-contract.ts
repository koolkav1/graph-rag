// Phase 8: the data and runtime contracts of a snapshot (D42, D43), written
// from the inventories' `database` and `runtime` sections, never by a model.
// data.json holds the database objects the repos define, each with its
// definition and what uses it; runtime.json holds how each backend connects,
// signs its callers in and keeps tenants apart, without secrets. Every
// element cites its source lines, which check-evidence re-reads.

import type { Citation } from './contracts.js';
import { jsonDifferences, linesHash, withoutShapes } from './shapes.js';
import type {
  DatabaseFacts,
  Fact,
  Inventory,
  RuntimeFacts,
  RuntimeSetting,
  SourceLines,
} from './types.js';

type Json = Record<string, unknown>;

const byName = <T extends { name: string }>(a: T, b: T) =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : 0;

/** db_objects types and the database lists that define them. */
const KINDS: Record<string, 'tables' | 'views' | 'routines' | 'triggers'> = {
  table: 'tables',
  view: 'views',
  procedure: 'routines',
  function: 'routines',
  trigger: 'triggers',
};

/** The kind db_objects gives a database object. */
function objectType(list: string, item: Json): string {
  if (list === 'routines') return String(item.kind);
  return list.slice(0, -1);
}

/** What a snapshot's inventory still lacks for the data and runtime contracts. */
export function dataGap(inv: Inventory): string | null {
  const serving = (inv.endpoints ?? []).length > 0;
  const defines = (inv.db_objects ?? []).length > 0;
  const missing = [
    (serving || defines) && !inv.database ? 'database' : null,
    serving && !inv.runtime ? 'runtime' : null,
  ].filter(Boolean);
  return missing.length
    ? `its inventory has no ${missing.join(' or ')} section`
    : null;
}

const SECRET_PATTERNS: [RegExp, string][] = [
  [
    /\b(password|pwd|secret|token|accountkey|sharedaccesskey|apikey)\s*=/i,
    'a credential assignment',
  ],
  [/-----BEGIN [A-Z ]+-----/, 'a key or certificate'],
  [/[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:[^/\s@]+@/i, 'a URL with a password'],
  [/^[A-Za-z0-9+/_-]{40,}={0,2}$/, 'a long encoded value'],
];

/** Every string in a value that looks like a secret, with where it is. A contract holds setting names, never their values (D43). */
export function secretProblems(value: unknown, at: string): string[] {
  const out: string[] = [];
  const walk = (v: unknown, path: string) => {
    if (typeof v === 'string') {
      // A commit id or a hash is hex: never a secret the source held.
      if (/^(sha256:)?[0-9a-f]+$/.test(v)) return;
      for (const [re, what] of SECRET_PATTERNS)
        if (re.test(v)) {
          out.push(
            `${path} looks like ${what}; record the setting's name, never its value`,
          );
          break;
        }
    } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
    else if (v && typeof v === 'object')
      for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
  };
  walk(value, at);
  return out;
}

/**
 * What the schema cannot say about `database` and `runtime`: names are
 * unique, the columns a key or index names are the table's, an index or
 * trigger is on a table or view of the repo, every view, routine and
 * trigger is in db_objects (which says what it reads, writes and executes)
 * and every db_objects entry is defined, and nothing looks like a secret.
 */
export function dataFactProblems(inv: Inventory): string[] {
  const problems: string[] = [];
  const db = inv.database;
  if (db) {
    const lists = ['tables', 'views', 'routines', 'triggers'] as const;
    if (db.engine === null) {
      if (
        db.evidence.length ||
        lists.some((l) => db[l].length) ||
        db.indexes.length
      )
        problems.push(
          'database: engine is null, so the repo defines no database object, but the section lists some',
        );
    } else if (!db.evidence.length)
      problems.push(`database: engine ${db.engine} cites no source`);
    const defined = new Map<string, string>();
    for (const list of lists)
      for (const item of db[list] as unknown as Json[]) {
        const name = String(item.name);
        if (defined.has(name))
          problems.push(`database: ${name} is defined twice`);
        defined.set(name, objectType(list, item));
      }
    const columns = new Map(
      db.tables.map((t) => [t.name, new Set(t.columns.map((c) => c.name))]),
    );
    for (const t of db.tables) {
      const cols = columns.get(t.name)!;
      if (cols.size !== t.columns.length)
        problems.push(`database: ${t.name} has a column twice`);
      const keyed = [
        ...(t.primary_key ? [['primary key', t.primary_key.columns]] : []),
        ...t.foreign_keys.map((k) => [
          `foreign key ${k.name ?? '(unnamed)'}`,
          k.columns,
        ]),
        ...t.unique.map((k) => [`unique ${k.name ?? '(unnamed)'}`, k.columns]),
      ] as [string, string[]][];
      for (const [what, cs] of keyed)
        for (const c of cs)
          if (!cols.has(c))
            problems.push(
              `database: ${t.name} ${what} names ${c}, which is not a column of it`,
            );
    }
    const seenIndex = new Set<string>();
    for (const i of db.indexes) {
      const key = `${i.table}\0${i.name}`;
      if (seenIndex.has(key))
        problems.push(
          `database: index ${i.name} on ${i.table} is defined twice`,
        );
      seenIndex.add(key);
      const cols = columns.get(i.table);
      if (!cols)
        problems.push(
          `database: index ${i.name} is on ${i.table}, which is not a table of this repo`,
        );
      else
        for (const c of [...i.columns, ...i.include])
          if (!cols.has(c))
            problems.push(
              `database: index ${i.name} names ${c}, which is not a column of ${i.table}`,
            );
    }
    for (const t of db.triggers) {
      const on = defined.get(t.table);
      if (on !== 'table' && on !== 'view')
        problems.push(
          `database: trigger ${t.name} is on ${t.table}, which is not a table or view of this repo`,
        );
    }
    const objects = new Map(
      (inv.db_objects ?? []).map((o) => [o.name, o.type]),
    );
    for (const [name, type] of defined)
      if (type !== 'table' && objects.get(name) !== type)
        problems.push(
          `database: ${type} ${name} is not a ${type} in db_objects, which says what it reads, writes and executes`,
        );
    for (const [name, type] of objects)
      if (KINDS[type] && defined.get(name) !== type)
        problems.push(`db_objects: ${type} ${name} is not defined in database`);
  } else if ((inv.db_objects ?? []).length && inv.runtime)
    problems.push(
      'db_objects lists objects, but the inventory has no database section',
    );
  if (inv.runtime) {
    problems.push(...secretProblems(inv.runtime, 'runtime'));
    const dup = (list: RuntimeSetting[], at: string) => {
      const seen = new Set<string>();
      for (const s of list) {
        if (seen.has(s.name)) problems.push(`${at}: ${s.name} is listed twice`);
        seen.add(s.name);
      }
    };
    if (inv.runtime.database)
      dup(inv.runtime.database.settings, 'runtime.database.settings');
    dup(inv.runtime.auth.settings, 'runtime.auth.settings');
  }
  if (db) problems.push(...secretProblems(db, 'database'));
  return problems;
}

/** Every citation of an inventory's database and runtime sections, with where it is. */
export function dataFactCitations(
  inv: Inventory,
): { at: string; lines: SourceLines }[] {
  const out: { at: string; lines: SourceLines }[] = [];
  const add = (at: string, x: unknown) => {
    const c = x as Partial<SourceLines> | null;
    if (c && typeof c.file === 'string')
      out.push({ at, lines: { file: c.file, lines: c.lines!, hash: c.hash! } });
  };
  const db = inv.database;
  if (db) {
    db.evidence.forEach((c, i) => add(`database.evidence[${i}]`, c));
    for (const t of db.tables) {
      add(`database ${t.name}`, t);
      t.columns.forEach((c) => add(`database ${t.name}.${c.name}`, c));
      add(`database ${t.name} primary key`, t.primary_key);
      for (const [what, list] of [
        ['foreign key', t.foreign_keys],
        ['unique', t.unique],
        ['check', t.checks],
      ] as const)
        list.forEach((k, i) =>
          add(`database ${t.name} ${what} ${k.name ?? i}`, k),
        );
    }
    for (const list of ['indexes', 'views', 'routines', 'triggers'] as const)
      for (const x of db[list]) add(`database ${x.name}`, x);
  }
  const rt = inv.runtime;
  if (rt) {
    const fact = (at: string, f: Fact<unknown>) => {
      if ('evidence' in f) f.evidence.forEach((c, i) => add(`${at}[${i}]`, c));
    };
    if (rt.database) {
      for (const k of ['engine', 'driver', 'sign_in', 'pooling'] as const)
        fact(`runtime.database.${k}`, rt.database[k]);
      for (const s of rt.database.settings)
        add(`runtime.database.settings ${s.name}`, s);
    }
    fact('runtime.auth.scheme', rt.auth.scheme);
    fact('runtime.auth.roles_claim', rt.auth.roles_claim);
    for (const s of rt.auth.settings) add(`runtime.auth.settings ${s.name}`, s);
    fact('runtime.tenancy', rt.tenancy);
  }
  return out;
}

/** The lines of a text a citation names, or why they are not in it. */
function citedLines(
  text: string,
  lines: unknown,
): { hash: string } | { problem: string } {
  const count = text.replace(/\r\n?/g, '\n').split('\n').length;
  if (
    !Array.isArray(lines) ||
    lines.length !== 2 ||
    !lines.every((n) => Number.isInteger(n) && n >= 1) ||
    lines[0] > lines[1] ||
    lines[1] > count
  )
    return { problem: `lines ${String(lines)} are not in it (${count} lines)` };
  return { hash: linesHash(text, lines as [number, number]) };
}

/**
 * Each citation of the database and runtime sections, re-read from the
 * source at the inventory's commit. These sections may be added after the
 * inventory is frozen (extract-data), so ci re-reads them, as for types.
 */
export function dataFactSourceProblems(
  inv: Inventory,
  read: (path: string) => string | null,
): string[] {
  const problems: string[] = [];
  for (const { at, lines: c } of dataFactCitations(inv)) {
    const text = read(c.file);
    if (text === null) {
      problems.push(
        `${inv.repo} ${at}: ${c.file} is not in ${inv.repo} at ${inv.commit.slice(0, 12)}`,
      );
      continue;
    }
    const where = citedLines(text, c.lines);
    if ('problem' in where)
      problems.push(`${inv.repo} ${at}: ${c.file}: ${where.problem}`);
    else if (where.hash !== c.hash)
      problems.push(
        `${inv.repo} ${at}: ${c.file}:${c.lines.join('-')} does not hash to ${c.hash}; the fact is not from this source`,
      );
  }
  return problems;
}

/** A database section in a stable order: objects by name; columns as declared. */
function sortDatabase(db: DatabaseFacts): DatabaseFacts {
  return {
    ...db,
    tables: [...db.tables].sort(byName),
    indexes: [...db.indexes].sort(
      (a, b) => byName({ name: a.table }, { name: b.table }) || byName(a, b),
    ),
    views: [...db.views].sort(byName),
    routines: [...db.routines].sort(byName),
    triggers: [...db.triggers].sort(byName),
  };
}

/**
 * The committed inventory with the fresh run's database and runtime
 * sections. Refuses when the fresh run differs from the committed one in
 * anything else, since a committed inventory is frozen once its snapshot
 * has work recorded.
 */
export function mergeDataFacts(
  committed: Inventory,
  fresh: Inventory,
): { inventory: Inventory } | { problems: string[] } {
  const missing = [
    fresh.database ? null : 'database',
    fresh.runtime || !(fresh.endpoints ?? []).length ? null : 'runtime',
  ].filter(Boolean);
  if (missing.length)
    return {
      problems: [
        `the extractor wrote no ${missing.join(' or ')} section; extend it as the build-extractor skill's "Database and runtime" section says`,
      ],
    };
  const differences = jsonDifferences(
    withoutShapes(committed),
    withoutShapes(fresh),
  );
  if (differences.length)
    return {
      problems: differences.map(
        (d) =>
          `${d} differs from the committed inventory; extract-data may only add database and runtime (fix the extractor so it gives the same facts as before)`,
      ),
    };
  // The extractor record stays the committed one, as with extract-types.
  const inventory = structuredClone(committed);
  inventory.database = sortDatabase(fresh.database!);
  if (fresh.runtime) inventory.runtime = fresh.runtime;
  else delete inventory.runtime;
  return { inventory };
}

// ---------------------------------------------------------------------------
// The contracts
// ---------------------------------------------------------------------------

/** What uses a database object: endpoints (by id) and other objects (by name). */
export interface UsedBy {
  endpoints: string[];
  objects: string[];
}

export interface DataContract {
  snapshot: string;
  description: string;
  commits: Record<string, string>;
  databases: Json[];
  unresolved: { name: string; used_by: UsedBy; reason: string }[];
}

export interface RuntimeContract {
  snapshot: string;
  description: string;
  commits: Record<string, string>;
  services: Json[];
}

/** Reads and cites the source at the snapshot's commits; null (and a recorded problem) when the lines are not there. */
export interface Citer {
  cite(repo: string, file: string, lines: [number, number]): Citation | null;
  text(repo: string, file: string): string | null;
}

const lfLines = (text: string, lines: [number, number]) =>
  text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .slice(lines[0] - 1, lines[1])
    .join('\n');

export const DATA_DESCRIPTION =
  'The database objects the repos define, written by kit-tools contracts from the inventories (database, db_objects, endpoints). Each object cites its source; a view, routine or trigger carries its definition, the cited lines as they are. used_by names the endpoints and objects that use it. An object something uses but no repo defines is in unresolved: it lives only in a database.';
export const RUNTIME_DESCRIPTION =
  'How each backend runs, written by kit-tools contracts from the inventories (runtime): its database connection, how callers sign in, and how tenants are kept apart. Settings are names, never values. A fact the source does not say is unresolved, with the reason.';

/**
 * The data and runtime contracts of a snapshot from its inventories.
 * Problems (a citation not in the source, an inventory whose hash is not
 * the source's) go to `problems`; the caller refuses to write.
 */
export function buildDataContracts(
  label: string,
  inventories: Inventory[],
  commitOf: (repo: string) => string,
  citer: Citer,
  problems: string[],
): { data: DataContract; runtime: RuntimeContract; unresolved: string[] } {
  const unresolved: string[] = [];
  const cite = (
    repo: string,
    c: SourceLines | Partial<SourceLines>,
    at: string,
  ) => {
    if (!c.file) return null;
    const got = citer.cite(repo, c.file, c.lines as [number, number]);
    if (got && got.hash !== c.hash) {
      problems.push(
        `${repo} ${at}: the inventory's hash of ${c.file}:${c.lines!.join('-')} is not the source's; run the extractor again`,
      );
      return null;
    }
    return got;
  };
  const evidence = (repo: string, c: Partial<SourceLines>, at: string) => {
    const got = cite(repo, c, at);
    return got ? [got] : [];
  };
  const own = (repo: string, c: Partial<SourceLines>, at: string): Json =>
    c.file ? { evidence: evidence(repo, c, at) } : {};
  const strip = <T extends object>(x: T): Json => {
    const { file: _f, lines: _l, hash: _h, ...rest } = x as Json;
    return rest;
  };

  // What uses each object, by name: endpoints through their db_objects,
  // objects through what db_objects says they read, write and execute.
  const usedBy = new Map<string, UsedBy>();
  const use = (name: string) => {
    let u = usedBy.get(name);
    if (!u) usedBy.set(name, (u = { endpoints: [], objects: [] }));
    return u;
  };
  const relations = new Map<
    string,
    { reads: string[]; writes: string[]; executes: string[] }
  >();
  for (const inv of inventories) {
    for (const e of inv.endpoints ?? [])
      for (const name of e.db_objects)
        use(name).endpoints.push(e.id ?? e.action_symbol);
    for (const o of inv.db_objects ?? []) {
      relations.set(`${inv.repo}\0${o.name}`, o);
      for (const name of [...o.reads, ...o.writes, ...o.executes])
        use(name).objects.push(o.name);
    }
  }
  const usedOf = (name: string): UsedBy => {
    const u = usedBy.get(name) ?? { endpoints: [], objects: [] };
    return {
      endpoints: [...new Set(u.endpoints)].sort(),
      objects: [...new Set(u.objects)].filter((o) => o !== name).sort(),
    };
  };
  const relationsOf = (repo: string, name: string) => {
    const r = relations.get(`${repo}\0${name}`);
    return {
      reads: [...(r?.reads ?? [])].sort(),
      writes: [...(r?.writes ?? [])].sort(),
      executes: [...(r?.executes ?? [])].sort(),
    };
  };
  const definition = (repo: string, x: SourceLines) => {
    const text = citer.text(repo, x.file);
    return text === null ? null : lfLines(text, x.lines);
  };

  const defined = new Set<string>();
  const databases: Json[] = [];
  for (const inv of [...inventories].sort((a, b) =>
    byName({ name: a.repo }, { name: b.repo }),
  )) {
    const db = inv.database;
    if (!db || db.engine === null) continue;
    const repo = inv.repo;
    const sorted = sortDatabase(db);
    const indexesOf = (table: string) =>
      sorted.indexes
        .filter((i) => i.table === table)
        .map((i) => {
          const { table: _t, ...rest } = strip(i);
          return { ...rest, evidence: evidence(repo, i, `index ${i.name}`) };
        });
    const tables = sorted.tables.map((t) => {
      defined.add(t.name);
      return {
        name: t.name,
        columns: t.columns.map((c) => ({
          ...strip(c),
          ...own(repo, c, `${t.name}.${c.name}`),
        })),
        primary_key: t.primary_key
          ? {
              ...strip(t.primary_key),
              ...own(repo, t.primary_key, `${t.name} primary key`),
            }
          : null,
        foreign_keys: t.foreign_keys.map((k) => ({
          ...strip(k),
          ...own(repo, k, `${t.name} foreign key`),
        })),
        unique: t.unique.map((k) => ({
          ...strip(k),
          ...own(repo, k, `${t.name} unique`),
        })),
        checks: t.checks.map((k) => ({
          ...strip(k),
          ...own(repo, k, `${t.name} check`),
        })),
        indexes: indexesOf(t.name),
        triggers: sorted.triggers
          .filter((g) => g.table === t.name)
          .map((g) => g.name),
        evidence: evidence(repo, t, t.name),
        used_by: usedOf(t.name),
      };
    });
    const views = sorted.views.map((v) => {
      defined.add(v.name);
      if (!Array.isArray(v.columns))
        unresolved.push(
          `data ${repo} ${v.name} columns: ${v.columns.unresolved}`,
        );
      const { writes: _w, ...rel } = relationsOf(repo, v.name);
      return {
        name: v.name,
        columns: v.columns,
        definition: definition(repo, v),
        ...rel,
        evidence: evidence(repo, v, v.name),
        used_by: usedOf(v.name),
      };
    });
    const routines = sorted.routines.map((r) => {
      defined.add(r.name);
      return {
        ...strip(r),
        definition: definition(repo, r),
        ...relationsOf(repo, r.name),
        evidence: evidence(repo, r, r.name),
        used_by: usedOf(r.name),
      };
    });
    const triggers = sorted.triggers.map((g) => {
      defined.add(g.name);
      return {
        ...strip(g),
        definition: definition(repo, g),
        ...relationsOf(repo, g.name),
        evidence: evidence(repo, g, g.name),
      };
    });
    databases.push({
      repo,
      engine: db.engine,
      version: db.version,
      evidence: db.evidence.flatMap((c, i) =>
        evidence(repo, c, `database.evidence[${i}]`),
      ),
      tables,
      views,
      routines,
      triggers,
    });
  }
  const missing = [...usedBy.keys()]
    .filter((name) => !defined.has(name))
    .sort()
    .map((name) => ({
      name,
      used_by: usedOf(name),
      reason:
        'no repo of the snapshot defines it; it is only in a database (kit-tools introspect-db, build step 6a, reads it from one)',
    }));
  for (const m of missing) unresolved.push(`data ${m.name}: ${m.reason}`);

  // Runtime: one entry per serving repo with a runtime section.
  const factOut = (repo: string, f: Fact<unknown>, at: string): Json => {
    if ('unresolved' in f) {
      unresolved.push(`runtime ${repo} ${at}: ${f.unresolved}`);
      return { unresolved: f.unresolved };
    }
    return {
      value: f.value,
      evidence: f.evidence.flatMap((c, i) =>
        evidence(repo, c, `runtime.${at}[${i}]`),
      ),
    };
  };
  const settings = (repo: string, list: RuntimeSetting[], at: string) =>
    [...list].sort(byName).map((s) => ({
      name: s.name,
      purpose: s.purpose,
      evidence: evidence(repo, s, `${at} ${s.name}`),
    }));
  const services: Json[] = [];
  for (const inv of [...inventories].sort((a, b) =>
    byName({ name: a.repo }, { name: b.repo }),
  )) {
    const rt: RuntimeFacts | undefined = inv.runtime;
    if (!rt || !(inv.endpoints ?? []).length) continue;
    const repo = inv.repo;
    services.push({
      repo,
      database: rt.database
        ? {
            engine: factOut(repo, rt.database.engine, 'database.engine'),
            driver: factOut(repo, rt.database.driver, 'database.driver'),
            sign_in: factOut(repo, rt.database.sign_in, 'database.sign_in'),
            settings: settings(
              repo,
              rt.database.settings,
              'runtime.database.settings',
            ),
            pooling: factOut(repo, rt.database.pooling, 'database.pooling'),
          }
        : null,
      auth: {
        scheme: factOut(repo, rt.auth.scheme, 'auth.scheme'),
        settings: settings(repo, rt.auth.settings, 'runtime.auth.settings'),
        roles_claim: factOut(repo, rt.auth.roles_claim, 'auth.roles_claim'),
      },
      tenancy: factOut(repo, rt.tenancy, 'tenancy'),
    });
  }
  const commits = Object.fromEntries(
    inventories
      .filter(
        (inv) =>
          (inv.database && inv.database.engine !== null) ||
          (inv.runtime && (inv.endpoints ?? []).length),
      )
      .map((inv) => [inv.repo, commitOf(inv.repo)])
      .sort(),
  );
  return {
    data: {
      snapshot: label,
      description: DATA_DESCRIPTION,
      commits,
      databases,
      unresolved: missing,
    },
    runtime: {
      snapshot: label,
      description: RUNTIME_DESCRIPTION,
      commits,
      services,
    },
    unresolved,
  };
}

/** Each citation of the committed data and runtime contracts, with where it is. */
export function dataContractCitations(
  data: unknown,
  runtime: unknown,
): { file: string; at: string; citation: Citation }[] {
  const out: { file: string; at: string; citation: Citation }[] = [];
  const walk = (file: string, v: unknown, at: string) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(file, x, `${at}[${i}]`));
    else if (v && typeof v === 'object')
      for (const [k, x] of Object.entries(v as Json)) {
        if (k === 'evidence' && Array.isArray(x))
          x.forEach((c, i) =>
            out.push({
              file,
              at: `${at}.evidence[${i}]`,
              citation: c as Citation,
            }),
          );
        else walk(file, x, at ? `${at}.${k}` : k);
      }
  };
  walk('data.json', data, '');
  walk('runtime.json', runtime, '');
  return out;
}

/** The elements of a contract that cite nothing: every object, column with its own lines, setting and resolved fact must cite (D42, D43). */
export function uncitedProblems(
  data: DataContract,
  runtime: RuntimeContract,
): string[] {
  const problems: string[] = [];
  const need = (x: Json | null | undefined, at: string) => {
    if (x && (!Array.isArray(x.evidence) || !x.evidence.length))
      problems.push(`${at} cites no source`);
  };
  for (const db of data.databases ?? []) {
    need(db, `data.json ${String(db.repo)} database`);
    for (const list of ['tables', 'views', 'routines', 'triggers'])
      for (const x of (db[list] as Json[] | undefined) ?? [])
        need(x, `data.json ${String(x.name)}`);
  }
  for (const s of runtime.services ?? []) {
    const repo = String(s.repo);
    const facts = (group: Json | null, at: string) => {
      if (!group) return;
      for (const [k, v] of Object.entries(group)) {
        if (k === 'settings')
          for (const st of v as Json[])
            need(st, `runtime.json ${repo} ${at}.settings ${String(st.name)}`);
        else if (v && typeof v === 'object' && !('unresolved' in (v as Json)))
          need(v as Json, `runtime.json ${repo} ${at}.${k}`);
      }
    };
    facts(s.database as Json | null, 'database');
    facts(s.auth as Json, 'auth');
    if (s.tenancy && !('unresolved' in (s.tenancy as Json)))
      need(s.tenancy as Json, `runtime.json ${repo} tenancy`);
  }
  return problems;
}
