// The redesign app's wiring (D30, D31, D33): Tailwind v4, the redesign theme,
// the token-only lint rules, the pinned versions and the build-time settings
// target. One source for the plugin's redesign-web generator, which writes
// it, and for kit-tools ci, which fails when it drifts. Everything else in
// apps/redesign-web is the team's (and, later, the conversion role's).
//
// Plain Node, no dependencies: the generator loads it from the installed
// kit, and kit-tools imports it at run time.

export const APP = 'apps/redesign-web';
export const E2E = 'apps/redesign-web-e2e';
export const PROJECT = 'redesign-web';

export const FRAMEWORKS = ['angular', 'react', 'next', 'vue'];

/** The official Nx plugin that generates each framework's app. */
export const NX_PLUGIN = {
  angular: '@nx/angular',
  react: '@nx/react',
  next: '@nx/next',
  vue: '@nx/vue',
};

/**
 * Pinned versions. A later kit release bumps them with packageJsonUpdates in
 * the plugin's migrations.json, so ci compares against the installed kit's.
 */
export const VERSIONS = {
  tailwindcss: '4.3.5',
  '@tailwindcss/postcss': '4.3.5',
  '@tailwindcss/vite': '4.3.5',
  postcss: '8.5.34',
  'eslint-plugin-better-tailwindcss': '4.11.0',
  '@ngrx/signals': '22.0.1',
  '@tanstack/react-query': '5.108.4',
  pinia: '4.1.0',
};

/** D32: the state management per framework; REDESIGN_STATE picks another option. */
export const STATES = {
  angular: {
    default: 'ngrx-signalstore',
    options: { 'ngrx-signalstore': ['@ngrx/signals'], none: [] },
  },
  react: {
    default: 'tanstack-query',
    options: { 'tanstack-query': ['@tanstack/react-query'], none: [] },
  },
  next: { default: 'server-components', options: { 'server-components': [] } },
  vue: { default: 'pinia', options: { pinia: ['pinia'], none: [] } },
};

/** The state option for a framework: the one asked for, else D32's default. */
export function stateFor(framework, asked) {
  const s = STATES[framework];
  if (!s)
    throw new Error(
      `unknown framework ${framework}; one of ${FRAMEWORKS.join(', ')}`,
    );
  const state = asked?.trim() || s.default;
  if (!(state in s.options))
    throw new Error(
      `REDESIGN_STATE ${state} is not an option for ${framework}; one of ${Object.keys(s.options).join(', ')}`,
    );
  return state;
}

const usesVite = (framework) => framework === 'react' || framework === 'vue';

/**
 * devDependencies the wiring needs (pinned; ci checks them), and
 * dependencies the state option needs (pinned at install only: the
 * framework's own upgrades move them, so ci leaves them alone).
 */
export function packages(framework, state) {
  const dev = ['tailwindcss', 'eslint-plugin-better-tailwindcss'];
  if (usesVite(framework)) dev.push('@tailwindcss/vite');
  else dev.push('@tailwindcss/postcss', 'postcss');
  const pick = (names) =>
    Object.fromEntries(names.sort().map((n) => [n, VERSIONS[n]]));
  return {
    devDependencies: pick(dev),
    dependencies: pick([...(STATES[framework]?.options[state] ?? [])]),
  };
}

/** The stylesheet the app loads, relative to the app. */
export const styleEntry = (framework) =>
  framework === 'next' ? 'src/app/global.css' : 'src/styles.css';

/** The settings module the redesign-env target writes, relative to the app; never committed. */
export const ENV_MODULE = 'src/redesign-env.ts';

/** Settings the app may read at build time; nothing else from the environment reaches the bundle. */
export const ENV_SETTINGS = {
  REDESIGN_SHOW_DISCLAIMER_BANNER: {
    key: 'showDisclaimerBanner',
    default: true,
  },
};

/**
 * Nx hashes a task before the redesign-env target it depends on has run, so
 * the settings are inputs of every task: an entry in the workspace's
 * sharedGlobals, which the default and production inputs include.
 */
export const ENV_INPUTS = Object.keys(ENV_SETTINGS).map((name) => ({
  env: name,
}));

/** nx.json with the settings as shared inputs. */
export function withEnvInputs(nxJson) {
  const out = structuredClone(nxJson);
  const named = (out.namedInputs ??= {});
  const shared = (named.sharedGlobals ??= []);
  for (const input of ENV_INPUTS)
    if (!shared.some((i) => i?.env === input.env)) shared.push(input);
  const def = (named.default ??= ['{projectRoot}/**/*']);
  if (!def.includes('sharedGlobals')) def.push('sharedGlobals');
  return out;
}

/** Problems with nx.json's shared inputs. */
function envInputProblems(nxJson) {
  const named = nxJson?.namedInputs ?? {};
  const shared = named.sharedGlobals ?? [];
  const missing = ENV_INPUTS.filter(
    (input) => !shared.some((i) => i?.env === input.env),
  ).map((i) => i.env);
  const problems = [];
  if (missing.length)
    problems.push(
      `nx.json: namedInputs.sharedGlobals lacks ${missing.map((m) => `{ "env": "${m}" }`).join(', ')}, so a changed setting would be served from the cache`,
    );
  if (!(named.default ?? []).includes('sharedGlobals'))
    problems.push(
      'nx.json: namedInputs.default does not include sharedGlobals',
    );
  return problems;
}

/** The first lines of the app's stylesheet. */
export function styleHeader(framework) {
  const up = framework === 'next' ? '../' : './';
  const root = framework === 'next' ? '../../../../' : '../../../';
  return [
    '/* graph-rag kit (D31, D33): Tailwind v4 with the redesign theme. Keep these imports first; kit-tools ci checks them. */',
    `@import 'tailwindcss' source('${up}');`,
    `@import '${up}redesign-base.css';`,
    `@import '${root}redesign/theme.css';`,
  ].join('\n');
}

/**
 * Kit-owned files inside the app, written whole. redesign-base.css makes the
 * theme the only source of colours (so the lint rule that rejects unknown
 * classes rejects Tailwind's default palette) and lets the browser's own
 * colours follow the light/dark choice.
 */
export function ownedFiles(framework) {
  const files = [
    {
      path: 'src/redesign-base.css',
      content: `/*
 * graph-rag kit (D31, D33). Do not edit: kit-tools ci checks this file.
 * Colours come only from redesign/theme.css: Tailwind's default palette is
 * removed, so a class like bg-blue-500 fails lint as unknown. The browser's
 * own colours follow the light/dark toggle, and the system setting when no
 * theme is chosen.
 */
@theme {
  --color-*: initial;
}

:root {
  color-scheme: light dark;
}

:root[data-theme='light'] {
  color-scheme: light;
}

:root[data-theme='dark'] {
  color-scheme: dark;
}
`,
    },
  ];
  if (framework === 'angular')
    files.push({
      path: '.postcssrc.json',
      content: `${JSON.stringify({ plugins: { '@tailwindcss/postcss': {} } }, null, 2)}\n`,
    });
  if (framework === 'next')
    files.push({
      path: 'postcss.config.mjs',
      content: `// graph-rag kit (D31). Do not edit: kit-tools ci checks this file.\nexport default {\n  plugins: {\n    '@tailwindcss/postcss': {},\n  },\n};\n`,
    });
  return files;
}

const LINT_FILES = {
  angular: ['**/*.ts', '**/*.html'],
  react: ['**/*.ts', '**/*.tsx'],
  next: ['**/*.ts', '**/*.tsx'],
  vue: ['**/*.ts', '**/*.vue'],
};

export const LINT_IMPORTS = [
  "import betterTailwindcss from 'eslint-plugin-better-tailwindcss';",
  "import { getDefaultSelectors } from 'eslint-plugin-better-tailwindcss/defaults';",
];
export const LINT_START =
  '// graph-rag kit: token-only Tailwind (D31). kit-tools ci checks this block; do not edit it.';
export const LINT_END = '// end of the graph-rag kit block';

/**
 * The API client (D36): the one folder of the redesign app that reaches the
 * backend, so the mock API and the real transport (REST or gRPC) swap
 * behind it without touching a screen. Relative to the app.
 */
export const API_CLIENT = 'src/app/api';
/** The app config that provides a transport (provideHttpClient, a gRPC transport); relative to the app. */
export const APP_CONFIG = 'src/app/app.config.ts';
/** D31's size limit per component: a component's class file and its template, each. */
export const MAX_LINES = 200;

/**
 * Imports that reach the backend, as no-restricted-imports regexes over the
 * import path: HTTP clients, gRPC runtimes, and generated gRPC stubs by the
 * file names their generators write (protoc-gen-es 2.17.0 and grpc-web
 * 2.1.1 `_pb`, which covers `_grpc_web_pb`; connect-es 1.7.0 `_connect`;
 * connect-query 2.3.1 `_connectquery`; grpc-web `ServiceClientPb`;
 * protobuf-ts 2.11.1 `.client`), plus whatever the API client generates
 * into its `generated` folder (protobuf-ts messages have no suffix).
 */
const TRANSPORT_IMPORTS = [
  {
    regex:
      '^(@angular/common/http|rxjs/ajax|rxjs/fetch|axios|ky|ofetch)(/.*)?$',
    message: 'An HTTP client',
  },
  {
    regex:
      '^(@connectrpc/[^/]+|@bufbuild/[^/]+|@protobuf-ts/[^/]+|grpc-web|google-protobuf)(/.*)?$',
    message: 'A gRPC transport',
  },
  {
    regex:
      '(_pb|_connect|_connectquery|ServiceClientPb|\\.client)(\\.d)?(\\.[cm]?[jt]s)?$|(^|/)api/generated(/|$)',
    message: 'Generated gRPC code',
  },
];

/** State libraries other than the chosen one (D32), as a no-restricted-imports regex. */
function stateImports(state) {
  return state === 'none'
    ? {
        regex: '^(@ngrx/(?!operators(/|$))|@ngxs/|@datorama/akita|@ngneat/elf)',
        message:
          'REDESIGN_STATE is none (D32): state lives in Angular signals and services.',
      }
    : {
        regex:
          '^(@ngrx/(?!signals(/|$)|operators(/|$))|@ngxs/|@datorama/akita|@ngneat/elf)',
        message: 'State is NgRx SignalStore, @ngrx/signals (D32).',
      };
}

/** Globals that reach the network without an import. */
const NETWORK_GLOBALS = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'];

const q = (s) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/** D31's Angular rules and the API client seam (D36), as config entries after the Tailwind one. */
function angularLintEntries(state) {
  const seam = `use the API client in ${API_CLIENT} (D36)`;
  const stateRule = stateImports(state);
  const restricted = (patterns) => [
    "      '@typescript-eslint/no-restricted-imports': [",
    "        'error',",
    '        {',
    '          patterns: [',
    ...patterns.map(
      (p) => `            { regex: ${q(p.regex)}, message: ${q(p.message)} },`,
    ),
    '          ],',
    '        },',
    '      ],',
  ];
  const sizeRule = `      'max-lines': ['error', { max: ${MAX_LINES}, skipBlankLines: true, skipComments: true }],`;
  return [
    '  // D31: the Angular rules lint can check, and the API client seam (D36).',
    '  // A comment in the code cannot turn a rule off.',
    '  {',
    "    files: ['**/*.ts', '**/*.html'],",
    '    linterOptions: { noInlineConfig: true },',
    '  },',
    '  {',
    "    files: ['**/*.ts'],",
    '    rules: {',
    "      '@angular-eslint/prefer-standalone': 'error',",
    "      '@angular-eslint/prefer-on-push-component-change-detection': 'error',",
    "      '@angular-eslint/prefer-signals': 'error',",
    "      '@angular-eslint/no-inputs-metadata-property': 'error',",
    "      '@typescript-eslint/no-explicit-any': 'error',",
    sizeRule,
    ...restricted([
      ...TRANSPORT_IMPORTS.map((t) => ({
        regex: t.regex,
        message: `${t.message}: ${seam}.`,
      })),
      stateRule,
    ]),
    "      'no-restricted-syntax': [",
    "        'error',",
    '        {',
    "          selector: 'ImportExpression:not([source.value=/^\\\\./])',",
    `          message: ${q('import() takes a relative path, so lint reads every package import (D31).')},`,
    '        },',
    '        {',
    `          selector: ${q(`ImportExpression[source.value=/(_pb|_connect|_connectquery|ServiceClientPb|\\.client)(\\.d)?(\\.[cm]?[jt]s)?$|api\\x2Fgenerated/]`)},`,
    `          message: ${q(`Generated gRPC code: ${seam}.`)},`,
    '        },',
    '      ],',
    "      'no-restricted-globals': [",
    "        'error',",
    ...NETWORK_GLOBALS.map(
      (name) =>
        `        { name: '${name}', message: ${q(`Network access: ${seam}.`)} },`,
    ),
    '      ],',
    "      'no-restricted-properties': [",
    "        'error',",
    ...['window', 'globalThis', 'self'].flatMap((object) =>
      NETWORK_GLOBALS.map(
        (property) =>
          `        { object: '${object}', property: '${property}', message: ${q(`Network access: ${seam}.`)} },`,
      ),
    ),
    `        { object: 'navigator', property: 'sendBeacon', message: ${q(`Network access: ${seam}.`)} },`,
    '      ],',
    '    },',
    '  },',
    '  {',
    "    files: ['**/*.html'],",
    '    rules: {',
    "      '@angular-eslint/template/prefer-control-flow': 'error',",
    "      '@angular-eslint/template/no-any': 'error',",
    sizeRule,
    '    },',
    '  },',
    '  // The API client and the app config that provides its transport.',
    '  {',
    `    files: ['${API_CLIENT}/**/*.ts', '${APP_CONFIG}'],`,
    '    rules: {',
    ...restricted([stateRule]),
    "      'no-restricted-syntax': 'off',",
    "      'no-restricted-globals': 'off',",
    "      'no-restricted-properties': 'off',",
    '    },',
    '  },',
    '  // Tests, and the API client that 5g generates from the inventory types.',
    '  {',
    `    files: ['**/*.spec.ts', '${API_CLIENT}/**/*.ts'],`,
    "    rules: { 'max-lines': 'off' },",
    '  },',
  ];
}

/** The ESLint flat-config entries, between their markers, as they sit in the config array. */
export function lintBlock(framework, state = STATES[framework]?.default) {
  const entry = styleEntry(framework);
  return [
    `  ${LINT_START}`,
    '  {',
    `    files: [${LINT_FILES[framework].map((f) => `'${f}'`).join(', ')}],`,
    "    plugins: { 'better-tailwindcss': betterTailwindcss },",
    '    settings: {',
    "      'better-tailwindcss': {",
    '        cwd: import.meta.dirname,',
    `        entryPoint: '${entry}',`,
    '        // Also the classes an active link gets (Angular, Vue), and the',
    '        // values of an object named classes (React).',
    '        selectors: [',
    '          ...getDefaultSelectors(),',
    "          { kind: 'attribute', name: '^routerLinkActive$', match: [{ type: 'strings' }] },",
    "          { kind: 'attribute', name: '^active-class$', match: [{ type: 'strings' }] },",
    "          { kind: 'variable', name: '^classes$', match: [{ type: 'objectValues' }] },",
    '        ],',
    '      },',
    '    },',
    '    rules: {',
    "      'better-tailwindcss/no-unknown-classes': 'error',",
    "      'better-tailwindcss/no-conflicting-classes': 'error',",
    "      'better-tailwindcss/no-duplicate-classes': 'error',",
    "      'better-tailwindcss/no-deprecated-classes': 'error',",
    "      'better-tailwindcss/no-restricted-classes': [",
    "        'error',",
    '        {',
    '          restrict: [',
    '            {',
    "              pattern: '^.*(\\\\[.*\\\\]|\\\\(.*\\\\)).*$',",
    "              message: 'Arbitrary values ([...] or (...)) are not allowed: use a theme token (D31).',",
    '            },',
    '          ],',
    '        },',
    '      ],',
    '    },',
    '  },',
    ...(framework === 'angular' ? angularLintEntries(state) : []),
    `  ${LINT_END}`,
  ].join('\n');
}

/** Code without comments, so a commented-out line never counts. Strings are kept. */
export function stripComments(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < text.length && text[j] !== c) j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === '/' && next === '*') {
      const j = text.indexOf('*/', i + 2);
      i = j === -1 ? text.length : j + 2;
    } else if (c === '/' && next === '/') {
      const j = text.indexOf('\n', i);
      i = j === -1 ? text.length : j;
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

/** Where the exported config array closes: its last `]`, followed only by `)`, `;` and an `export default` of it. */
function arrayClose(text) {
  for (
    let at = text.lastIndexOf(']');
    at !== -1;
    at = text.lastIndexOf(']', at - 1)
  )
    if (
      /^\s*\)?\s*;?\s*(export\s+default\s+[\w$]+\s*;?\s*)?$/.test(
        text.slice(at + 1),
      )
    )
      return at;
  return -1;
}

const addImports = (text, imports) => {
  let out = text;
  for (const line of imports) {
    if (canonical(stripComments(out)).includes(canonical(line))) continue;
    const found = [...out.matchAll(/^import [^\n]*;$/gm)];
    const at = found.length
      ? found.at(-1).index + found.at(-1)[0].length + 1
      : 0;
    out = `${out.slice(0, at)}${line}\n${out.slice(at)}`;
  }
  return out;
};

/** The ESLint config with the kit's block as the last entry of the exported array (put back when present). */
export function withLintBlock(text, framework, state) {
  let out = text;
  const start = out.indexOf(LINT_START);
  if (start !== -1) {
    const lineStart = out.lastIndexOf('\n', start) + 1;
    const end = out.indexOf(LINT_END, start);
    if (end === -1)
      throw new Error(
        `the ESLint config has "${LINT_START}" but not "${LINT_END}"`,
      );
    const lineEnd = out.indexOf('\n', end);
    out =
      out.slice(0, lineStart) + (lineEnd === -1 ? '' : out.slice(lineEnd + 1));
  }
  out = addImports(out, LINT_IMPORTS);
  const close = arrayClose(out);
  if (close === -1)
    throw new Error(
      'the ESLint config does not end with its exported array (export default [...], defineConfig([...]) or const x = [...]; export default x)',
    );
  const before = out.slice(0, close).replace(/,?\s*$/, ',');
  return `${before}\n${lintBlock(framework, state)}\n${out.slice(close)}`;
}

export const VITE_IMPORT = "import tailwindcss from '@tailwindcss/vite';";

/** The Vite config with the Tailwind plugin first in `plugins`, once. */
export function withVitePlugin(text) {
  let out = addImports(text, [VITE_IMPORT]);
  if (!vitePluginFirst(out)) {
    if (!/plugins:\s*\[/.test(out))
      throw new Error('the Vite config has no plugins array');
    out = out.replace(/tailwindcss\(\)\s*,?\s*/g, '');
    out = out.replace(/plugins:\s*\[\s*/, (m) => `${m}tailwindcss(), `);
  }
  return out;
}

const vitePluginFirst = (text) =>
  /plugins:\s*\[\s*tailwindcss\(\)/.test(stripComments(text)) &&
  (stripComments(text).match(/tailwindcss\(\)/g) ?? []).length === 1;

/** The stylesheet with the kit's header first, once. */
export function withStyleHeader(text, framework) {
  const header = styleHeader(framework);
  const lines = new Set(header.split('\n').map(canonical));
  const kept = text
    .split('\n')
    .filter((l) => !lines.has(canonical(l)))
    .join('\n')
    .replace(/^\s+/, '');
  return `${header}\n${kept ? `\n${kept}` : ''}`.replace(/\n*$/, '\n');
}

/** Targets that read the settings module, per framework: each depends on redesign-env. */
export const ENV_TARGETS = {
  angular: ['build', 'serve', 'serve-static', 'test'],
  react: [
    'build',
    'serve',
    'dev',
    'preview',
    'serve-static',
    'test',
    'typecheck',
  ],
  vue: [
    'build',
    'serve',
    'dev',
    'preview',
    'serve-static',
    'test',
    'typecheck',
  ],
  next: ['build', 'dev', 'start', 'serve-static', 'test'],
};

/**
 * What Nx 24's plugins infer as a target's dependsOn. Setting dependsOn in
 * project.json replaces the inferred list, so the generator starts from it.
 */
export function inferredDependsOn(target) {
  if (target === 'build') return ['^build'];
  if (target === 'preview' || target === 'start' || target === 'serve-static')
    return ['build'];
  return [];
}

export const ENV_TARGET = {
  command: `npx --no kit-tools redesign-env --out ${APP}/${ENV_MODULE}`,
  cache: false,
};

/**
 * Text as a formatter cannot change it: no whitespace, one quote style, no
 * trailing commas. A team that runs Prettier over the app keeps its wiring.
 */
export function canonical(text) {
  return text
    .replace(/\s+/g, '')
    .replace(/"/g, "'")
    .replace(/,(?=[}\]])/g, '');
}

/**
 * Problems with the wiring of an installed app, as kit-tools ci reports them.
 * `read(rel)` gives a repo file's text or null.
 */
export function wiringProblems({ framework, state, read }) {
  const problems = [];
  const at = (rel) => `${APP}/${rel}`;
  const fix =
    'a person puts it back with npx nx g @graph-rag-kit/nx:redesign-web';
  if (!FRAMEWORKS.includes(framework))
    return [
      `kit-install.json records redesign-web framework ${framework}, not one of ${FRAMEWORKS.join(', ')}`,
    ];
  if (!(state in STATES[framework].options))
    problems.push(
      `kit-install.json records redesign-web state ${state}, not one of ${Object.keys(STATES[framework].options).join(', ')} for ${framework}`,
    );
  for (const f of ownedFiles(framework)) {
    const text = read(at(f.path));
    if (text === null) problems.push(`${at(f.path)} is missing; ${fix}`);
    else if (canonical(text) !== canonical(f.content))
      problems.push(`${at(f.path)} differs from the kit's; ${fix}`);
  }
  const style = read(at(styleEntry(framework)));
  if (style === null)
    problems.push(`${at(styleEntry(framework))} is missing; ${fix}`);
  else {
    const code = canonical(stripComments(style));
    const header = canonical(stripComments(styleHeader(framework)));
    if (!code.startsWith(header))
      problems.push(
        `${at(styleEntry(framework))} does not start with the kit's Tailwind and theme imports; ${fix}`,
      );
    // Colours come only from the theme: nothing after the header may add
    // theme values or import Tailwind again (its full theme has the palette).
    else if (/@theme|--color-|tailwindcss/.test(code.slice(header.length)))
      problems.push(
        `${at(styleEntry(framework))} adds theme values or imports Tailwind again after the kit's imports; colours come only from redesign/theme.css (D31, D33)`,
      );
  }
  const lint = read(at('eslint.config.mjs'));
  if (lint === null)
    problems.push(`${at('eslint.config.mjs')} is missing; ${fix}`);
  else {
    // Read without comments, and the kit's block must be the last entry,
    // so a later entry cannot turn its rules off.
    const code = canonical(stripComments(lint));
    const block = `${canonical(stripComments(lintBlock(framework, state))).replace(/,$/, '')}]`;
    if (
      LINT_IMPORTS.some((line) => !code.includes(canonical(line))) ||
      !code.includes(block)
    )
      problems.push(
        `${at('eslint.config.mjs')} lacks the kit's ${framework === 'angular' ? 'lint block (token-only Tailwind, the Angular rules and the API client seam)' : 'token-only Tailwind block'} as the last entry of its config, or it was edited; ${fix}`,
      );
  }
  if (usesVite(framework)) {
    const vite = read(at('vite.config.mts')) ?? read(at('vite.config.ts'));
    if (vite === null)
      problems.push(`${at('vite.config.mts')} is missing; ${fix}`);
    else if (
      !canonical(stripComments(vite)).includes(canonical(VITE_IMPORT)) ||
      !vitePluginFirst(vite)
    )
      problems.push(
        `${at('vite.config.mts')} does not load @tailwindcss/vite first; ${fix}`,
      );
  }
  const project = read(at('project.json'));
  if (project === null)
    problems.push(`${at('project.json')} is missing; ${fix}`);
  else {
    let targets = {};
    try {
      targets = JSON.parse(project).targets ?? {};
    } catch {
      problems.push(`${at('project.json')} is not JSON`);
    }
    if (targets['redesign-env']?.command !== ENV_TARGET.command)
      problems.push(
        `${at('project.json')}: the redesign-env target is missing or changed; ${fix}`,
      );
    for (const name of ENV_TARGETS[framework])
      if (!targets[name]?.dependsOn?.includes('redesign-env'))
        problems.push(
          `${at('project.json')}: target ${name} does not depend on redesign-env, so it can run on stale settings; ${fix}`,
        );
  }
  const nxText = read('nx.json');
  if (nxText === null) problems.push('nx.json is missing');
  else
    try {
      problems.push(
        ...envInputProblems(JSON.parse(nxText)).map((p) => `${p}; ${fix}`),
      );
    } catch {
      problems.push('nx.json is not JSON');
    }
  const ignore = read('.gitignore') ?? '';
  if (
    !ignore
      .split('\n')
      .map((l) => l.trim())
      .includes(`${APP}/${ENV_MODULE}`)
  )
    problems.push(`.gitignore does not ignore ${APP}/${ENV_MODULE}; ${fix}`);
  const pkgText = read('package.json');
  if (pkgText !== null) {
    let pkg = {};
    try {
      pkg = JSON.parse(pkgText);
    } catch {
      problems.push('package.json is not JSON');
    }
    const want = {
      devDependencies: packages(framework, state).devDependencies,
    };
    for (const [kind, deps] of Object.entries(want))
      for (const [name, version] of Object.entries(deps)) {
        const have = pkg.devDependencies?.[name] ?? pkg.dependencies?.[name];
        if (have !== version)
          problems.push(
            `package.json has ${name} ${have ?? '(missing)'}, the kit pins ${version} (${kind}); a person runs npx nx migrate --run-migrations after upgrading the kit, or npx nx g @graph-rag-kit/nx:redesign-web`,
          );
      }
  }
  return problems;
}

/** The settings module's text for the given environment; throws on a value it cannot read. */
export function envModule(env) {
  const lines = [];
  for (const [name, s] of Object.entries(ENV_SETTINGS)) {
    const raw = env[name]?.trim();
    let value = s.default;
    if (raw) {
      if (raw !== 'true' && raw !== 'false')
        throw new Error(
          `${name} must be true or false, not ${JSON.stringify(raw)}`,
        );
      value = raw === 'true';
    }
    lines.push(`  ${s.key}: ${JSON.stringify(value)},`);
  }
  return [
    '// Written by kit-tools redesign-env from the REDESIGN_* settings (the',
    '// environment, then .env) before every build, serve and test. Not committed.',
    'export const redesignEnv = {',
    ...lines,
    '} as const;',
    '',
  ].join('\n');
}
