// The redesign app's wiring (D30, D31, D33): Tailwind v4, the redesign theme,
// the lint block (token-only Tailwind; D31's code rules and
// the API client seam), the pinned versions and the build-time settings
// target. One source for the plugin's redesign-web generator, which writes
// it, and for kit-tools ci, which fails when it drifts. Everything else in
// apps/redesign-web is the team's (and, later, the conversion role's).
//
// Plain Node, no dependencies: the generator loads it from the installed
// kit, and kit-tools imports it at run time.

import {
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PREVIEW_DIR } from './chat-preview.mjs';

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
  '@angular-architects/ngrx-toolkit': '22.0.0',
  '@tanstack/react-query': '5.108.4',
  rxjs: '7.8.2',
  pinia: '4.1.0',
};

/** D32: the state management per framework; REDESIGN_STATE picks another option. */
export const STATES = {
  angular: {
    default: 'ngrx-signalstore',
    options: {
      'ngrx-signalstore': ['@ngrx/signals', '@angular-architects/ngrx-toolkit'],
      none: [],
    },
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
    // React may use RxJS for streams (D32); Angular has it from Nx.
    dependencies: pick([
      ...(STATES[framework]?.options[state] ?? []),
      ...(framework === 'react' ? ['rxjs'] : []),
    ]),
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
  // D36: empty, the API client is the mock; else the backend's base URL
  // (http or https, or a path on the app's own origin).
  REDESIGN_API_URL: {
    key: 'apiUrl',
    default: '',
  },
  // D36: true serves /preview/chat/<key>, the Phase 5.5 chat designs; else
  // the build leaves the preview's pages out (in Next.js they answer 404).
  REDESIGN_PREVIEW_CHAT: {
    key: 'previewChat',
    default: false,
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
/** The kit's version is an input too: a kit release can change what its lint rules find. */
export const KIT_INPUT = { externalDependencies: ['@graph-rag-kit/nx'] };
const sameInput = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** nx.json with the settings as shared inputs. */
export function withEnvInputs(nxJson) {
  const out = structuredClone(nxJson);
  const named = (out.namedInputs ??= {});
  const shared = (named.sharedGlobals ??= []);
  for (const input of [...ENV_INPUTS, KIT_INPUT])
    if (!shared.some((i) => sameInput(i, input))) shared.push(input);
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
  if (!shared.some((i) => sameInput(i, KIT_INPUT)))
    problems.push(
      `nx.json: namedInputs.sharedGlobals lacks ${JSON.stringify(KIT_INPUT)}, so lint would replay results from before a kit upgrade`,
    );
  // Nx infers lint as `eslint .` in the app; defaults could lint less.
  for (const name of ['lint', '@nx/eslint:lint']) {
    const target = nxJson?.targetDefaults?.[name] ?? {};
    if (
      ['options', 'configurations', 'command', 'executor'].some(
        (k) => k in target,
      )
    )
      problems.push(
        `nx.json: targetDefaults.${name} changes how lint runs, so lint could read less than the whole app (D31)`,
      );
  }
  // The gates' results come from this machine: a remote cache could hand
  // back another run's success (D31, D36).
  for (const key of [
    'nxCloudId',
    'nxCloudUrl',
    'nxCloudAccessToken',
    'nxCloudEncryptionKey',
    'tasksRunnerOptions',
  ])
    if (nxJson && key in nxJson)
      problems.push(
        `nx.json: ${key} is set, so lint, tests and builds could be answered from a remote cache; a person removes it (the kit's workspaces do not use Nx Cloud)`,
      );
  for (const name of [
    'test',
    'build',
    'e2e',
    '@nx/playwright:playwright',
    '@nx/vite:test',
  ])
    if (
      nxJson?.targetDefaults?.[name] &&
      'command' in nxJson.targetDefaults[name]
    )
      problems.push(
        `nx.json: targetDefaults.${name} runs a command of its own, so the app's gates might not run (D31)`,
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
export function ownedFiles(framework, state = STATES[framework]?.default) {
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
  if (framework === 'angular' && state === 'ngrx-signalstore')
    files.push(
      {
        path: DEVTOOLS.dev,
        content: `// graph-rag kit (D32). Do not edit: kit-tools ci checks this file.
// Stores connect to the Redux DevTools with withDevtools('<store name>')
// from here. Production builds replace this file with devtools.prod.ts.
export { withDevtools } from '@angular-architects/ngrx-toolkit';
`,
      },
      {
        path: DEVTOOLS.prod,
        content: `// graph-rag kit (D32). Do not edit: kit-tools ci checks this file.
// The production build's stand-in for devtools.ts: the DevTools are not
// connected, and their code is not in the bundle.
export { withDevToolsStub as withDevtools } from '@angular-architects/ngrx-toolkit';
`,
      },
    );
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
  "import graphRagKit from '@graph-rag-kit/nx/eslint-plugin';",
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
/** The .prettierignore line that keeps formatters off the generated API client (D36). */
export const PRETTIER_IGNORED = `${APP}/${API_CLIENT}/`;
/** All the lines: the client, Next.js's mock-api route and the e2e helper, which api-client writes too, and the chat designs preview, which chat-preview writes (D36). */
export const PRETTIER_IGNORED_ALL = [
  PRETTIER_IGNORED,
  `${APP}/src/app/mock-api/`,
  `${E2E}/src/support/mock-api.ts`,
  `${APP}/${PREVIEW_DIR}/`,
];

/** .prettierignore with the API client's line added when it is missing. */
export function withPrettierIgnore(text) {
  const lines = text.split('\n').map((l) => l.trim());
  const missing = PRETTIER_IGNORED_ALL.filter((l) => !lines.includes(l));
  if (!missing.length) return text;
  const heading = lines.includes(PRETTIER_IGNORED)
    ? ''
    : '# graph-rag kit: what api-client writes is compared byte for byte (D36)\n';
  return `${text.trimEnd()}${text.trim() ? '\n' : ''}${heading && text.trim() ? '\n' : ''}${heading}${missing.join('\n')}\n`;
}

/** The app config that provides a transport (provideHttpClient, a gRPC transport); relative to the app. */
export const APP_CONFIG = 'src/app/app.config.ts';
/** D31's size limit: every .ts file and every template, each. */
export const MAX_LINES = 200;

/**
 * Imports that reach the backend, as no-restricted-imports regexes over the
 * import path. Packages are a person's change (agents add none), so the list
 * holds what a new workspace has installed (Angular's HTTP client, rxjs's
 * ajax, fetch and webSocket, Node's network modules and the HTTP clients Nx
 * brings along) and the common HTTP, GraphQL, realtime and gRPC clients.
 * Generated gRPC stubs by the file names their generators write:
 * protoc-gen-es 2.17.0 and grpc-web 2.1.1 `_pb` (which covers
 * `_grpc_web_pb`), connect-es 1.7.0 `_connect`, connect-query 2.3.1
 * `_connectquery`, grpc-web `ServiceClientPb`, protobuf-ts 2.11.1 `.client`,
 * ts-protoc-gen `_pb_service`, ngx-grpc `.pb` and `.pbsc`.
 */
const TRANSPORT_IMPORTS = [
  {
    regex:
      '^(@angular/common/http|rxjs/(ajax|fetch|webSocket|internal)|axios|ky|ofetch|wretch|superagent|got|undici|ws|node-fetch|cross-fetch|isomorphic-fetch|openapi-fetch|graphql-request|apollo-angular|@apollo/client|urql|@urql/[^/]+|@trpc/client|@microsoft/signalr|socket\\.io-client)(/.*)?$',
    message: 'An HTTP or realtime client',
  },
  {
    regex: '^(node:)?(http|https|http2|net|tls|dgram|child_process)$',
    message: 'A Node network module',
  },
  {
    regex:
      '^(@connectrpc/[^/]+|@bufbuild/[^/]+|@protobuf-ts/[^/]+|grpc-web|google-protobuf|@improbable-eng/grpc-web|nice-grpc-web|@ngx-grpc/[^/]+|protobufjs|@grpc/[^/]+)(/.*)?$',
    message: 'A gRPC transport',
  },
  {
    regex:
      '(_pb|_pb_service|_connect|_connectquery|ServiceClientPb|\\.client|\\.pbs?c?)(\\.d)?(\\.[cm]?[jt]s)?$',
    message: 'Generated gRPC code',
  },
];
const STUBS = TRANSPORT_IMPORTS[3].regex;
const TRANSPORT_REGEX = TRANSPORT_IMPORTS.map((t) => `(${t.regex})`).join('|');

/**
 * State libraries other than the chosen one (D32), as a no-restricted-imports
 * pattern: the common ones per framework, and under `none` the default too.
 */
function stateImports(framework, state) {
  const common = '@reduxjs/[^/]+|redux|mobx[^/]*|zustand|xstate|@xstate/[^/]+';
  const byFramework = {
    angular: {
      others: `@ngrx/(?!(${state === 'none' ? 'operators' : 'signals|operators'})(/|$))[^/]+|@ngxs/[^/]+|@datorama/akita|@ngneat/elf|@rx-angular/state|@tanstack/angular-(query|store)[^/]*|@state-adapt/[^/]+`,
      chosen: 'NgRx SignalStore, @ngrx/signals',
      none: 'Angular signals and services',
    },
    react: {
      others: `jotai|recoil|valtio|effector|swr${state === 'none' ? '|@tanstack/react-query' : ''}`,
      chosen: 'TanStack Query for server data, React state for the rest',
      none: 'React state and context',
    },
    next: {
      others: 'jotai|recoil|valtio|effector|swr|@tanstack/react-query',
      chosen: 'Server Components with "use cache", React state on the client',
    },
    vue: {
      others: `vuex|@tanstack/vue-query|@vueuse/rxjs${state === 'none' ? '|pinia' : ''}`,
      chosen: 'Pinia',
      none: 'Vue refs, computed and composables',
    },
  }[framework];
  return {
    regex: `^(${byFramework.others}|${common})(/.*)?$`,
    message:
      state === 'none'
        ? `REDESIGN_STATE is none (D32): state lives in ${byFramework.none}.`
        : `State is ${byFramework.chosen} (D32).`,
  };
}

/** Globals that reach the network without an import. */
const NETWORK_GLOBALS = [
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'WebTransport',
];
/** Their names as members (window.fetch, top.fetch, navigator.sendBeacon). */
const NETWORK_MEMBERS = [...NETWORK_GLOBALS, 'sendBeacon'];

/**
 * A class holding an arbitrary Tailwind value (`p-[13px]`, `bg-(--x)`,
 * `[color:red]`), in a string in code: lint's class rules read templates
 * and class attributes, and an arbitrary value is the one kind of class that
 * still makes CSS once the default palette is gone.
 */
const ARBITRARY_CLASS =
  '(^|\\s)[!\\w:.-]*(-\\[[^\\]\\s]+\\]|-\\(--[^)\\s]+\\)|\\[[a-z-]+:[^\\]\\s]+\\])';

const q = (s) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
/** A regex for an esquery attribute selector, which ends a regex at the first slash. */
const esq = (regex) => regex.replace(/\//g, '\\x2F');

/** Code text for config data: single quotes, a trailing comma per entry. `{ raw }` is written as is. */
function js(value, depth) {
  const pad = '  '.repeat(depth);
  const inner = '  '.repeat(depth + 1);
  if (typeof value === 'string') return q(value);
  if (typeof value !== 'object') return String(value);
  if ('raw' in value) return value.raw;
  if (Array.isArray(value)) {
    if (!value.length) return '[]';
    if (value.every((v) => typeof v !== 'object'))
      return `[${value.map((v) => js(v, depth)).join(', ')}]`;
    return `[\n${value.map((v) => `${inner}${js(v, depth + 1)},`).join('\n')}\n${pad}]`;
  }
  const keys = Object.keys(value);
  if (!keys.length) return '{}';
  const key = (k) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : q(k));
  return `{\n${keys.map((k) => `${inner}${key(k)}: ${js(value[k], depth + 1)},`).join('\n')}\n${pad}}`;
}

/** Every script and component file, wherever it is in the app. */
const ALL_SCRIPTS = '**/*.{ts,tsx,js,jsx,mjs,cjs,mts,cts,vue}';

/**
 * The files the app is written in, per framework: the source files lint
 * reads, the markup files, the source extensions it refuses, and the entry
 * file that loads the stylesheet.
 */
const SOURCES = {
  angular: {
    code: ['src/**/*.ts'],
    markup: ['src/**/*.html'],
    refused: 'src/**/*.{mts,cts,js,mjs,cjs,jsx,tsx,vue}',
    written: '.ts, with .html templates',
    entry: null,
  },
  react: {
    code: ['src/**/*.ts', 'src/**/*.tsx'],
    markup: [],
    refused: 'src/**/*.{mts,cts,js,mjs,cjs,jsx,vue}',
    written: '.ts and .tsx',
    entry: 'src/main.tsx',
  },
  next: {
    code: ['src/**/*.ts', 'src/**/*.tsx'],
    markup: [],
    refused: 'src/**/*.{mts,cts,js,mjs,cjs,jsx,vue}',
    written: '.ts and .tsx',
    entry: 'src/app/layout.tsx',
  },
  vue: {
    code: ['src/**/*.ts', 'src/**/*.vue'],
    markup: [],
    refused: 'src/**/*.{mts,cts,js,mjs,cjs,jsx,tsx}',
    written: '.ts and .vue',
    entry: 'src/main.ts',
  },
};

/**
 * Files with behaviour that need no spec of their own: entry points and
 * wiring. Paths from the app's folder.
 */
const SPEC_EXEMPT = {
  common: [
    '^src/main\\.tsx?$',
    '^src/redesign-env\\.ts$',
    '\\.d\\.ts$',
    '^src/app/api/generated/',
    '^src/testing/',
  ],
  angular: [
    '^src/app/(.+/)?[\\w-]+\\.routes\\.ts$',
    '^src/app/app\\.config\\.ts$',
    '^src/app/devtools(\\.prod)?\\.ts$',
  ],
  react: ['^src/app/routes\\.tsx$'],
  next: [],
  vue: ['^src/router/index\\.ts$'],
};

/** Where the NgRx DevTools come from (D32): connected in development, stubbed out of production builds. */
export const DEVTOOLS = {
  dev: 'src/app/devtools.ts',
  prod: 'src/app/devtools.prod.ts',
};

/** The production build's file replacement that takes the DevTools out, when the app has them. */
export function devtoolsReplacement(framework, state) {
  return framework === 'angular' && state === 'ngrx-signalstore'
    ? { replace: `${APP}/${DEVTOOLS.dev}`, with: `${APP}/${DEVTOOLS.prod}` }
    : null;
}

/** project.json's build target with the DevTools replacement in its production configuration, once. */
export function withDevtoolsReplacement(project, framework, state) {
  const replacement = devtoolsReplacement(framework, state);
  if (!replacement) return project;
  const out = structuredClone(project);
  const production = ((((out.targets ??= {}).build ??= {}).configurations ??=
    {}).production ??= {});
  production.fileReplacements = [
    ...(production.fileReplacements ?? []).filter(
      (r) => r?.replace !== replacement.replace,
    ),
    replacement,
  ];
  return out;
}

/** Names the kit's selectors look for, which an import alias would hide. */
const UNALIASED = [
  'Component',
  'Directive',
  'Pipe',
  'Injectable',
  'Service',
  'Input',
  'Output',
  'HostBinding',
  'PureComponent',
  'signalStore',
  'withDevtools',
  'defineComponent',
  'createElement',
];

/** D31's rules lint can check, and the API client seam (D36), as config entries after the Tailwind one. */
function kitLintEntries(framework, state) {
  const src = SOURCES[framework];
  const root = { raw: 'import.meta.dirname' };
  const seam = `use the API client in ${API_CLIENT} (D36)`;
  const network = `Network access: ${seam}.`;
  const names = (list) => `^(${list.join('|')})$`;
  const stateRule = stateImports(framework, state);
  const size = [
    'error',
    { max: MAX_LINES, skipBlankLines: true, skipComments: true },
  ];
  const arbitrary =
    'Arbitrary values ([...] or (...)) are not allowed: use a theme token (D31).';
  const styled =
    'Style with the theme tokens as Tailwind classes in the markup (D31).';
  const anyType = {
    selector: 'TSAnyKeyword',
    message: 'Type it, or use unknown (D31).',
  };
  const rawHtml =
    'Show text, not raw HTML: markup from the API or a design can run code (D31).';
  // Raw-HTML properties, in any case and as Angular's attr. bindings name them.
  const rawProp =
    '/^(\\[)?(attr\\.)?(innerHTML|outerHTML|srcdoc|dangerouslySetInnerHTML)(\\])?$/i';
  const rawCall =
    '/^(insertAdjacentHTML|setHTMLUnsafe|parseHTMLUnsafe|createContextualFragment|parseFromString|\\u0275?bypassSecurityTrust\\w*|\\u0275bypassSanitizationTrust\\w*)$/';
  // Next.js's root layout sets the stored theme with an inline script.
  const THEME_SCRIPT =
    "JSXOpeningElement[name.name='script'] > JSXAttribute[name.name='dangerouslySetInnerHTML'][value.expression.properties.length=1][value.expression.properties.0.value.name='APPLY_STORED_THEME']";
  const rawHtmlRule = {
    selector: [
      `MemberExpression[property.name=${rawProp}]`,
      `MemberExpression[computed=true][property.value=${rawProp}]`,
      `MemberExpression[computed=true][property.quasis.0.value.raw=${rawProp}]`,
      `MemberExpression[property.name=${rawCall}]`,
      `MemberExpression[computed=true][property.value=${rawCall}]`,
      `CallExpression[callee.name=${rawCall}]`,
      "MemberExpression[object.name='document'][property.name=/^(write|writeln)$/]",
      // setProperty(el, 'innerHTML', ...), Reflect.set, setAttribute('srcdoc', ...), @HostBinding('innerHTML').
      `CallExpression > Literal[value=${rawProp}]`,
      `CallExpression > TemplateLiteral[quasis.0.value.raw=${rawProp}]`,
      `JSXAttribute[name.name=${rawProp}]`,
      `Property[key.name=${rawProp}]`,
      `Property[key.value=${rawProp}]`,
      // A document made from a string: a Blob or File of HTML, SVG or XML.
      'NewExpression[callee.name=/^(Blob|File)$/] Literal[value=/html|svg|xml/i]',
    ].join(', '),
    message: rawHtml,
  };
  const devtools = framework === 'angular' && state === 'ngrx-signalstore';
  const store = devtools
    ? ":matches(CallExpression[callee.name='signalStore'], CallExpression[callee.property.name='signalStore'])"
    : null;
  const syntax = [
    {
      selector: 'ImportExpression:not([source.value=/^\\./])',
      message:
        'import() takes a relative path, so lint reads every package import (D31).',
    },
    {
      selector: `ImportExpression[source.value=/^\\.{1,2}\\x2F(.*\\x2F)?api\\x2F./]`,
      message: `Import the API client from its entry, ${API_CLIENT}/index.ts (D36).`,
    },
    {
      selector: `ImportExpression[source.value=/${esq(STUBS)}/]`,
      message: `Generated gRPC code: ${seam}.`,
    },
    {
      selector:
        ":matches(TSImportType, TSImportEqualsDeclaration, CallExpression[callee.object.type='MetaProperty'][callee.property.name=/^glob/])",
      message: 'Import with import or import type, so lint reads it (D31).',
    },
    {
      selector: "CallExpression[callee.name='require']",
      message: 'The app imports with import, so lint reads it (D31).',
    },
    {
      selector: `:matches(VariableDeclarator, FunctionDeclaration, TSDeclareFunction, ClassDeclaration)[id.name=/${names([...NETWORK_GLOBALS, 'require'])}/], :matches(ImportSpecifier, ImportDefaultSpecifier, ImportNamespaceSpecifier)[local.name=/${names(NETWORK_GLOBALS)}/]`,
      message: `A name that hides a network global from lint. ${network}`,
    },
    {
      selector: `MemberExpression[property.name=/${names(NETWORK_MEMBERS)}/], MemberExpression[computed=true][property.value=/${names(NETWORK_MEMBERS)}/], MemberExpression[computed=true][property.quasis.0.value.raw=/${names(NETWORK_MEMBERS)}/], ObjectPattern > Property[key.name=/${names(NETWORK_MEMBERS)}/], ObjectPattern > Property[computed=true][key.value=/${names(NETWORK_MEMBERS)}/]`,
      message: network,
    },
    {
      selector: UNALIASED.map(
        (n) => `ImportSpecifier[imported.name='${n}']:not([local.name='${n}'])`,
      ).join(', '),
      message: 'Import this under its own name, so lint reads it (D31).',
    },
    anyType,
    rawHtmlRule,
    {
      selector: `:matches(ImportDeclaration, ImportExpression, ExportNamedDeclaration, ExportAllDeclaration)[source.value=/(^|\\x2F)preview(\\x2F|$)/]:not(ExportNamedDeclaration[source.value=/^\\.\\x2Fapp\\x2Fpreview\\x2F(routes|off)$/])`,
      message: `The chat designs preview (${PREVIEW_DIR}) is a picture for review, not part of the app: only the settings module hands its routes to the route table (D36).`,
    },
    // Strings in JSX attributes are the Tailwind rules' (no double report).
    {
      selector: `Literal[value=/${esq(ARBITRARY_CLASS)}/]:not(JSXAttribute Literal), TemplateElement[value.raw=/${esq(ARBITRARY_CLASS)}/]:not(JSXAttribute TemplateElement)`,
      message: arbitrary,
    },
    {
      selector:
        "AssignmentExpression[left.object.property.name='style'], CallExpression[callee.object.property.name='style'], :matches(CallExpression[callee.name=/^(createElement|h)$/], CallExpression[callee.property.name='createElement']) > ObjectExpression > Property[key.name='style'], JSXSpreadAttribute ObjectExpression > Property[key.name='style']",
      message: styled,
    },
    ...(framework === 'angular'
      ? [
          {
            selector:
              "Decorator Property[key.name='template'], Decorator Property[key.name='templateUrl']:not([value.value=/^\\.\\x2F[\\w.-]+\\.html$/])",
            message:
              "A component's template is an .html file beside it, named in templateUrl (D31).",
          },
          {
            selector:
              'Decorator ObjectExpression > :matches(SpreadElement, Property[computed=true])',
            message: 'Write decorator metadata out, so lint reads it (D31).',
          },
          {
            selector:
              "Decorator Property[key.name=/^(styles|styleUrl|styleUrls)$/], Decorator Property[key.name='host'] > ObjectExpression > Property:matches([key.name='style'], [key.value=/^(style|\\[style|\\[attr\\.style)/]), Decorator[expression.callee.name='HostBinding'][expression.arguments.0.value=/^(style|attr\\.style)/]",
            message: styled,
          },
          {
            selector:
              "Program:has(Decorator[expression.callee.name='Component']) > ImportDeclaration[source.value=/^rxjs(\\x2F|$)/], Program:has(Decorator[expression.callee.name='Component']) CallExpression[callee.property.name='subscribe']",
            message:
              'Components read signals; RxJS belongs in stores and services (D31: signals first).',
          },
        ]
      : []),
    ...(devtools
      ? [
          {
            selector: `${store}:not(:has(CallExpression[callee.name='withDevtools']))`,
            message: `Every store connects to the Redux DevTools in development: add withDevtools('<store name>') from ${DEVTOOLS.dev} (D32).`,
          },
          {
            selector:
              ":matches(VariableDeclarator, FunctionDeclaration)[id.name='withDevtools']",
            message: `withDevtools comes from ${DEVTOOLS.dev} (D32).`,
          },
        ]
      : []),
    ...(framework === 'react' || framework === 'next'
      ? [
          {
            selector:
              ':matches(ClassDeclaration, ClassExpression):matches([superClass.name=/^(Component|PureComponent)$/], [superClass.property.name=/^(Component|PureComponent)$/]):not([id.name=/ErrorBoundary$/])',
            message:
              'Components are functions; only an error boundary is a class, named <Name>ErrorBoundary (D31).',
          },
          { selector: "JSXAttribute[name.name='style']", message: styled },
        ]
      : []),
    ...(framework === 'vue'
      ? [
          {
            selector: "CallExpression[callee.name='defineComponent']",
            message:
              'A component is a .vue file with <script setup lang="ts"> (D31).',
          },
        ]
      : []),
  ];
  const paths = [
    {
      name: '@vueuse/core',
      importNames: [
        'useFetch',
        'createFetch',
        'useWebSocket',
        'useEventSource',
      ],
      message: `Network access: ${seam}.`,
    },
    ...(framework === 'angular'
      ? [
          {
            name: '@angular/common',
            importNames: ['XhrFactory'],
            message: `An HTTP client: ${seam}.`,
          },
        ]
      : []),
    ...(devtools
      ? [
          {
            name: '@angular-architects/ngrx-toolkit',
            importNames: [
              'withDevtools',
              'withDevToolsStub',
              'renameDevtoolsName',
            ],
            message: `Import withDevtools from ${DEVTOOLS.dev}, which production builds replace with a stub (D32).`,
          },
          {
            name: '@angular-architects/ngrx-toolkit',
            importNames: ['httpMutation'],
            message: `httpMutation calls HttpClient itself: ${seam}.`,
          },
        ]
      : []),
  ];
  const imports = (stylesheets) => ({
    paths,
    patterns: [
      ...TRANSPORT_IMPORTS.map((t) => ({
        regex: t.regex,
        message: `${t.message}: ${seam}.`,
      })),
      {
        regex: '(^|/)node_modules/',
        message: 'Import a package by its name, so lint reads it (D31).',
      },
      {
        regex: '^\\.{1,2}/(.*/)?api/.+',
        message: `Import the API client from its entry, ${API_CLIENT}/index.ts (D36).`,
      },
      ...(stylesheets
        ? []
        : [
            {
              regex: '\\.(css|scss|sass|less)$',
              message: `${styled.replace(' (D31).', '')}; the app's one stylesheet loads in ${src.entry ?? 'project.json'} (D31).`,
            },
          ]),
      stateRule,
    ],
  });
  const kitRules = {
    'graph-rag-kit/spec-file': [
      'error',
      { root, ignore: [...SPEC_EXEMPT.common, ...SPEC_EXEMPT[framework]] },
    ],
    'graph-rag-kit/marble-tests': ['error', { root }],
    'graph-rag-kit/ui-projection': ['error', { root, folder: 'src/app/ui/' }],
    // D36: a screen imports only its own view of the API client.
    'graph-rag-kit/screen-api': [
      'error',
      {
        root,
        app: 'src/app',
        reserved: ['api', 'ui', 'mock-api', 'preview'],
        style: framework === 'angular' ? 'constant' : 'camel',
      },
    ],
  };
  const tsComments = [
    'error',
    {
      terms: ['@ts-ignore', '@ts-expect-error', '@ts-nocheck'],
      location: 'start',
      decoration: ['/', '*'],
    },
  ];
  const codeRules = {
    'max-lines': size,
    'no-restricted-imports': ['error', imports(false)],
    'no-restricted-globals': [
      'error',
      ...NETWORK_GLOBALS.map((name) => ({ name, message: network })),
    ],
    'no-restricted-syntax': ['error', ...syntax],
    'no-warning-comments': tsComments,
    ...kitRules,
  };
  const entry = (comment, config) => [
    ...(comment ? [`  // ${comment}`] : []),
    `  ${js({ basePath: root, ...config }, 1)},`,
  ];
  const program = (message) => ['error', { selector: 'Program', message }];
  const entries = [
    '  // D31: the rules lint can check, and the API client seam (D36).',
    ...entry(
      'Code the API client generates for a transport is not linted, nor the chat designs preview, which ci compares with what chat-preview writes (D36).',
      { ignores: [`${API_CLIENT}/generated/**`, `${PREVIEW_DIR}/**`] },
    ),
    ...entry(
      "The kit's own rules; a comment in the code cannot turn a rule off.",
      {
        files: [ALL_SCRIPTS, ...src.markup],
        plugins: { 'graph-rag-kit': { raw: 'graphRagKit' } },
        linterOptions: { noInlineConfig: true },
      },
    ),
    ...entry(
      `The app is written in ${src.written} files under src/, which the rules below read.`,
      {
        files: [ALL_SCRIPTS],
        ignores: ['src/**', '*.config.{js,mjs,cjs,ts,mts,cts}', '**/*.d.ts'],
        rules: {
          'no-restricted-syntax': program(
            'App code lives under src/, where lint reads it (D31).',
          ),
        },
      },
    ),
    ...entry(null, {
      files: [src.refused],
      rules: {
        'no-restricted-syntax': program(
          `The app is written in ${src.written} files, which lint reads (D31).`,
        ),
      },
    }),
    ...entry(null, { files: src.code, rules: codeRules }),
  ];
  if (src.entry)
    entries.push(
      ...entry('The entry file loads the stylesheet.', {
        files: [src.entry],
        rules: { 'no-restricted-imports': ['error', imports(true)] },
      }),
    );
  if (framework === 'angular')
    entries.push(
      ...entry(null, {
        files: ['src/**/*.ts'],
        rules: {
          // No options before angular-eslint 22.8; its later option is stricter only.
          '@angular-eslint/prefer-standalone': 'error',
          '@angular-eslint/prefer-on-push-component-change-detection': [
            'error',
            { allowExplicitOnPush: true },
          ],
          '@angular-eslint/prefer-signals': [
            'error',
            {
              preferReadonlySignalProperties: true,
              preferInputSignals: true,
              preferQuerySignals: true,
              useTypeChecking: false,
              additionalSignalCreationFunctions: [],
            },
          ],
          '@angular-eslint/prefer-output-emitter-ref': 'error',
          '@angular-eslint/no-inputs-metadata-property': 'error',
          '@angular-eslint/no-queries-metadata-property': 'error',
        },
      }),
      ...entry(null, {
        files: ['src/**/*.html'],
        rules: {
          '@angular-eslint/template/prefer-control-flow': 'error',
          '@angular-eslint/template/no-any': 'error',
          '@angular-eslint/template/no-inline-styles': [
            'error',
            { allowNgStyle: false, allowBindToStyle: false },
          ],
          'max-lines': size,
          'no-restricted-syntax': [
            'error',
            {
              selector: `LiteralPrimitive[value=/${esq(ARBITRARY_CLASS)}/]`,
              message: arbitrary,
            },
            {
              selector: "BindingPipe[name='async']",
              message:
                'Templates read signals, not observables through the async pipe (D31: signals first).',
            },
            {
              selector:
                'BoundAttribute[name=/^(innerHTML|outerHTML|srcdoc)$/i]',
              message: rawHtml,
            },
          ],
          ...kitRules,
        },
      }),
    );
  if (framework === 'react' || framework === 'next')
    entries.push(
      ...entry(null, {
        files: src.code,
        rules: { 'react-hooks/rules-of-hooks': 'error' },
      }),
    );
  if (framework === 'next')
    entries.push(
      ...entry(
        "The root layout's inline script sets the stored theme before the first paint: APPLY_STORED_THEME, a constant string of the shell's, not markup.",
        {
          files: ['src/app/layout.tsx'],
          rules: {
            'no-restricted-syntax': [
              'error',
              ...syntax.map((rule) =>
                rule === rawHtmlRule
                  ? {
                      ...rule,
                      selector: rule.selector
                        .split(', ')
                        .map((part) =>
                          part.startsWith('JSXAttribute[')
                            ? `${part}:not(${THEME_SCRIPT})`
                            : part,
                        )
                        .join(', '),
                    }
                  : rule,
              ),
              {
                selector:
                  "VariableDeclarator[id.name='APPLY_STORED_THEME']:not([init.type='Literal']):not([init.type='TemplateLiteral'][init.expressions.length=0]), Identifier[name='APPLY_STORED_THEME']:not(Program > VariableDeclaration[kind='const'] > VariableDeclarator > Identifier.id):not(JSXAttribute[name.name='dangerouslySetInnerHTML'] Property > Identifier.value)",
                message:
                  "APPLY_STORED_THEME is the shell's constant string, declared once at the top of the file and used only by the theme script (D31).",
              },
            ],
          },
        },
      ),
    );
  if (framework === 'vue')
    entries.push(
      ...entry(null, {
        files: ['src/**/*.vue'],
        rules: {
          // eslint-plugin-vue reads <!-- eslint-disable --> itself, whatever noInlineConfig says.
          'vue/comment-directive': 'off',
          'vue/block-lang': ['error', { script: { lang: 'ts' } }],
          'vue/component-api-style': ['error', ['script-setup']],
          'vue/define-props-declaration': ['error', 'type-based'],
          'vue/define-emits-declaration': ['error', 'type-based'],
          'vue/no-static-inline-styles': ['error', { allowBinding: false }],
          'vue/no-restricted-v-bind': [
            'error',
            { argument: 'style', message: styled },
            {
              argument: '/^(inner-?h-?t-?m-?l|outer-?h-?t-?m-?l|src-?doc)$/i',
              message: rawHtml,
            },
          ],
          'vue/no-v-html': 'error',
          'vue/no-restricted-block': [
            'error',
            { element: 'style', message: styled },
          ],
          'vue/no-restricted-syntax': [
            'error',
            {
              selector: `Literal[value=/${esq(ARBITRARY_CLASS)}/]:not(VAttribute[key.argument.name='class'] Literal)`,
              message: arbitrary,
            },
            {
              selector:
                "VAttribute[directive=true][key.argument=null] ObjectExpression > Property[key.name='style']",
              message: styled,
            },
            {
              selector: `VAttribute[directive=true][key.argument=null] ObjectExpression > Property[key.name=${rawProp}], VAttribute[directive=true][key.argument=null] ObjectExpression > Property[key.value=${rawProp}]`,
              message: rawHtml,
            },
            {
              selector: "VDirectiveKey[argument.type='VExpressionContainer']",
              message:
                'Name the attribute or event, so lint can read it (D31).',
            },
          ],
        },
      }),
    );
  const notHere = `Screens and stores live in src/app/<screen>/; ${API_CLIENT} holds the API client only (D36).`;
  entries.push(
    ...entry('The API client: the one folder that reaches the backend.', {
      files: [`${API_CLIENT}/**/*.{ts,tsx,vue}`],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            paths: paths.filter((p) => !p.importNames.includes('XhrFactory')),
            patterns: [stateRule],
          },
        ],
        'no-restricted-globals': 'off',
        'no-restricted-syntax': [
          'error',
          {
            selector: `:matches(ExportNamedDeclaration, ExportAllDeclaration)[source.value=/${esq(TRANSPORT_REGEX)}/]`,
            message:
              'The API client hands out the app types, never a transport (D36).',
          },
          {
            selector:
              ':matches(ExportNamedDeclaration, ExportAllDeclaration)[source.value=/(^|\\x2F)generated(\\x2F|$)/]',
            message:
              "The API client hands out the inventory's types; generated code stays inside it (D36).",
          },
          {
            selector:
              ":matches(Decorator[expression.callee.name=/^(Component|Directive|Pipe)$/], JSXElement, CallExpression[callee.name=/^(signalStore|defineStore)$/], CallExpression[callee.property.name='signalStore'])",
            message: notHere,
          },
          anyType,
        ],
      },
    }),
    ...entry(null, {
      files: [
        `${API_CLIENT}/**/*.vue`,
        ...(framework === 'next'
          ? [`${API_CLIENT}/**/{route,page,layout}.{ts,tsx}`]
          : []),
      ],
      rules: { 'no-restricted-syntax': program(notHere) },
    }),
  );
  if (framework === 'angular')
    entries.push(
      ...entry(
        'The app config provides the transport, and exports only appConfig.',
        {
          files: [APP_CONFIG],
          rules: {
            'no-restricted-imports': [
              'error',
              { paths, patterns: [stateRule] },
            ],
            'no-restricted-syntax': [
              'error',
              ...syntax,
              {
                selector:
                  "ExportNamedDeclaration:not(:has(VariableDeclarator[id.name='appConfig'])), ExportDefaultDeclaration, ExportAllDeclaration",
                message:
                  'The app config exports appConfig only; the API client hands out the rest (D36).',
              },
            ],
          },
        },
      ),
    );
  if (devtools)
    entries.push(
      ...entry('The DevTools switch, which production builds replace.', {
        files: [DEVTOOLS.dev, DEVTOOLS.prod],
        rules: {
          'no-restricted-imports': ['error', { patterns: [stateRule] }],
        },
      }),
    );
  entries.push(
    ...entry(
      'Tests, and the API client, which is generated from the inventory types.',
      {
        files: ['**/*.{spec,test}.{ts,tsx}', `${API_CLIENT}/**/*`],
        rules: { 'max-lines': 'off' },
      },
    ),
  );
  return entries;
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
    "      'better-tailwindcss/no-unknown-classes': ['error', {}],",
    "      'better-tailwindcss/no-conflicting-classes': ['error', {}],",
    "      'better-tailwindcss/no-duplicate-classes': ['error', {}],",
    "      'better-tailwindcss/no-deprecated-classes': ['error', {}],",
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
    ...kitLintEntries(framework, state),
    `  ${LINT_END}`,
  ].join('\n');
}

/**
 * Files of the app (some need not exist) whose lint settings ci compares
 * with the kit's, relative to the app: the kinds of file the block covers.
 */
export const LINT_SAMPLES = {
  angular: [
    'src/app/screen/screen.ts',
    'src/app/screen/screen.html',
    'src/app/screen/screen.store.ts',
    'src/app/screen/screen.spec.ts',
    'src/app/screen/screen.mts',
    'src/app/ui/card.html',
    `${API_CLIENT}/index.ts`,
    APP_CONFIG,
    'src/main.ts',
    'lib/screen.ts',
  ],
  react: [
    'src/app/screen/screen.tsx',
    'src/app/screen/use-screen.ts',
    'src/app/screen/screen.spec.tsx',
    'src/app/screen/screen.mjs',
    'src/app/ui/card.tsx',
    `${API_CLIENT}/index.ts`,
    'src/main.tsx',
    'lib/screen.ts',
  ],
  next: [
    'src/app/screen/page.tsx',
    'src/app/screen/screen.ts',
    'src/app/screen/page.spec.tsx',
    'src/app/screen/screen.mjs',
    'src/app/ui/card.tsx',
    `${API_CLIENT}/index.ts`,
    'src/app/layout.tsx',
    'lib/screen.ts',
  ],
  vue: [
    'src/app/screen/ScreenView.vue',
    'src/app/screen/screen.ts',
    'src/app/screen/ScreenView.spec.ts',
    'src/app/screen/screen.tsx',
    'src/app/ui/Card.vue',
    `${API_CLIENT}/index.ts`,
    'src/main.ts',
    'lib/screen.ts',
  ],
};

/** The app's own source files (not node_modules or build output), relative to the app. */
function sourceFiles(appDir) {
  const out = [];
  const walk = (rel) => {
    for (const e of readdirSync(join(appDir, rel), { withFileTypes: true })) {
      const path = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (
          !['node_modules', 'dist', '.next', 'out-tsc', 'coverage'].includes(
            e.name,
          ) &&
          !e.name.startsWith('.')
        )
          walk(path);
      } else if (/\.(ts|tsx|vue|html|js|jsx|mjs|cjs|mts|cts)$/.test(e.name))
        out.push(path);
    }
  };
  walk('');
  return out;
}

/**
 * A module exporting the app's own ESLint config with the kit's block
 * appended once more (default), and the kit's entries alone (`kit`). Where
 * the app's config is intact, the two give every file the same settings
 * for the kit's rules.
 */
export function expectedLintModule({ framework, state, configPath }) {
  const appDir = join(configPath, '..');
  const resolve = createRequire(configPath).resolve;
  const lines = lintBlock(framework, state).split('\n');
  const entries = lines
    .slice(1, -1)
    .join('\n')
    .replaceAll('import.meta.dirname', JSON.stringify(appDir));
  const imports = LINT_IMPORTS.map((line) =>
    line.replace(
      /from '([^']+)'/,
      (_, spec) => `from '${pathToFileURL(resolve(spec)).href}'`,
    ),
  );
  return [
    // A fresh copy of the app's config, as ESLint loads it, not one an
    // earlier import in this process cached.
    `import realConfig from '${pathToFileURL(configPath).href}?kit=${Date.now()}';`,
    ...imports,
    `export const kit = [\n${entries}\n];`,
    'export default [...(await realConfig), ...kit];',
    '',
  ].join('\n');
}

/**
 * Problems with the lint settings in effect, read through the workspace's
 * own ESLint: what the text check cannot see (an `ignores` entry, a config
 * changed after it is built, another eslint.config file, a space inside a
 * string). None when ESLint is not installed, since lint cannot run then.
 */
export async function effectiveLintProblems({ framework, state, root }) {
  const appDir = join(root, APP);
  const configPath = join(appDir, 'eslint.config.mjs');
  const where = `${APP}/eslint.config.mjs`;
  if (!existsSync(configPath)) return [];
  let ESLint;
  try {
    ({ ESLint } = createRequire(join(root, 'package.json'))('eslint'));
  } catch {
    return [];
  }
  const fix =
    "the kit's lint block is not in effect as written (D31); a person puts it back with npx nx g @graph-rag-kit/nx:redesign-web";
  const temp = mkdtempSync(join(tmpdir(), 'kit-lint-'));
  try {
    const real = new ESLint({ cwd: appDir });
    const samples = LINT_SAMPLES[framework] ?? [];
    const used = await real.findConfigFile(join(appDir, samples[0]));
    if (used !== configPath)
      return [
        `ESLint reads ${used ? relative(root, used) : 'no config'} for ${APP}, not ${where}; ${fix}`,
      ];
    const expectedPath = join(temp, 'expected.mjs');
    writeFileSync(
      expectedPath,
      expectedLintModule({ framework, state, configPath }),
    );
    const expected = new ESLint({
      cwd: appDir,
      overrideConfigFile: expectedPath,
    });
    const { kit } = await import(pathToFileURL(expectedPath).href);
    const ids = [...new Set(kit.flatMap((e) => Object.keys(e.rules ?? {})))];
    const kitSettings = kit.find((e) => e.settings)?.settings[
      'better-tailwindcss'
    ];
    const problems = [];
    // Every real file: none ignored, none read through another config.
    const generated = new RegExp(`^(${API_CLIENT}/generated|${PREVIEW_DIR})/`);
    for (const rel of sourceFiles(appDir).filter((r) => !generated.test(r))) {
      const file = join(appDir, rel);
      if (await real.isPathIgnored(file)) {
        // Declarations and config files outside src/ may be ignored.
        const code =
          rel.startsWith('src/') ||
          (/\.(ts|tsx|vue|[cm]?js|jsx)$/.test(rel) &&
            !/\.d\.ts$|(^|\/)[^/]+\.config\.[cm]?[jt]s$/.test(rel));
        if (code) problems.push(`${where}: lint ignores ${APP}/${rel}; ${fix}`);
      } else {
        const config = await real.findConfigFile(file);
        if (config !== configPath)
          problems.push(
            `ESLint reads ${config ? relative(root, config) : 'no config'} for ${APP}/${rel}, not ${where}; ${fix}`,
          );
      }
      if (problems.length >= 5) return problems;
    }
    for (const rel of samples) {
      const file = join(appDir, rel);
      if (await real.isPathIgnored(file)) {
        problems.push(`${where}: lint ignores ${APP}/${rel}; ${fix}`);
        continue;
      }
      const have = (await real.calculateConfigForFile(file)) ?? {};
      const want = (await expected.calculateConfigForFile(file)) ?? {};
      const differ = ids.filter(
        (id) =>
          JSON.stringify(have.rules?.[id]) !== JSON.stringify(want.rules?.[id]),
      );
      if (
        have.linterOptions?.noInlineConfig !==
        want.linterOptions?.noInlineConfig
      )
        differ.push('linterOptions.noInlineConfig');
      const tailwind = want.settings?.['better-tailwindcss'];
      if (
        tailwind &&
        JSON.stringify(have.settings?.['better-tailwindcss']) !==
          JSON.stringify(kitSettings)
      )
        differ.push("settings['better-tailwindcss']");
      if (differ.length)
        problems.push(
          `${where}: for ${APP}/${rel}, ${differ.join(', ')} differ from the kit's block; ${fix}`,
        );
    }
    return problems;
  } catch (err) {
    return [`${where} does not load in ESLint: ${err?.message ?? err}; ${fix}`];
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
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
 * Code as a formatter cannot change it, like canonical(), but strings kept
 * as they are (only their quotes made single), so a space added inside a
 * glob, a regex or a name is a difference.
 */
export function canonicalCode(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      let body = '';
      while (j < text.length && text[j] !== c) {
        if (text[j] === '\\' && (text[j + 1] === "'" || text[j + 1] === '"')) {
          body += text[j + 1];
          j += 2;
        } else if (text[j] === '\\') {
          body += text.slice(j, j + 2);
          j += 2;
        } else body += text[j++];
      }
      out += c === '`' ? `\`${body}\`` : `'${body.replace(/'/g, "\\'")}'`;
      i = j + 1;
    } else {
      if (!/\s/.test(c)) {
        if ((c === '}' || c === ']') && out.endsWith(','))
          out = out.slice(0, -1);
        out += c;
      }
      i += 1;
    }
  }
  return out;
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
  for (const f of ownedFiles(framework, state)) {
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
    // Nor add utilities, layers, plugins or colour values of its own.
    else if (
      /@theme|--color-|tailwindcss|@utility|@layer|@plugin|@config|@custom-variant|:#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)\(/i.test(
        code.slice(header.length),
      )
    )
      problems.push(
        `${at(styleEntry(framework))} adds theme values, utilities, plugins or colours, or imports Tailwind again after the kit's imports; colours come only from redesign/theme.css (D31, D33)`,
      );
  }
  const lint = read(at('eslint.config.mjs'));
  if (lint === null)
    problems.push(`${at('eslint.config.mjs')} is missing; ${fix}`);
  else {
    // Read without comments, and the kit's block must be the last entry,
    // so a later entry cannot turn its rules off.
    const code = canonicalCode(stripComments(lint));
    const block = `${canonicalCode(stripComments(lintBlock(framework, state))).replace(/,$/, '')}]`;
    if (
      LINT_IMPORTS.some((line) => !code.includes(canonicalCode(line))) ||
      !code.includes(block)
    )
      problems.push(
        `${at('eslint.config.mjs')} lacks the kit's lint block (token-only Tailwind, the code rules and the API client seam) as the last entry of its config, or it was edited; ${fix}`,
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
    const replacement = devtoolsReplacement(framework, state);
    const replacing = (
      targets.build?.configurations?.production?.fileReplacements ?? []
    ).filter((r) => r?.replace === replacement?.replace);
    if (
      replacement &&
      (replacing.length !== 1 || replacing[0]?.with !== replacement.with)
    )
      problems.push(
        `${at('project.json')}: the production build does not replace ${DEVTOOLS.dev} with ${DEVTOOLS.prod}, so the DevTools would ship (D32); ${fix}`,
      );
    // Nx infers lint as `eslint .`; a target written here could lint less.
    const lintTarget = targets.lint ?? {};
    if (
      Object.keys(lintTarget).some(
        (k) => !['cache', 'inputs', 'outputs', 'dependsOn'].includes(k),
      )
    )
      problems.push(
        `${at('project.json')}: the lint target is set by hand; Nx infers it from eslint.config.mjs, so lint reads the whole app (D31)`,
      );
    // The app's other gates run as Nx or the framework's plugin runs them:
    // a command of the team's could report success without running them.
    for (const [name, target] of Object.entries(targets)) {
      if (name === 'redesign-env' || !target || typeof target !== 'object')
        continue;
      if (
        'command' in target ||
        (target.options && 'command' in target.options)
      )
        problems.push(
          `${at('project.json')}: target ${name} runs a command of its own; the app's targets are the framework plugin's (D31); ${fix}`,
        );
      else if (
        typeof target.executor === 'string' &&
        !/^@(nx|angular|angular-devkit)\//.test(target.executor)
      )
        problems.push(
          `${at('project.json')}: target ${name} runs ${target.executor}; the app's targets are the framework plugin's (D31); ${fix}`,
        );
    }
    const envTarget = targets['redesign-env'];
    // Only the command and cache: options.env would fix a setting in the repo.
    const extra =
      envTarget && typeof envTarget === 'object'
        ? Object.keys(envTarget).filter((key) => !(key in ENV_TARGET))
        : [];
    if (envTarget?.command !== ENV_TARGET.command || extra.length)
      problems.push(
        `${at('project.json')}: the redesign-env target is missing or changed${extra.length ? ` (it has ${extra.join(', ')}; the settings come from the environment, never the repo)` : ''}; ${fix}`,
      );
    for (const name of ENV_TARGETS[framework])
      if (!targets[name]?.dependsOn?.includes('redesign-env'))
        problems.push(
          `${at('project.json')}: target ${name} does not depend on redesign-env, so it can run on stale settings; ${fix}`,
        );
  }
  // The e2e project's targets are the Playwright plugin's.
  const e2eProject = read(`${E2E}/project.json`);
  if (e2eProject !== null) {
    let targets = {};
    try {
      targets = JSON.parse(e2eProject).targets ?? {};
    } catch {
      problems.push(`${E2E}/project.json is not JSON`);
    }
    for (const [name, target] of Object.entries(targets))
      if (
        target &&
        typeof target === 'object' &&
        ('command' in target ||
          (target.options && 'command' in target.options) ||
          (typeof target.executor === 'string' &&
            !/^@nx\//.test(target.executor)))
      )
        problems.push(
          `${E2E}/project.json: target ${name} is not the Playwright plugin's, so the smoke and acceptance tests might not run (D36); ${fix}`,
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
  // D36: the API client is compared byte for byte, so formatters leave it.
  const prettierIgnore = (read('.prettierignore') ?? '')
    .split('\n')
    .map((l) => l.trim());
  const unlisted = PRETTIER_IGNORED_ALL.filter(
    (l) => !prettierIgnore.includes(l),
  );
  if (unlisted.length)
    problems.push(
      `.prettierignore does not list ${unlisted.join(', ')}, so a formatter would rewrite what api-client and chat-preview write; ${fix}`,
    );
  else if (prettierIgnore.some((l) => l.startsWith('!') && l.includes(APP)))
    problems.push(
      `.prettierignore takes part of ${APP} back with a ! line; the generated API client must stay unformatted (D36)`,
    );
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

/**
 * The settings module's text for the given environment; throws on a value it
 * cannot read. For a framework with a route table (all but Next.js, whose
 * preview pages check the setting themselves), it also hands the shell the
 * chat designs preview's routes, or none: with REDESIGN_PREVIEW_CHAT off,
 * nothing in the build imports the preview, whatever the bundler (D36).
 */
export function envModule(env, framework) {
  const lines = [];
  for (const [name, s] of Object.entries(ENV_SETTINGS)) {
    const raw = env[name]?.trim();
    let value = s.default;
    if (raw && typeof s.default === 'boolean') {
      if (raw !== 'true' && raw !== 'false')
        throw new Error(
          `${name} must be true or false, not ${JSON.stringify(raw)}`,
        );
      value = raw === 'true';
    } else if (raw) {
      if (!/^(https?:\/\/[^\s"'`\\]+|\/(?![/\\])[^\s"'`\\]*)$/.test(raw))
        throw new Error(
          `${name} must be an http or https URL, or a path starting with /, not ${JSON.stringify(raw)}`,
        );
      value = raw;
    }
    lines.push(`  ${s.key}: ${JSON.stringify(value)},`);
  }
  const preview =
    framework && framework !== 'next'
      ? [
          '',
          '// REDESIGN_PREVIEW_CHAT (D36): the chat designs preview, or none of its code.',
          `export { previewRoutes } from './app/preview/${env.REDESIGN_PREVIEW_CHAT?.trim() === 'true' ? 'routes' : 'off'}';`,
        ]
      : [];
  return [
    '// Written by kit-tools redesign-env from the REDESIGN_* settings (the',
    '// environment, then .env) before every build, serve and test. Not committed.',
    'export const redesignEnv = {',
    ...lines,
    '} as const;',
    ...preview,
    '',
  ].join('\n');
}
