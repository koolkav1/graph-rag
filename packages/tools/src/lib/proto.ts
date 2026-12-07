// The .proto files of a gRPC service's contract (Phase 8). A gRPC service's
// contract is its .proto, copied as it is at the snapshot's commit: the
// files that declare a service the inventory has GRPC endpoints of, and the
// files of the same repo they import. This reads only what that needs from a
// .proto: its package, imports, services and rpcs. buf compiles the copies
// when the contract changelog compares two snapshots.

/** What one .proto declares that the contract needs. */
export interface ProtoFacts {
  package: string | null;
  imports: string[];
  services: { name: string; rpcs: string[] }[];
}

/** The text without comments; strings are kept, so a `//` inside one is not a comment. */
export function stripProtoComments(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    const next = text[i + 1];
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < text.length && text[j] !== c && text[j] !== '\n')
        j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      // Keep line breaks, so nothing after the comment joins a line it was not on.
      const body = end < 0 ? text.slice(i) : text.slice(i, end + 2);
      out += body.replace(/[^\n]/g, ' ');
      i = end < 0 ? text.length : end + 2;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

const IDENT = '[A-Za-z_][A-Za-z0-9_]*';

/** The text with every string's contents blanked (quotes kept), so a brace or keyword inside one is not read as code. */
function blankStrings(text: string): string {
  return text.replace(
    /(["'])((?:\\.|(?!\1)[^\\\n])*)\1/g,
    (_m, q: string, body: string) => `${q}${' '.repeat(body.length)}${q}`,
  );
}

/** The block of braces that starts at `open` (the index of its `{`), without the braces. */
function block(text: string, open: number): string {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(open + 1, i);
  }
  return text.slice(open + 1);
}

/** Package, imports, services and rpcs of a .proto file. */
export function parseProto(source: string): ProtoFacts {
  const withStrings = stripProtoComments(source);
  // Names and braces are read where strings say nothing; imports are strings.
  const text = blankStrings(withStrings);
  const pkg = text.match(
    new RegExp(`(?:^|[;}\\s])package\\s+(${IDENT}(?:\\.${IDENT})*)\\s*;`),
  );
  // An import is found in the blanked text, so one inside a string is not
  // one; its path is read at the same place in the text with strings.
  const imports = [
    ...text.matchAll(
      /(?:^|[;}\s])import\s+(?:public\s+|weak\s+)?(["'])( +)\1\s*;/g,
    ),
  ].map((m) => {
    const start = m.index! + m[0].indexOf(m[1]!) + 1;
    return withStrings.slice(start, start + m[2]!.length);
  });
  const services: ProtoFacts['services'] = [];
  const serviceRe = new RegExp(
    `(?:^|[;}\\s])service\\s+(${IDENT})\\s*\\{`,
    'g',
  );
  for (const m of text.matchAll(serviceRe)) {
    const body = block(text, m.index! + m[0].length - 1);
    const rpcs = [
      ...body.matchAll(
        new RegExp(`(?:^|[;}\\s])rpc\\s+(${IDENT})\\s*\\(`, 'g'),
      ),
    ].map((r) => r[1]!);
    services.push({ name: m[1]!, rpcs });
  }
  return { package: pkg ? pkg[1]! : null, imports, services };
}

/** A service's full name, as a GRPC endpoint's route starts: `<package>.<Service>`, or `<Service>` with no package. */
export const serviceFullName = (facts: ProtoFacts, service: string) =>
  facts.package ? `${facts.package}.${service}` : service;

/** Imports protoc and buf provide themselves (the well-known types), never in a repo. */
export const isWellKnownImport = (path: string) =>
  path.startsWith('google/protobuf/');

export interface ProtoSelection {
  /** Repo paths of the files to copy, sorted. */
  files: string[];
  /** The folder imports are written from (`` for the repo's root, else ending in `/`). */
  root: string;
  /** Full service name (`pkg.Service`) to the file that declares it, for every service of the selected files. */
  services: Map<string, { file: string; rpcs: string[] }>;
  problems: string[];
}

/**
 * The files to copy for the GRPC routes a repo serves: each file that
 * declares one of their services, and the repo's files those import, all
 * the way down. `read` gives a repo file's text at the snapshot's commit.
 */
export function selectProtoFiles(
  repo: string,
  protoPaths: string[],
  read: (path: string) => string | null,
  routes: string[],
): ProtoSelection {
  const problems: string[] = [];
  const facts = new Map<string, ProtoFacts>();
  const factsOf = (path: string): ProtoFacts | null => {
    if (!facts.has(path)) {
      const text = read(path);
      if (text === null) return null;
      facts.set(path, parseProto(text));
    }
    return facts.get(path)!;
  };
  const declaring = new Map<string, string[]>();
  for (const path of protoPaths) {
    const f = factsOf(path);
    for (const s of f?.services ?? []) {
      const full = serviceFullName(f!, s.name);
      declaring.set(full, [...(declaring.get(full) ?? []), path]);
    }
  }
  const served = [
    ...new Set(routes.map((r) => r.slice(0, r.lastIndexOf('/')))),
  ].sort();
  const start = new Set<string>();
  for (const service of served) {
    const files = declaring.get(service) ?? [];
    if (!files.length)
      problems.push(
        `${repo}: no .proto at the snapshot's commit declares the service ${service}, which its GRPC endpoints name`,
      );
    else if (files.length > 1)
      problems.push(
        `${repo}: the service ${service} is declared in more than one .proto (${files.join(', ')})`,
      );
    else start.add(files[0]!);
  }
  const roots = new Set<string>();
  const selected = new Set<string>();
  const queue = [...start];
  while (queue.length) {
    const path = queue.shift()!;
    if (selected.has(path)) continue;
    selected.add(path);
    for (const imp of factsOf(path)?.imports ?? []) {
      const matches = protoPaths.filter(
        (p) => p === imp || p.endsWith(`/${imp}`),
      );
      if (matches.length === 1) {
        roots.add(matches[0]!.slice(0, matches[0]!.length - imp.length));
        queue.push(matches[0]!);
      } else if (matches.length > 1)
        problems.push(
          `${repo}: ${path} imports ${imp}, which more than one .proto in the repo could be (${matches.join(', ')})`,
        );
      else if (!isWellKnownImport(imp))
        problems.push(
          `${repo}: ${path} imports ${imp}, which is not in the repo at the snapshot's commit`,
        );
    }
  }
  // No file imports another of the repo: the root is where the package's
  // folders start (proto/invoicing/v1/ for package invoicing.v1), so it does
  // not move when a later snapshot adds an import.
  if (!roots.size) {
    const fromPackage = new Set<string>();
    for (const path of selected) {
      const pkg = factsOf(path)?.package;
      const dir = path.includes('/')
        ? path.slice(0, path.lastIndexOf('/') + 1)
        : '';
      const tail = pkg ? `${pkg.replace(/\./g, '/')}/` : null;
      fromPackage.add(
        tail && dir.endsWith(tail)
          ? dir.slice(0, dir.length - tail.length)
          : '',
      );
    }
    if (fromPackage.size === 1) roots.add([...fromPackage][0]!);
  }
  if (roots.size > 1)
    problems.push(
      `${repo}: the .proto imports are written from more than one folder (${[...roots].map((r) => r || '(repo root)').join(', ')}); the contract copies one tree`,
    );
  const root = roots.size === 1 ? [...roots][0]! : '';
  for (const path of selected)
    if (!path.startsWith(root))
      problems.push(
        `${repo}: ${path} is outside ${root}, the folder its imports are written from`,
      );
  const services = new Map<string, { file: string; rpcs: string[] }>();
  for (const path of [...selected].sort()) {
    const f = factsOf(path)!;
    for (const s of f.services)
      services.set(serviceFullName(f, s.name), { file: path, rpcs: s.rpcs });
  }
  return { files: [...selected].sort(), root, services, problems };
}
