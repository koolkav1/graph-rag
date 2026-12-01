// The kit's own ESLint rules for the redesign app (D31), for what no
// published rule checks: a spec beside every unit, marble tests for code
// that uses RxJS streams, and reusable components that take their content
// from the caller. The app's lint block loads it as
// `@graph-rag-kit/nx/eslint-plugin`.
//
// Plain Node, no dependencies: the rules read the file being linted and the
// file beside it.

import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, sep } from 'node:path';

const SPEC = /\.spec\.[cm]?[jt]sx?$/;

/** The path from the lint root, with forward slashes. */
const fromRoot = (context) =>
  relative(context.cwd, context.filename).split(sep).join('/');

/** An inline template the Angular processor split out of a .ts file. */
const virtual = (context) => /\.[cm]?tsx?[\\/]/.test(context.filename);

const ignored = (context, patterns = []) =>
  patterns.some((p) => new RegExp(p).test(fromRoot(context)));

/** The source file a spec tests, and the specs a source file may have. */
const stem = (file) => {
  const ext = extname(file);
  return join(dirname(file), basename(file, ext));
};
const specsOf = (file) => {
  const base = stem(file);
  return ['.spec.ts', '.spec.tsx'].map((ext) => `${base}${ext}`);
};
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

const specFile = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Every component, service, store or other file with behaviour has a spec beside it.',
    },
    schema: [
      {
        type: 'object',
        properties: { ignore: { type: 'array', items: { type: 'string' } } },
        additionalProperties: false,
      },
    ],
    messages: {
      missing:
        '{{file}} has no spec beside it: write {{spec}} (D31: a spec per component, service and store).',
    },
  },
  create(context) {
    const [{ ignore } = {}] = context.options;
    return {
      Program(node) {
        const file = context.filename;
        if (virtual(context) || SPEC.test(file) || ignored(context, ignore))
          return;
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

/**
 * RxJS used as streams: anything imported from rxjs other than the two
 * functions that turn an observable into a promise, or rxMethod.
 */
function usesStreams(text) {
  for (const m of text.matchAll(
    /import\s+(type\s+)?\{([^}]*)\}\s*from\s*['"](rxjs(?:\/operators)?|@ngrx\/signals\/rxjs-interop)['"]/g,
  )) {
    if (m[1]) continue;
    // Type-only names (`type Observable`) are not streams.
    const names = m[2]
      .split(',')
      .map((n) => n.trim())
      .filter((n) => n && !/^type\s/.test(n));
    if (names.some((n) => !['firstValueFrom', 'lastValueFrom'].includes(n)))
      return true;
  }
  return /import\s+\*\s+as\s+\w+\s+from\s*['"]rxjs(\/operators)?['"]/.test(
    text,
  );
}

const marbleTests = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'A spec for code that uses RxJS streams tests them with marble diagrams (TestScheduler).',
    },
    schema: [],
    messages: {
      marbles:
        '{{source}} uses RxJS streams: test them with marble diagrams, `new TestScheduler(...)` from rxjs/testing (D31).',
    },
  },
  create(context) {
    return {
      Program(node) {
        const spec = context.filename;
        if (!SPEC.test(spec)) return;
        const source = sourcesOf(spec).find((s) => existsSync(s));
        if (!source || !usesStreams(readFileSync(source, 'utf8'))) return;
        const text = context.sourceCode.text;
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
        properties: { folder: { type: 'string' } },
        additionalProperties: false,
      },
    ],
    messages: {
      projection:
        '{{file}} is a reusable component: take the content from the caller with {{how}}, and keep it generic (D31).',
    },
  },
  create(context) {
    const [{ folder = 'src/app/ui/' } = {}] = context.options;
    return {
      Program(node) {
        const file = context.filename;
        const rule = PROJECTION[extname(file)];
        if (
          !rule ||
          virtual(context) ||
          SPEC.test(file) ||
          !fromRoot(context).startsWith(folder)
        )
          return;
        if (rule.pattern.test(context.sourceCode.text)) return;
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
