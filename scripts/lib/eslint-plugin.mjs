// The kit's own ESLint rules for the redesign app (D31), for what no
// published rule checks: a spec beside every unit, marble tests for code
// that uses RxJS streams, and reusable components that take their content
// from the caller. The app's lint block loads it as
// `@graph-rag-kit/nx/eslint-plugin` and gives each rule `root`, the app's
// folder, so paths read the same wherever ESLint runs.
//
// Plain Node, no dependencies: the rules read the file being linted and the
// files beside it.

import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, sep } from 'node:path';

const SPEC = /\.(spec|test)\.[cm]?[jt]sx?$/;

/** The path from the app's folder, with forward slashes. */
const fromRoot = (context, root) =>
  relative(root ?? context.cwd, context.physicalFilename)
    .split(sep)
    .join('/');

/** An inline template a processor split out of a file. */
const virtual = (context) => context.filename !== context.physicalFilename;

const ignored = (context, root, patterns = []) =>
  patterns.some((p) => new RegExp(p).test(fromRoot(context, root)));

const ROOT_OPTION = { root: { type: 'string' } };

/** Code without comments; strings are kept. */
export function withoutComments(text) {
  return text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
}

const stem = (file) => join(dirname(file), basename(file, extname(file)));
const specsOf = (file) =>
  ['.spec.ts', '.spec.tsx'].map((ext) => `${stem(file)}${ext}`);
const sourcesOf = (spec) => {
  const base = spec.replace(SPEC, '');
  return ['.ts', '.tsx', '.vue'].map((ext) => `${base}${ext}`);
};

/** Code that does something: a function, a class, or a component file. */
function hasBehaviour(program, filename) {
  if (filename.endsWith('.vue')) return true;
  let found = false;
  const visit = (node) => {
    if (found || !node || typeof node.type !== 'string') return;
    if (
      node.type === 'FunctionDeclaration' ||
      node.type === 'FunctionExpression' ||
      node.type === 'ArrowFunctionExpression' ||
      node.type === 'ClassDeclaration' ||
      node.type === 'ClassExpression'
    ) {
      found = true;
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'parent' || key === 'loc' || key === 'range') continue;
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object') visit(value);
    }
  };
  visit(program);
  return found;
}

/** A spec that tests: a test (not a todo) and an assertion. */
const tests = (text) =>
  /\b(it|test)(\.(only|each\b[^(]*))?\s*\(/.test(text) &&
  /\bexpect\s*[.(]/.test(text);

const specFile = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Every component, service, store or other file with behaviour has a spec beside it that tests it.',
    },
    schema: [
      {
        type: 'object',
        properties: {
          ...ROOT_OPTION,
          ignore: { type: 'array', items: { type: 'string' } },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      missing:
        '{{file}} has no spec beside it: write {{spec}} (D31: a spec per component, service and store).',
      empty:
        '{{file}} tests nothing: add a test that runs the unit and asserts with expect (D31).',
    },
  },
  create(context) {
    const [{ root, ignore } = {}] = context.options;
    return {
      Program(node) {
        const file = context.physicalFilename;
        if (virtual(context) || ignored(context, root, ignore)) return;
        if (SPEC.test(file)) {
          if (!tests(withoutComments(context.sourceCode.text)))
            context.report({
              node,
              loc: { line: 1, column: 0 },
              messageId: 'empty',
              data: { file: basename(file) },
            });
          return;
        }
        if (!hasBehaviour(node, file)) return;
        const specs = specsOf(file);
        if (specs.some((s) => existsSync(s))) return;
        context.report({
          node,
          loc: { line: 1, column: 0 },
          messageId: 'missing',
          data: {
            file: basename(file),
            spec: basename(specs[file.endsWith('.tsx') ? 1 : 0]),
          },
        });
      },
    };
  },
};

const STREAM_SOURCES =
  /^(rxjs(\/operators)?|@ngrx\/signals\/rxjs-interop|@angular\/core\/rxjs-interop)$/;
const NOT_STREAMS = new Set(['firstValueFrom', 'lastValueFrom', 'toSignal']);

/** The import and export-from statements of a module: [names, from, typeOnly]. */
function modules(text) {
  const code = withoutComments(text);
  const out = [];
  for (const m of code.matchAll(
    /\b(import|export)\s*(type\s+)?(\{[^}]*\}|\*(\s+as\s+\w+)?|\w+(\s*,\s*\{[^}]*\})?)\s*from\s*['"]([^'"]+)['"]/g,
  )) {
    const names = (m[3].match(/\{([^}]*)\}/)?.[1] ?? '')
      .split(',')
      .map((n) => n.trim())
      .filter((n) => n && !/^type\s/.test(n))
      .map((n) => n.split(/\s+as\s+/)[0].trim());
    out.push({
      exported: m[1] === 'export',
      names,
      star: m[3].startsWith('*'),
      from: m[6],
      typeOnly: !!m[2],
    });
  }
  return out;
}

/**
 * RxJS used as streams: anything imported from rxjs other than the
 * functions that turn an observable into a promise or a signal, rxMethod,
 * toObservable, also through one local module that re-exports it (a module
 * that only uses RxJS itself, such as a store, does not count).
 */
function usesStreams(file, depth = 0) {
  if (!existsSync(file)) return false;
  for (const m of modules(readFileSync(file, 'utf8'))) {
    // Through a local module, only what it re-exports counts.
    if (m.typeOnly || (depth > 0 && !m.exported)) continue;
    if (STREAM_SOURCES.test(m.from)) {
      if (m.star || m.names.some((n) => !NOT_STREAMS.has(n))) return true;
    } else if (depth === 0 && m.from.startsWith('.')) {
      const base = join(dirname(file), m.from);
      const local = ['', '.ts', '.tsx', '/index.ts'].map((e) => `${base}${e}`);
      if (local.some((f) => /\.tsx?$/.test(f) && usesStreams(f, 1)))
        return true;
    }
  }
  return false;
}

const marbleTests = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'A spec for code that uses RxJS streams tests them with marble diagrams (TestScheduler).',
    },
    schema: [
      {
        type: 'object',
        properties: { ...ROOT_OPTION },
        additionalProperties: false,
      },
    ],
    messages: {
      marbles:
        '{{source}} uses RxJS streams: test them with marble diagrams, `new TestScheduler(...)` from rxjs/testing (D31).',
    },
  },
  create(context) {
    return {
      Program(node) {
        const spec = context.physicalFilename;
        if (virtual(context) || !SPEC.test(spec)) return;
        const source = sourcesOf(spec).find((s) => existsSync(s));
        if (!source || !usesStreams(source)) return;
        const text = withoutComments(context.sourceCode.text);
        if (
          /from\s*['"]rxjs\/testing['"]/.test(text) &&
          /new\s+TestScheduler\s*\(/.test(text)
        )
          return;
        context.report({
          node,
          loc: { line: 1, column: 0 },
          messageId: 'marbles',
          data: { source: basename(source) },
        });
      },
    };
  },
};

const PROJECTION = {
  '.html': { pattern: /<ng-content\b/, how: '<ng-content>' },
  '.vue': { pattern: /<slot\b/, how: '<slot>' },
  '.tsx': { pattern: /\bchildren\b/, how: 'a children prop' },
};

const uiProjection = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'A reusable component in the ui folder takes its content from the caller (content projection).',
    },
    schema: [
      {
        type: 'object',
        properties: { ...ROOT_OPTION, folder: { type: 'string' } },
        additionalProperties: false,
      },
    ],
    messages: {
      projection:
        '{{file}} is a reusable component: take the content from the caller with {{how}}, and keep it generic (D31).',
    },
  },
  create(context) {
    const [{ root, folder = 'src/app/ui/' } = {}] = context.options;
    return {
      Program(node) {
        const file = context.physicalFilename;
        const rule = PROJECTION[extname(file)];
        if (
          !rule ||
          virtual(context) ||
          SPEC.test(file) ||
          !fromRoot(context, root).startsWith(folder)
        )
          return;
        if (rule.pattern.test(withoutComments(context.sourceCode.text))) return;
        context.report({
          node,
          loc: { line: 1, column: 0 },
          messageId: 'projection',
          data: { file: basename(file), how: rule.how },
        });
      },
    };
  },
};

export default {
  meta: { name: 'graph-rag-kit', version: '1' },
  rules: {
    'spec-file': specFile,
    'marble-tests': marbleTests,
    'ui-projection': uiProjection,
  },
};
