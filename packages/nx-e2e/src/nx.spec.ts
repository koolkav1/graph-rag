// The documented setup, end to end, against a local registry: a person runs
// create-nx-workspace, adds the kit with nx add, commits and pushes to an
// empty repository. Then the kit's commands run from the workspace, the
// gates pass, and a hand edit to a kit-owned file fails them until init puts
// it back. Once with npm, once with pnpm (skipped when pnpm is not on PATH).
// Then, in the npm workspace, a person installs the Phase 7 sample app with
// the redesign-web generator: it builds, lints, passes its unit tests and
// the Playwright smoke test in both themes, and ci holds its wiring. Then
// it replays the example's recorded converted app, one screen per pull
// request, and the app's gates pass.
// KIT_E2E_FRAMEWORKS picks the frameworks (default angular; CI runs react,
// vue and next in a job of their own); KIT_E2E_PACKAGE_MANAGERS the setups;
// KEEP_E2E=1 keeps the workspaces (in $TMPDIR/graph-rag-kit-e2e-*).

import { execFileSync, execSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const NX = '24.1.0';
// Outside the kit repository, so nothing in the workspaces resolves to the
// kit's own sources.
const work = mkdtempSync(join(tmpdir(), 'graph-rag-kit-e2e-'));
afterAll(() => {
  if (!process.env.KEEP_E2E) rmSync(work, { recursive: true, force: true });
});

/**
 * The environment without the variables create-nx-workspace reads to detect
 * an AI agent: under one it replaces --preset=apps with a template from GitHub.
 */
function personEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of [
    'CLAUDECODE',
    'CLAUDE_CODE',
    'OPENCODE',
    'CODEX_THREAD_ID',
    'SUPERSET_AGENT_ID',
    'COPILOT_CLI',
    'REPL_ID',
    'CURSOR_TRACE_ID',
    'COMPOSER_NO_INTERACTION',
    'GEMINI_CLI',
    'ANTIGRAVITY_AGENT',
  ])
    delete env[key];
  if (env.PAGER === 'head -n 10000 | cat') delete env.PAGER;
  // Nx passes its workspace root to the tasks it runs; a nested nx would
  // take the kit repository for its workspace.
  for (const key of Object.keys(env))
    if (key.startsWith('NX_')) delete env[key];
  // Vitest's own variables: BASE_URL=/ would become the Playwright base URL
  // of the sample app's smoke test.
  for (const key of ['BASE_URL', 'MODE', 'DEV', 'PROD', 'SSR', 'TEST'])
    delete env[key];
  for (const key of Object.keys(env))
    if (key.startsWith('VITEST')) delete env[key];
  return env;
}

const sh = (cwd: string, cmd: string) =>
  execSync(cmd, {
    cwd,
    env: personEnv(),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

function run(cwd: string, cmd: string): { code: number; out: string } {
  try {
    return { code: 0, out: sh(cwd, cmd) };
  } catch (err) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    return { code: e.status ?? 1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

const hasPnpm = (() => {
  try {
    // From a neutral folder: the kit repository itself declares npm.
    execFileSync('pnpm', ['--version'], { stdio: 'ignore', cwd: tmpdir() });
    return true;
  } catch {
    return false;
  }
})();

const managers = (process.env.KIT_E2E_PACKAGE_MANAGERS ?? 'npm,pnpm')
  .split(',')
  .map((m) => m.trim());
const frameworks = (process.env.KIT_E2E_FRAMEWORKS ?? 'angular')
  .split(',')
  .map((f) => f.trim())
  .filter(Boolean);
const EXAMPLE = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'examples',
  'invoicing',
);
const EXAMPLE_TOKENS = join(EXAMPLE, 'design', 'tokens.json');

describe.each([
  { pm: 'npm', skip: !managers.includes('npm') },
  { pm: 'pnpm', skip: !hasPnpm || !managers.includes('pnpm') },
])('setting up a capabilities repo with $pm', ({ pm, skip }) => {
  it.skipIf(skip)(
    'creates the workspace, adds the kit, pushes, and the gates hold',
    () => {
      const base = join(work, pm);
      rmSync(base, { recursive: true, force: true });
      mkdirSync(base, { recursive: true });
      const origin = join(base, 'origin.git');
      execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);

      // The documented sequence (README, Quick start).
      sh(
        base,
        `npx --yes create-nx-workspace@${NX} capabilities --preset=apps --nxCloud=skip --defaultBase=main --packageManager=${pm} --interactive=false`,
      );
      const repo = join(base, 'capabilities');
      sh(repo, 'npx nx add @graph-rag-kit/nx@e2e');
      sh(repo, 'git add -A');
      sh(
        repo,
        'git -c user.name=Person -c user.email=person@example.com commit -q -m "Add graph-rag kit"',
      );
      sh(repo, `git remote add origin ${origin}`);
      sh(repo, 'git push -q -u origin main');
      expect(
        execFileSync('git', ['--git-dir', origin, 'log', '--format=%s'], {
          encoding: 'utf8',
        }).trim(),
      ).toContain('Add graph-rag kit');

      // What nx add installed.
      for (const path of [
        'AGENTS.md',
        'CLAUDE.md',
        'prompts/0.1-bootstrap.md',
        'schemas/manifest.schema.json',
        '.agents/skills/preflight/SKILL.md',
        '.claude/agents/verifier.md',
        '.github/workflows/capabilities-checks.yml',
        'project.json',
        'skills-lock.json',
      ])
        expect(existsSync(join(repo, path)), path).toBe(true);
      // From the packaged template: .env must never be committed.
      const ignore = readFileSync(join(repo, '.gitignore'), 'utf8');
      expect(ignore).toMatch(/^\.env$/m);
      expect(ignore).toMatch(/^!\.env\.example$/m);
      expect(existsSync(join(repo, '.env.example'))).toBe(true);
      const record = JSON.parse(
        readFileSync(join(repo, 'kit-install.json'), 'utf8'),
      );
      expect(record).toMatchObject({
        package: '@graph-rag-kit/nx',
        version: '0.0.0-e2e',
        packageManager: pm,
      });
      expect(
        readFileSync(
          join(repo, '.github/workflows/capabilities-checks.yml'),
          'utf8',
        ),
      ).toContain(pm === 'pnpm' ? 'pnpm install --frozen-lockfile' : 'npm ci');

      // The kit's commands, from the workspace.
      const preflight = run(
        repo,
        'npx --no kit-tools preflight --phase bootstrap',
      );
      expect(preflight.out).toContain('ok    nx workspace');
      expect(preflight.out).toContain('ok    kit: @graph-rag-kit/nx 0.0.0-e2e');
      expect(run(repo, 'npx --no kit-tools status').out).toContain(
        'Follow prompts/0.1-bootstrap.md',
      );
      expect(run(repo, 'npx --no kit-graph help').code).toBe(0);

      // Prompt 0.1 writes the config; then the gates pass through the
      // capabilities:ci target.
      sh(
        repo,
        "SOURCE_REPO_1_URL=https://github.com/example-org/invoicing-api SOURCE_REPO_1_ROLE=backend SNAPSHOTS='1.0=main' npx --no kit-tools config-from-env",
      );
      const ci = run(repo, 'npx nx run capabilities:ci --skip-nx-cache');
      expect(ci.out).toContain('ok    check-kit-files');
      expect(ci.code).toBe(0);
      // Phase 8 (D41): the pinned buf comes with the plugin, found by the
      // bundled kit-tools (the rest of this preflight fails: no snapshots).
      expect(
        run(repo, 'npx --no kit-tools preflight --phase contracts').out,
      ).toContain('ok    buf: 1.76.0');

      // A hand edit to a kit-owned file fails the gates; init restores it.
      writeFileSync(join(repo, 'prompts', 'continue-flow.md'), 'edited\n');
      const edited = run(repo, 'npx --no kit-tools ci');
      expect(edited.code).toBe(1);
      expect(edited.out).toContain('prompts/continue-flow.md: differs');
      sh(repo, 'npx nx g @graph-rag-kit/nx:init');
      expect(run(repo, 'npx --no kit-tools ci').code).toBe(0);
    },
    900_000,
  );
});

/** The rule ids of each file's lint errors, from ESLint's stylish output. */
function lintErrors(out: string, root: string): Record<string, string[]> {
  const found: Record<string, string[]> = {};
  let file: string | undefined;
  // Nx passes ESLint's colours through.
  for (const line of out.replace(/\x1b\[[0-9;]*m/g, '').split('\n')) {
    const path = line.trim();
    if (path.startsWith(`${root}/`)) file = path.slice(root.length + 1);
    const error = /^\s+\d+:\d+\s+error\s+.*\s(\S+)\s*$/.exec(line);
    if (file && error) (found[file] ??= []).push(error[1]!);
  }
  return found;
}

type Probes = Record<string, [string, string[]]>;

/** An Angular component with its template in an .html file of its own. */
function ngComponent(
  probes: Probes,
  rel: string,
  metadata: string,
  rules: string[],
  { body = '', html = '<p>probe</p>\n', htmlRules = [] as string[] } = {},
) {
  const name = rel.replace(/^.*\//, '').replace(/\.ts$/, '');
  const used = [
    'ChangeDetectionStrategy',
    'EventEmitter',
    'HostBinding',
    'Input',
    'Output',
  ].filter((n) => `${metadata}${body}`.includes(n));
  probes[rel] = [
    [
      `import { ${['Component', ...used].join(', ')} } from '@angular/core';`,
      '',
      '@Component({',
      `  selector: 'app-${name}',`,
      `  templateUrl: './${name}.html',`,
      ...(metadata ? [`  ${metadata},`] : []),
      '})',
      `export class Probe${name.replace(/-/g, '')} {${body}}`,
      '',
    ].join('\n'),
    rules,
  ];
  probes[rel.replace(/\.ts$/, '.html')] = [html, htmlRules];
}

/**
 * D31's rules for each framework, as probe files: each breaks one rule and
 * must fail lint with exactly that rule's id; the files mapped to [] must
 * pass. Every probe with behaviour gets a spec beside it that satisfies the
 * spec and marble rules, unless the probe is about those.
 */
function probesFor(framework: string): Probes {
  const tsx = framework === 'react' || framework === 'next';
  const probes: Probes = {
    // A screen and a store that reach a transport themselves. The store's
    // comment cannot switch the rule off.
    'src/app/invoices/invoices-screen.ts': [
      framework === 'angular'
        ? "import { HttpClient } from '@angular/common/http';\n\nexport const client = HttpClient;\n"
        : "import axios from 'axios';\n\nexport const load = () => axios.get('/api/invoices');\n",
      ['no-restricted-imports'],
    ],
    'src/app/invoices/invoices.store.ts': [
      "// eslint-disable-next-line no-restricted-imports\nimport { createClient } from '@connectrpc/connect';\n\nexport const client = createClient;\n",
      ['no-restricted-imports'],
    ],
    // The API client may.
    'src/app/api/invoices-api.ts': [
      [
        "import { createClient } from '@connectrpc/connect';",
        ...(framework === 'angular'
          ? ["import { HttpClient } from '@angular/common/http';"]
          : ["import axios from 'axios';"]),
        '',
        `export const transports = [createClient, ${framework === 'angular' ? 'HttpClient' : 'axios'}];`,
        "export const listInvoices = () => fetch('/api/invoices');",
        '',
      ].join('\n'),
      [],
    ],
    // It hands out no transport and holds no screen.
    'src/app/api/index.ts': [
      "export { createClient } from '@connectrpc/connect';\n",
      ['no-restricted-syntax'],
    ],
    // Code generated for a transport is not linted.
    'src/app/api/generated/invoice_pb.ts': [
      '/* eslint-disable */\nexport const raw: any = (value: any) => value;\n',
      [],
    ],
    // Nor through import() of a file inside it (review of 5g).
    'src/app/probe/dynamic-client.ts': [
      "export const load = async () =>\n  (await import('../api/invoices-api')).listInvoices();\n",
      ['no-restricted-syntax'],
    ],
    'src/app/probe/network-global.ts': [
      "export const load = () => fetch('/api/invoices');\n",
      ['no-restricted-globals'],
    ],
    'src/app/probe/network-member.ts': [
      "export const load = () => (window as Window).fetch('/api/invoices');\n",
      ['no-restricted-syntax'],
    ],
    'src/app/probe/shadowed.ts': [
      "declare const fetch: (url: string) => Promise<unknown>;\n\nexport const load = () => fetch('/api/invoices');\n",
      ['no-restricted-syntax'],
    ],
    'src/app/probe/required.ts': [
      "declare function require(id: string): unknown;\n\nexport const ajax = () => require('rxjs/ajax');\n",
      ['no-restricted-syntax', 'no-restricted-syntax'],
    ],
    'src/app/probe/dynamic-import.ts': [
      "export const load = () => import('axios');\n",
      ['no-restricted-syntax'],
    ],
    'src/app/probe/deep-api.ts': [
      "import { listInvoices } from '../api/invoices-api';\n\nexport const load = listInvoices;\n",
      ['no-restricted-imports'],
    ],
    'src/app/probe/web-socket.ts': [
      "import { webSocket } from 'rxjs/webSocket';\n\nexport const socket = () => webSocket('/live');\n",
      ['no-restricted-imports'],
    ],
    'src/app/probe/stub.ts': [
      "import { InvoiceService } from './invoice_pb';\n\nexport const service = InvoiceService;\n",
      ['no-restricted-imports'],
    ],
    'src/app/probe/other-state.ts': [
      `import * as other from '${{ angular: '@ngrx/store', react: 'zustand', next: '@tanstack/react-query', vue: 'vuex' }[framework]}';\n\nexport const state = other;\n`,
      ['no-restricted-imports'],
    ],
    'src/app/probe/explicit-any.ts': [
      'export const parse = (value: any) => value;\n',
      ['no-restricted-syntax'],
    ],
    'src/app/probe/ts-comment.ts': [
      '// @ts-expect-error: untyped\nexport const parse = (value) => value;\n',
      ['no-warning-comments'],
    ],
    'src/app/probe/arbitrary.ts': [
      "export const tone = () => 'block p-[13px]';\n",
      ['no-restricted-syntax'],
    ],
    'src/app/probe/long.ts': [
      `export const size = () => 0;\n${Array.from({ length: 201 }, (_, i) => `export const v${i} = ${i};`).join('\n')}\n`,
      ['max-lines'],
    ],
    'src/app/probe/module.mjs': [
      'export const value = 1;\n',
      ['no-restricted-syntax'],
    ],
    // Found by the review of the fourth pull request: each passed before.
    'src/app/probe/node-http.ts': [
      "import { get } from 'node:https';\n\nexport const load = (url: string) => get(url);\n",
      ['no-restricted-imports'],
    ],
    'src/app/probe/undici.ts': [
      "import { fetch } from 'undici';\n\nexport const load = () => fetch('/api/invoices');\n",
      ['no-restricted-imports', 'no-restricted-syntax'],
    ],
    'src/app/probe/doc-comment.ts': [
      '/// @ts-expect-error: untyped\nexport const parse = (value) => value;\n',
      ['no-warning-comments'],
    ],
    'src/app/probe/stylesheet.ts': [
      "import './probe.css';\n\nexport const value = 1;\n",
      ['no-restricted-imports'],
    ],
    'src/app/probe/style-assignment.ts': [
      "export const paint = (el: HTMLElement) => {\n  el.style.display = 'block';\n};\n",
      ['no-restricted-syntax'],
    ],
    // Raw HTML (D31), except in the chat designs preview, which ci compares
    // with what chat-preview writes and lint does not read (D36).
    'src/app/probe/raw-html.ts': [
      'export const paint = (el: HTMLElement, html: string) => {\n  el.innerHTML = html;\n};\n',
      ['no-restricted-syntax'],
    ],
    'src/app/preview/probe.ts': [
      'export const paint = (el: HTMLElement, html: string) => {\n  el.innerHTML = html;\n};\n',
      [],
    ],
    'src/app/probe/raw-html-set.ts': [
      "export const paint = (el: HTMLElement, html: string) => {\n  Reflect.set(el, 'innerHTML', html);\n};\n",
      ['no-restricted-syntax'],
    ],
    // The preview is a picture for review, never a part of the app (D36).
    'src/app/probe/uses-preview.ts': [
      "import { CHAT_DESIGNS } from '../preview/designs';\n\nexport const designs = CHAT_DESIGNS;\n",
      ['no-restricted-syntax'],
    ],
    'src/app/probe/alias.ts': [
      `import { ${{ angular: "Component as Cmp } from '@angular/core'", react: "createElement as ce } from 'react'", next: "createElement as ce } from 'react'", vue: "defineComponent as dc } from 'vue'" }[framework]};\n\nexport const made = ${{ angular: 'Cmp', react: 'ce', next: 'ce', vue: 'dc' }[framework]};\n`,
      ['no-restricted-syntax'],
    ],
    'lib/outside.ts': [
      'export const load = () => 1;\n',
      ['no-restricted-syntax'],
    ],
    'src/app/probe/untested.ts': [
      'export const total = (a: number, b: number) => a + b;\n',
      [],
    ],
    'src/app/probe/untested.spec.ts': [
      'export {};\n',
      ['graph-rag-kit/spec-file'],
    ],
    // A spec per unit, and marble tests for code with RxJS streams.
    'src/app/probe/no-spec.ts': [
      'export const total = (a: number, b: number) => a + b;\n',
      ['graph-rag-kit/spec-file'],
    ],
    'src/app/probe/stream.ts': [
      "import { map, type Observable } from 'rxjs';\n\nexport const double = (source: Observable<number>) => source.pipe(map((n) => n * 2));\n",
      [],
    ],
    'src/app/probe/stream.spec.ts': [
      "import { describe, expect, it } from 'vitest';\nimport { double } from './stream';\n\ndescribe('double', () => {\n  it('exists', () => expect(double).toBeTruthy());\n});\n",
      ['graph-rag-kit/marble-tests'],
    ],
  };
  if (framework === 'angular') {
    // The app config may provide the HTTP client (written by the caller).
    probes['src/app/probe/xhr.ts'] = [
      "import { XhrFactory } from '@angular/common';\n\nexport const factory = XhrFactory;\n",
      ['no-restricted-imports'],
    ];
    probes['src/app/probe/http-mutation.ts'] = [
      "import { httpMutation } from '@angular-architects/ngrx-toolkit';\n\nexport const mutation = httpMutation;\n",
      ['no-restricted-imports'],
    ];
    probes['src/app/api/screen.ts'] = [
      "import { Component } from '@angular/core';\n\n@Component({ selector: 'app-api-screen', templateUrl: './screen.html' })\nexport class ApiScreen {}\n",
      ['no-restricted-syntax'],
    ];
    probes['src/app/api/screen.html'] = ['<p>k</p>\n', []];
    ngComponent(
      probes,
      'src/app/probe/not-standalone.ts',
      'standalone: false',
      ['@angular-eslint/prefer-standalone'],
    );
    ngComponent(
      probes,
      'src/app/probe/eager.ts',
      'changeDetection: ChangeDetectionStrategy.Eager',
      ['@angular-eslint/prefer-on-push-component-change-detection'],
    );
    ngComponent(
      probes,
      'src/app/probe/decorator-input.ts',
      '',
      ['@angular-eslint/prefer-signals'],
      { body: ' @Input() total = 0; ' },
    );
    ngComponent(
      probes,
      'src/app/probe/inputs-metadata.ts',
      "inputs: ['total']",
      ['@angular-eslint/no-inputs-metadata-property'],
      { body: ' total = 0; ' },
    );
    ngComponent(probes, 'src/app/probe/queries-metadata.ts', 'queries: {}', [
      '@angular-eslint/no-queries-metadata-property',
    ]);
    ngComponent(
      probes,
      'src/app/probe/component-styles.ts',
      "styles: 'p { color: red; }'",
      ['no-restricted-syntax'],
    );
    ngComponent(probes, 'src/app/probe/structural.ts', '', [], {
      body: ' protected readonly open = true; ',
      html: '<!-- eslint-disable -->\n<p *ngIf="open">e</p>\n',
      htmlRules: ['@angular-eslint/template/prefer-control-flow'],
    });
    ngComponent(probes, 'src/app/probe/template-any.ts', '', [], {
      body: ' protected readonly total = 1; ',
      html: '<p>{{ $any(total).amount }}</p>\n',
      htmlRules: ['@angular-eslint/template/no-any'],
    });
    ngComponent(probes, 'src/app/probe/inline-style.ts', '', [], {
      html: '<p style="color: red">i</p>\n',
      htmlRules: ['@angular-eslint/template/no-inline-styles'],
    });
    ngComponent(probes, 'src/app/probe/inner-html.ts', '', [], {
      body: " protected readonly html = ''; ",
      html: '<div [innerHTML]="html"></div>\n',
      htmlRules: ['no-restricted-syntax'],
    });
    ngComponent(probes, 'src/app/probe/inner-html-case.ts', '', [], {
      body: " protected readonly html = ''; ",
      html: '<div [innerHtml]="html"></div>\n',
      htmlRules: ['no-restricted-syntax'],
    });
    ngComponent(probes, 'src/app/probe/async-pipe.ts', '', [], {
      body: ' protected readonly total = null; ',
      html: '<p>{{ total | async }}</p>\n',
      htmlRules: ['no-restricted-syntax'],
    });
    ngComponent(probes, 'src/app/probe/long-template.ts', '', [], {
      html: `${Array.from({ length: 201 }, (_, i) => `<p>Line ${i}</p>`).join('\n')}\n`,
      htmlRules: ['max-lines'],
    });
    ngComponent(
      probes,
      'src/app/probe/decorator-output.ts',
      '',
      ['@angular-eslint/prefer-output-emitter-ref'],
      { body: ' @Output() readonly changed = new EventEmitter<number>(); ' },
    );
    ngComponent(
      probes,
      'src/app/probe/subscribe.ts',
      '',
      ['no-restricted-syntax'],
      {
        body: ' private readonly feed = { subscribe: () => undefined }; constructor() { this.feed.subscribe(); } ',
      },
    );
    ngComponent(
      probes,
      'src/app/probe/host-style.ts',
      "host: { style: 'display: block' }",
      ['no-restricted-syntax'],
    );
    ngComponent(
      probes,
      'src/app/probe/host-binding.ts',
      '',
      ['no-restricted-syntax'],
      {
        body: " @HostBinding('style.display') protected readonly display = 'block'; ",
      },
    );
    ngComponent(
      probes,
      'src/app/probe/metadata-spread.ts',
      '...{ standalone: true }',
      ['no-restricted-syntax'],
    );
    probes['src/app/probe/far-template.ts'] = [
      "import { Component } from '@angular/core';\n\n@Component({ selector: 'app-far', templateUrl: '../ui/far.html' })\nexport class Far {}\n",
      ['no-restricted-syntax'],
    ];
    probes['src/app/probe/namespace.store.ts'] = [
      "import * as ngrx from '@ngrx/signals';\n\nexport const InvoicesStore = ngrx.signalStore(ngrx.withState({ ids: [] as string[] }));\n",
      ['no-restricted-syntax'],
    ];
    probes['src/app/probe/own-devtools.store.ts'] = [
      "import { signalStore, withState } from '@ngrx/signals';\n\nconst withDevtools = (name: string) => withState({ name });\n\nexport const InvoicesStore = signalStore(withDevtools('invoices'));\n",
      ['no-restricted-syntax'],
    ];
    probes['src/app/api/store.ts'] = [
      "import { signalStore, withState } from '@ngrx/signals';\n\nexport const ApiStore = signalStore(withState({}));\n",
      ['no-restricted-syntax'],
    ];
    probes['src/app/api/devtools.ts'] = [
      "export { withDevtools } from '@angular-architects/ngrx-toolkit';\n",
      ['no-restricted-imports'],
    ];
    probes['src/app/api/types.ts'] = [
      "export * from './generated/types';\n",
      ['no-restricted-syntax'],
    ];
    probes['src/app/probe/inline-template.ts'] = [
      "import { Component } from '@angular/core';\n\n@Component({ selector: 'app-inline', template: '<p>x</p>' })\nexport class Inline {}\n",
      ['no-restricted-syntax'],
    ];
    probes['src/app/probe/component-rxjs.ts'] = [
      "import { Component } from '@angular/core';\nimport { of } from 'rxjs';\n\n@Component({ selector: 'app-component-rxjs', templateUrl: './component-rxjs.html' })\nexport class ComponentRxjs {\n  protected readonly values = of(1);\n}\n",
      ['no-restricted-syntax'],
    ];
    probes['src/app/probe/component-rxjs.html'] = ['<p>r</p>\n', []];
    // Stores connect the DevTools through the kit's file (D32).
    probes['src/app/probe/no-devtools.store.ts'] = [
      "import { signalStore, withState } from '@ngrx/signals';\n\nexport const InvoicesStore = signalStore(withState({ ids: [] as string[] }));\n",
      ['no-restricted-syntax'],
    ];
    probes['src/app/probe/devtools-direct.store.ts'] = [
      "import { signalStore, withState } from '@ngrx/signals';\nimport { withDevtools } from '@angular-architects/ngrx-toolkit';\n\nexport const InvoicesStore = signalStore(withDevtools('invoices'), withState({ ids: [] as string[] }));\n",
      ['no-restricted-imports'],
    ];
    probes['src/app/probe/devtools.store.ts'] = [
      "import { signalStore, withState } from '@ngrx/signals';\nimport { withDevtools } from '../devtools';\n\nexport const InvoicesStore = signalStore(withDevtools('invoices'), withState({ ids: [] as string[] }));\n",
      [],
    ];
    probes['src/app/ui/card.ts'] = [
      "import { Component } from '@angular/core';\n\n@Component({ selector: 'app-card', templateUrl: './card.html' })\nexport class Card {}\n",
      [],
    ];
    probes['src/app/ui/card.html'] = [
      '<div class="rounded-sm border p-4">A fixed text</div>\n',
      ['graph-rag-kit/ui-projection'],
    ];
  }
  if (tsx) {
    probes['src/app/api/screen.tsx'] = [
      'export const ApiScreen = () => <p>k</p>;\n',
      ['no-restricted-syntax'],
    ];
    probes['src/app/probe/class-component.tsx'] = [
      "import { Component } from 'react';\n\nexport class Old extends Component {\n  override render() {\n    return <p>old</p>;\n  }\n}\n",
      ['no-restricted-syntax'],
    ];
    probes['src/app/probe/style-prop.tsx'] = [
      "export function Styled() {\n  return <p style={{ display: 'block' }}>s</p>;\n}\n",
      ['no-restricted-syntax'],
    ];
    probes['src/app/probe/conditional-hook.tsx'] = [
      "import { useState } from 'react';\n\nexport function Conditional({ on }: { on: boolean }) {\n  if (on) {\n    useState(0);\n  }\n  return <p>c</p>;\n}\n",
      ['react-hooks/rules-of-hooks'],
    ];
    probes['src/app/probe/css-module.tsx'] = [
      "import styles from './card.module.css';\n\nexport function Styled() {\n  return <p className={styles['card']}>s</p>;\n}\n",
      ['no-restricted-imports'],
    ];
    probes['src/app/probe/dangerous.tsx'] = [
      'export const Raw = ({ html }: { html: string }) => (\n  <div dangerouslySetInnerHTML={{ __html: html }} />\n);\n',
      ['no-restricted-syntax'],
    ];
    probes['src/app/probe/srcdoc.tsx'] = [
      'export const Framed = ({ html }: { html: string }) => <iframe title="f" srcdoc={html} />;\n',
      ['no-restricted-syntax'],
    ];
    probes['src/app/probe/spread-style.tsx'] = [
      "export const Spread = () => <p {...{ style: { display: 'block' } }}>s</p>;\n",
      ['no-restricted-syntax'],
    ];
    probes['src/app/probe/element-style.ts'] = [
      "import { createElement } from 'react';\n\nexport const Made = () => createElement('p', { style: { display: 'block' } });\n",
      ['no-restricted-syntax'],
    ];
    probes['src/app/probe/invoice-error-boundary.tsx'] = [
      "import { Component, type ReactNode } from 'react';\n\nexport class InvoiceErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {\n  override state = { failed: false };\n\n  static getDerivedStateFromError() {\n    return { failed: true };\n  }\n\n  override render() {\n    return this.state.failed ? <p>Something went wrong.</p> : this.props.children;\n  }\n}\n",
      [],
    ];
    probes['src/app/probe/module.jsx'] = [
      'export const value = 1;\n',
      ['no-restricted-syntax'],
    ];
    probes['src/app/ui/card.tsx'] = [
      'export function Card() {\n  return <div className="rounded-sm border p-4">A fixed text</div>;\n}\n',
      ['graph-rag-kit/ui-projection'],
    ];
  }
  if (framework === 'vue') {
    probes['src/app/api/Screen.vue'] = [
      '<script setup lang="ts"></script>\n\n<template>\n  <p>k</p>\n</template>\n',
      ['no-restricted-syntax'],
    ];
    probes['src/app/probe/PlainScript.vue'] = [
      '<script setup>\nconst label = 1;\n</script>\n\n<template>\n  <p>{{ label }}</p>\n</template>\n',
      ['vue/block-lang'],
    ];
    probes['src/app/probe/OptionsApi.vue'] = [
      '<script lang="ts">\nexport default {\n  data: () => ({ label: 1 }),\n};\n</script>\n\n<template>\n  <p>{{ label }}</p>\n</template>\n',
      ['vue/component-api-style'],
    ];
    probes['src/app/probe/RuntimeProps.vue'] = [
      '<script setup lang="ts">\nconst props = defineProps({ total: Number });\n</script>\n\n<template>\n  <p>{{ props.total }}</p>\n</template>\n',
      ['vue/define-props-declaration'],
    ];
    probes['src/app/probe/InlineStyle.vue'] = [
      '<script setup lang="ts"></script>\n\n<template>\n  <p style="color: red">\n    i\n  </p>\n</template>\n',
      ['vue/no-static-inline-styles'],
    ];
    probes['src/app/probe/StyleBinding.vue'] = [
      '<script setup lang="ts">\nconst tone = { display: \'block\' };\n</script>\n\n<template>\n  <p :style="tone">\n    b\n  </p>\n</template>\n',
      ['vue/no-restricted-v-bind'],
    ];
    probes['src/app/probe/VHtml.vue'] = [
      '<script setup lang="ts">\nconst html = \'\';\n</script>\n\n<template>\n  <div v-html="html"></div>\n</template>\n',
      ['vue/no-v-html'],
    ];
    probes['src/app/probe/BoundHtml.vue'] = [
      '<script setup lang="ts">\nconst html = \'\';\n</script>\n\n<template>\n  <div :inner-h-t-m-l.camel="html"></div>\n</template>\n',
      ['vue/no-restricted-v-bind'],
    ];
    probes['src/app/probe/BoundHtmlObject.vue'] = [
      '<script setup lang="ts">\nconst html = \'\';\n</script>\n\n<template>\n  <div v-bind="{ innerHTML: html }"></div>\n</template>\n',
      ['vue/no-restricted-syntax'],
    ];
    probes['src/app/probe/StyleBlock.vue'] = [
      '<script setup lang="ts"></script>\n\n<template>\n  <p>s</p>\n</template>\n\n<style>\np {\n  display: block;\n}\n</style>\n',
      ['vue/no-restricted-block'],
    ];
    probes['src/app/probe/BoundArbitrary.vue'] = [
      '<script setup lang="ts"></script>\n\n<template>\n  <p :data-tone="\'p-[13px]\'">\n    a\n  </p>\n</template>\n',
      ['vue/no-restricted-syntax'],
    ];
    probes['src/app/probe/Escaped.vue'] = [
      '<!-- eslint-disable -->\n<script setup lang="ts">\nconst raw: any = 1;\n</script>\n\n<template>\n  <p>{{ raw }}</p>\n</template>\n',
      ['no-restricted-syntax'],
    ];
    probes['src/app/probe/BoundObject.vue'] = [
      '<script setup lang="ts"></script>\n\n<template>\n  <p v-bind="{ style: \'display: block\' }">\n    o\n  </p>\n</template>\n',
      ['vue/no-restricted-syntax'],
    ];
    probes['src/app/probe/legacy.ts'] = [
      "import { defineComponent } from 'vue';\n\nexport const Legacy = defineComponent({});\n",
      ['no-restricted-syntax'],
    ];
    probes['src/app/probe/module.tsx'] = [
      'export const value = 1;\n',
      ['no-restricted-syntax'],
    ];
    probes['src/app/ui/Card.vue'] = [
      '<script setup lang="ts"></script>\n\n<template>\n  <div class="rounded-sm border p-4">\n    A fixed text\n  </div>\n</template>\n',
      ['graph-rag-kit/ui-projection'],
    ];
  }
  return probes;
}

/** The spec every probe with behaviour gets, unless it is itself a probe: marble tests included. */
const PROBE_SPEC =
  "import { TestScheduler } from 'rxjs/testing';\nimport { expect, it } from 'vitest';\n\nit('runs', () => {\n  new TestScheduler((a, b) => expect(a).toEqual(b)).run(() => undefined);\n});\n";

/**
 * D31's rules and the API client seam (D36) in the real app: with a team
 * entry before the kit's block that turns every probed rule off, each probe
 * still fails lint with exactly its rule's id, and nothing else fails. Then
 * ci reads the lint settings in effect.
 */
function rulesProbe(repo: string, framework: string) {
  const app = join(repo, 'apps', 'redesign-web');
  const probes = probesFor(framework);
  const configPath = join(app, 'src', 'app', 'app.config.ts');
  const config =
    framework === 'angular' ? readFileSync(configPath, 'utf8') : null;
  if (config !== null) {
    expect(config).toContain('providers: [');
    writeFileSync(
      configPath,
      // It may provide the HTTP client, and exports appConfig only.
      `import { provideHttpClient } from '@angular/common/http';\n${config.replace('providers: [', 'providers: [provideHttpClient(), ')}\nexport const extra = 1;\n`,
    );
  }
  const written = new Set<string>();
  const write = (rel: string, text: string) => {
    mkdirSync(join(app, rel, '..'), { recursive: true });
    writeFileSync(join(app, rel), text);
    written.add(rel);
  };
  for (const [rel, [text]] of Object.entries(probes)) write(rel, text);
  for (const rel of Object.keys(probes)) {
    if (!/\.(ts|tsx|vue)$/.test(rel) || /\.spec\.tsx?$/.test(rel)) continue;
    if (rel.includes('/generated/') || rel.endsWith('no-spec.ts')) continue;
    if (!rel.startsWith('src/')) continue;
    const spec = rel.replace(/\.(ts|tsx|vue)$/, '.spec.ts');
    if (!(spec in probes)) write(spec, PROBE_SPEC);
  }
  // A team entry before the kit's block that turns every probed rule off:
  // the kit's block still decides.
  const lintConfigPath = join(app, 'eslint.config.mjs');
  const lintConfig = readFileSync(lintConfigPath, 'utf8');
  const probed = [
    ...new Set(Object.values(probes).flatMap(([, rules]) => rules)),
  ];
  const marker = '  // graph-rag kit: token-only Tailwind';
  expect(lintConfig).toContain(marker);
  const globs = {
    angular: "'src/**/*.ts', 'src/**/*.html'",
    react: "'src/**/*.ts', 'src/**/*.tsx'",
    next: "'src/**/*.ts', 'src/**/*.tsx'",
    vue: "'src/**/*.ts', 'src/**/*.vue'",
  }[framework];
  const team = `  { files: [${globs}], rules: { ${probed.map((id) => `'${id}': 'off'`).join(', ')} } },\n`;
  writeFileSync(lintConfigPath, lintConfig.replace(marker, team + marker));
  const ciWithProbes = run(repo, 'npx --no kit-tools ci');
  expect(ciWithProbes.out).toContain('ok    check-redesign-web');
  // With probes in src/app/api/ and no screens brief yet, the client
  // cannot be generated (D36).
  expect(ciWithProbes.out).toContain('FAIL  check-api-client');
  expect(ciWithProbes.out).toContain(
    'apps/redesign-web/src/app/api cannot be generated now: redesign/screens/brief.json is missing',
  );
  const lint = run(repo, 'npx nx run redesign-web:lint --skip-nx-cache');
  expect(lint.code, lint.out).toBe(1);
  const found = lintErrors(lint.out, app);
  for (const [rel, [, rules]] of Object.entries(probes))
    expect(found[rel] ?? [], `${rel}\n${lint.out}`).toEqual(rules);
  if (config !== null)
    expect(found['src/app/app.config.ts'], lint.out).toEqual([
      'no-restricted-syntax',
    ]);
  // Nothing else fails: not the shell, not a probe's spec.
  for (const rel of Object.keys(found))
    if (rel !== 'src/app/app.config.ts')
      expect(rel in probes, `${rel}\n${lint.out}`).toBe(true);
  for (const rel of written) rmSync(join(app, rel), { force: true });
  for (const dir of [
    'src/app/invoices',
    'src/app/api',
    'src/app/probe',
    'src/app/ui',
    'lib',
  ])
    rmSync(join(app, dir), { recursive: true, force: true });
  if (config !== null) writeFileSync(configPath, config);

  // ci reads the lint settings in effect, not only the text (review of 5f).
  const stylePath = join(
    app,
    framework === 'next' ? 'src/app/global.css' : 'src/styles.css',
  );
  const style = readFileSync(stylePath, 'utf8');
  const projectPath = join(app, 'project.json');
  const project = readFileSync(projectPath, 'utf8');
  const nested = join(app, 'src', 'app', 'nested');
  const drifts: [string, () => void, string][] = [
    [
      'a utility of its own in the stylesheet',
      () =>
        writeFileSync(
          stylePath,
          `${style}\n@utility brand-card {\n  padding: 1rem;\n}\n`,
        ),
      'adds theme values, utilities, plugins or colours',
    ],
    [
      'lint options in project.json',
      () => {
        const json = JSON.parse(project);
        json.targets.lint = { options: { args: ['--quiet'] } };
        writeFileSync(projectPath, JSON.stringify(json, null, 2));
      },
      'the lint target is set by hand',
    ],
    [
      'a nested config',
      () => {
        mkdirSync(nested, { recursive: true });
        writeFileSync(
          join(nested, 'eslint.config.mjs'),
          'export default [];\n',
        );
        writeFileSync(join(nested, 'loose.ts'), 'export const loose = 1;\n');
      },
      'ESLint reads apps/redesign-web/src/app/nested/eslint.config.mjs',
    ],
    [
      'an ignores entry',
      () =>
        writeFileSync(
          lintConfigPath,
          lintConfig.replace(
            marker,
            `  { ignores: ['src/app/**'] },\n${marker}`,
          ),
        ),
      'lint ignores apps/redesign-web/src/app/',
    ],
    [
      'an entry pushed after the array',
      () =>
        writeFileSync(
          lintConfigPath,
          lintConfig.replace(
            /export default (\w+);/,
            "$1.push({ rules: { 'no-restricted-globals': 'off' } });\nexport default $1;",
          ),
        ),
      'no-restricted-globals differ from the kit',
    ],
    [
      'another config file',
      () =>
        writeFileSync(join(app, 'eslint.config.js'), 'export default [];\n'),
      'ESLint reads apps/redesign-web/eslint.config.js',
    ],
  ];
  for (const [what, drift, problem] of drifts) {
    drift();
    const ci = run(repo, 'npx --no kit-tools ci');
    expect(ci.code, what).toBe(1);
    expect(ci.out, what).toContain(problem);
    writeFileSync(lintConfigPath, lintConfig);
    writeFileSync(stylePath, style);
    writeFileSync(projectPath, project);
    rmSync(join(app, 'eslint.config.js'), { force: true });
    rmSync(nested, { recursive: true, force: true });
  }
  expect(run(repo, 'npx --no kit-tools ci').code).toBe(0);
}

/**
 * A screen written as frontend-rules-angular and ngrx-signalstore say, over
 * the generated API client (D36): the store injects API_CLIENT, its specs
 * give stand-ins from createMockApi (the marble test of rxMethod
 * included), and it passes lint and its specs. The DevTools are in a
 * development build and out of a production one (D32).
 */
function angularScreenProbe(repo: string) {
  const app = join(repo, 'apps', 'redesign-web');
  const files: Record<string, string> = {
    'src/app/resolve-a-billing-query/invoices.store.ts': `import { computed, inject } from '@angular/core';
import {
  patchState,
  signalStore,
  withComputed,
  withMethods,
  withState,
} from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import {
  catchError,
  debounceTime,
  distinctUntilChanged,
  EMPTY,
  from,
  pipe,
  switchMap,
  tap,
} from 'rxjs';
import { RESOLVE_A_BILLING_QUERY_API, type Invoice } from '../api';
import { withDevtools } from '../devtools';

interface InvoiceState {
  invoice: Invoice | null;
  loading: boolean;
  error: string | null;
}

const initialState: InvoiceState = {
  invoice: null,
  loading: false,
  error: null,
};

export const InvoiceStore = signalStore(
  withDevtools('invoice'),
  withState(initialState),
  withComputed(({ invoice }) => ({
    credited: computed(() => invoice()?.creditedAmount ?? 0),
  })),
  withMethods((store, api = inject(RESOLVE_A_BILLING_QUERY_API)) => ({
    async credit(amount: number): Promise<void> {
      const invoice = store.invoice();
      if (!invoice) return;
      patchState(store, { loading: true, error: null });
      try {
        await api.issueCreditNote({ id: invoice.id, body: { amount } });
        patchState(store, {
          invoice: await api.getInvoice({ id: invoice.id }),
          loading: false,
        });
      } catch (error) {
        patchState(store, { loading: false, error: String(error) });
      }
    },
    find: rxMethod<string>(
      pipe(
        debounceTime(300),
        distinctUntilChanged(),
        tap(() => patchState(store, { loading: true })),
        switchMap((id) =>
          from(api.getInvoice({ id })).pipe(
            tap((invoice) => patchState(store, { invoice, loading: false })),
            catchError((error: unknown) => {
              patchState(store, { loading: false, error: String(error) });
              return EMPTY;
            }),
          ),
        ),
      ),
    ),
  })),
);
`,
    'src/app/resolve-a-billing-query/invoices.store.spec.ts': `import { Injector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { patchState } from '@ngrx/signals';
import { unprotected } from '@ngrx/signals/testing';
import { TestScheduler } from 'rxjs/testing';
import { describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  type ApiClient,
  createMockApi,
  RESOLVE_A_BILLING_QUERY_API,
} from '../api';
import { InvoiceStore } from './invoices.store';

const storeWith = (api: ApiClient) => {
  TestBed.configureTestingModule({
    providers: [
      InvoiceStore,
      { provide: RESOLVE_A_BILLING_QUERY_API, useValue: api },
    ],
  });
  return TestBed.inject(InvoiceStore);
};

describe('InvoiceStore', () => {
  it('finds an invoice once the user stops typing', async () => {
    const api = createMockApi();
    const getInvoice = vi.spyOn(api, 'getInvoice');
    const store = storeWith(api);
    const injector = TestBed.inject(Injector);
    new TestScheduler((actual, expected) =>
      expect(actual).toEqual(expected),
    ).run(({ cold, flush }) => {
      store.find(cold('a 100ms b 400ms |', { a: 'id', b: 'id-1' }), {
        injector,
      });
      flush();
    });
    expect(getInvoice).toHaveBeenCalledExactlyOnceWith({ id: 'id-1' });
    await vi.waitFor(() => expect(store.invoice()?.id).toBe('id-1'));
  });

  it('credits the invoice it shows', async () => {
    const shown = await createMockApi().getInvoice({ id: 'id-1' });
    const store = storeWith(
      createMockApi({
        getInvoice: () => Promise.resolve({ ...shown, creditedAmount: 40 }),
      }),
    );
    patchState(unprotected(store), { invoice: { ...shown, creditedAmount: 0 } });
    expect(store.credited()).toBe(0);
    await store.credit(40);
    expect(store.credited()).toBe(40);
  });

  it('shows a call the backend refused', async () => {
    const store = storeWith(
      createMockApi({
        issueCreditNote: () =>
          Promise.reject(new ApiError(422, 'EP-0002', 'more than the total')),
      }),
    );
    patchState(unprotected(store), {
      invoice: await createMockApi().getInvoice({ id: 'id-1' }),
    });
    await store.credit(1000);
    expect(store.error()).toContain('more than the total');
  });
});
`,
    'src/app/resolve-a-billing-query/invoices.ts': `import { Component, inject } from '@angular/core';
import { InvoiceStore } from './invoices.store';

@Component({
  selector: 'app-invoices',
  templateUrl: './invoices.html',
  providers: [InvoiceStore],
})
export class Invoices {
  protected readonly store = inject(InvoiceStore);
}
`,
    'src/app/resolve-a-billing-query/invoices.html': `@if (store.credited()) {
  <p>Credited {{ store.credited() }}</p>
} @else {
  <p>Open invoices</p>
}
`,
    'src/app/resolve-a-billing-query/invoices.spec.ts': `import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { Invoices } from './invoices';

describe('Invoices', () => {
  it('reads the store, which the generated client serves', async () => {
    const fixture = TestBed.createComponent(Invoices);
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'invoices',
    );
  });
});
`,
  };
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(app, rel, '..'), { recursive: true });
    writeFileSync(join(app, rel), text);
  }
  const routesPath = join(app, 'src', 'app', 'app.routes.ts');
  const routes = readFileSync(routesPath, 'utf8');
  expect(routes).toContain("  { path: '', component: Start },\n");
  writeFileSync(
    routesPath,
    routes.replace(
      "  { path: '', component: Start },\n",
      "  { path: '', component: Start },\n  {\n    path: 'resolve-a-billing-query',\n    title: 'Billing queries',\n    loadComponent: () => import('./resolve-a-billing-query/invoices').then((m) => m.Invoices),\n  },\n",
    ),
  );
  const checks = run(
    repo,
    'npx nx run-many -t lint test build -p redesign-web --skip-nx-cache',
  );
  expect(checks.code, checks.out).toBe(0);
  const bundle = () =>
    execSync(
      `grep -rl __REDUX_DEVTOOLS_EXTENSION__ ${join(repo, 'dist', 'apps', 'redesign-web')} || true`,
      { encoding: 'utf8' },
    ).trim();
  expect(bundle(), 'production build').toBe('');
  const dev = run(
    repo,
    'npx nx run redesign-web:build:development --skip-nx-cache',
  );
  expect(dev.code, dev.out).toBe(0);
  expect(bundle(), 'development build').not.toBe('');
  writeFileSync(routesPath, routes);
  rmSync(join(app, 'src', 'app', 'resolve-a-billing-query'), {
    recursive: true,
    force: true,
  });
}

/** A module that reads the generated client as React, Next.js and Vue code imports it, and its spec. */
const CLIENT_USER: Record<string, string> = {
  'src/app/check-an-invoice/invoice-status.ts': `import { checkAnInvoiceApi, type InvoiceStatus } from '../api';

/** The status of one invoice, from the screen's view of the API client. */
export async function statusOf(id: string): Promise<InvoiceStatus> {
  return (await checkAnInvoiceApi.getInvoice({ id })).status;
}
`,
  'src/app/check-an-invoice/invoice-status.spec.ts': `import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, checkAnInvoiceApi, createMockApi } from '../api';
import { statusOf } from './invoice-status';

describe('statusOf', () => {
  afterEach(() => vi.restoreAllMocks());

  it('reads the status the client answers with', async () => {
    const invoice = await createMockApi().getInvoice({ id: 'a' });
    vi.spyOn(checkAnInvoiceApi, 'getInvoice').mockResolvedValue({
      ...invoice,
      status: 'Locked',
    });
    expect(await statusOf('a')).toBe('Locked');
  });

  it('passes on a call the backend refused', async () => {
    vi.spyOn(checkAnInvoiceApi, 'getInvoice').mockRejectedValue(
      new ApiError(404, 'EP-0001', 'no such invoice'),
    );
    await expect(statusOf('a')).rejects.toMatchObject({ status: 404 });
  });
});
`,
};

/** A screen that shows one invoice's status, read from ?id=, per framework: its files and the route that adds it. */
const ACCEPTANCE_SCREEN: Record<
  string,
  { files: Record<string, string>; route: [string, string, string] }
> = {
  angular: {
    files: {
      'src/app/check-an-invoice/check-an-invoice.ts': `import { Component, inject, resource } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { CHECK_AN_INVOICE_API } from '../api';

@Component({
  selector: 'app-check-an-invoice',
  templateUrl: './check-an-invoice.html',
})
export class CheckAnInvoice {
  private readonly api = inject(CHECK_AN_INVOICE_API);
  private readonly id =
    inject(ActivatedRoute).snapshot.queryParamMap.get('id') ?? '';
  protected readonly invoice = resource({
    loader: () => this.api.getInvoice({ id: this.id }),
  });
}
`,
      'src/app/check-an-invoice/check-an-invoice.html': `@if (invoice.error()) {
  <p role="status">No invoice with that id</p>
} @else if (invoice.hasValue()) {
  <p role="status">
    Invoice {{ invoice.value()?.number }} is {{ invoice.value()?.status }}
  </p>
} @else {
  <p role="status">Loading</p>
}
`,
      'src/app/check-an-invoice/check-an-invoice.spec.ts': `import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { CheckAnInvoice } from './check-an-invoice';

describe('CheckAnInvoice', () => {
  it('shows the status the client answers with', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(CheckAnInvoice);
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Invoice',
    );
  });
});
`,
    },
    route: [
      'src/app/app.routes.ts',
      "  { path: '', component: Start },\n",
      "  { path: '', component: Start },\n  {\n    path: 'check-an-invoice',\n    title: 'Check an invoice',\n    loadComponent: () =>\n      import('./check-an-invoice/check-an-invoice').then((m) => m.CheckAnInvoice),\n  },\n",
    ],
  },
  react: {
    files: {
      'src/app/check-an-invoice/check-an-invoice.tsx': `import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ApiError, checkAnInvoiceApi } from '../api';

export function CheckAnInvoice() {
  const [params] = useSearchParams();
  const [text, setText] = useState('Loading');
  useEffect(() => {
    checkAnInvoiceApi.getInvoice({ id: params.get('id') ?? '' }).then(
      (found) => setText(\`Invoice \${found.number} is \${found.status}\`),
      (error: unknown) =>
        setText(
          error instanceof ApiError && error.status === 404
            ? 'No invoice with that id'
            : 'Something went wrong',
        ),
    );
  }, [params]);
  return <p role="status">{text}</p>;
}
`,
      'src/app/check-an-invoice/check-an-invoice.spec.tsx': `import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { CheckAnInvoice } from './check-an-invoice';

describe('CheckAnInvoice', () => {
  it('shows the status the client answers with', async () => {
    render(
      <MemoryRouter initialEntries={['/check-an-invoice?id=a']}>
        <CheckAnInvoice />
      </MemoryRouter>,
    );
    expect(await screen.findByText(/Invoice number-1 is Open/)).toBeTruthy();
  });
});
`,
    },
    route: [
      'src/app/routes.tsx',
      "  { path: '/', element: <Start /> },\n",
      "  { path: '/', element: <Start /> },\n  {\n    path: '/check-an-invoice',\n    title: 'Check an invoice',\n    element: <CheckAnInvoice />,\n  },\n",
    ],
  },
  next: {
    files: {
      'src/app/check-an-invoice/data.ts': `import { cacheLife, cacheTag } from 'next/cache';
import { ApiError, checkAnInvoiceApi } from '../api';

/** The line the screen shows for an invoice id. */
export async function invoiceText(id: string): Promise<string> {
  'use cache';
  cacheLife('minutes');
  cacheTag(\`invoice-\${id}\`);
  try {
    const found = await checkAnInvoiceApi.getInvoice({ id });
    return \`Invoice \${found.number} is \${found.status}\`;
  } catch (error) {
    return error instanceof ApiError && error.status === 404
      ? 'No invoice with that id'
      : 'Something went wrong';
  }
}
`,
      'src/app/check-an-invoice/data.spec.ts': `import { describe, expect, it, vi } from 'vitest';
import { invoiceText } from './data';

vi.mock('next/cache');

describe('invoiceText', () => {
  it('reads the invoice through the client', async () => {
    expect(await invoiceText('a')).toBe('Invoice number-1 is Open');
  });
});
`,
      'src/app/check-an-invoice/page.tsx': `import { Suspense } from 'react';
import { invoiceText } from './data';

type Search = Promise<Record<string, string | string[] | undefined>>;

async function Status({ searchParams }: { searchParams: Search }) {
  const id = (await searchParams)['id'];
  return <p role="status">{await invoiceText(typeof id === 'string' ? id : '')}</p>;
}

export default function CheckAnInvoice({ searchParams }: { searchParams: Search }) {
  return (
    <Suspense fallback={<p role="status">Loading</p>}>
      <Status searchParams={searchParams} />
    </Suspense>
  );
}
`,
      'src/app/check-an-invoice/page.spec.tsx': `import { describe, expect, it } from 'vitest';
import CheckAnInvoice from './page';

describe('CheckAnInvoice', () => {
  it('is a page', () => {
    expect(typeof CheckAnInvoice).toBe('function');
  });
});
`,
    },
    route: [
      'src/app/screens.ts',
      'export const screens: { href: string; title: string }[] = [];',
      "export const screens: { href: string; title: string }[] = [\n  { href: '/check-an-invoice', title: 'Check an invoice' },\n];",
    ],
  },
  vue: {
    files: {
      'src/app/check-an-invoice/CheckAnInvoiceView.vue': `<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ApiError, checkAnInvoiceApi } from '../api';

const route = useRoute();
const text = ref('Loading');
onMounted(async () => {
  const id = route.query['id'];
  try {
    const found = await checkAnInvoiceApi.getInvoice({ id: typeof id === 'string' ? id : '' });
    text.value = \`Invoice \${found.number} is \${found.status}\`;
  } catch (error) {
    text.value =
      error instanceof ApiError && error.status === 404
        ? 'No invoice with that id'
        : 'Something went wrong';
  }
});
</script>

<template>
  <p role="status">{{ text }}</p>
</template>
`,
      'src/app/check-an-invoice/CheckAnInvoiceView.spec.ts': `import { describe, expect, it } from 'vitest';
import CheckAnInvoiceView from './CheckAnInvoiceView.vue';

describe('CheckAnInvoiceView', () => {
  it('is a component', () => {
    expect(CheckAnInvoiceView).toBeTruthy();
  });
});
`,
    },
    route: [
      'src/router/index.ts',
      "  { path: '/', name: 'start', component: StartView },\n",
      "  { path: '/', name: 'start', component: StartView },\n  {\n    path: '/check-an-invoice',\n    name: 'check-an-invoice',\n    meta: { title: 'Check an invoice' },\n    component: () => import('../app/check-an-invoice/CheckAnInvoiceView.vue'),\n  },\n",
    ],
  },
};

const ACCEPTANCE_SPEC = `import { expect, test } from '@playwright/test';
import { mockApi } from './support/mock-api';

test('shows an invoice the mock is told about', async ({ page }) => {
  await mockApi(page, [
    {
      method: 'getInvoice',
      args: { id: 'locked-1' },
      resolve: { id: 'locked-1', number: 'number-9', status: 'Locked' },
    },
  ]);
  await page.goto('/check-an-invoice?id=locked-1');
  await expect(page.getByRole('status')).toHaveText('Invoice number-9 is Locked');
});

test('says when the mock is told there is no such invoice', async ({ page }) => {
  await mockApi(page, [
    { method: 'getInvoice', args: { id: 'missing-1' }, reject: { status: 404 } },
  ]);
  await page.goto('/check-an-invoice?id=missing-1');
  await expect(page.getByRole('status')).toHaveText('No invoice with that id');
});
`;

/**
 * Answers an acceptance test sets for the mock reach the real app, in the
 * browser (Angular, React, Vue) and on the server (Next.js): a screen
 * reads an invoice through the generated client, and Playwright tells the
 * mock what to answer, in both themes.
 */
function acceptanceProbe(repo: string, framework: string) {
  const app = join(repo, 'apps', 'redesign-web');
  const probe = ACCEPTANCE_SCREEN[framework]!;
  for (const [rel, text] of Object.entries(probe.files)) {
    mkdirSync(join(app, rel, '..'), { recursive: true });
    writeFileSync(join(app, rel), text);
  }
  const [routeFile, from, to] = probe.route;
  const routePath = join(app, routeFile);
  const routes = readFileSync(routePath, 'utf8');
  expect(routes).toContain(from);
  let routed = routes.replace(from, to);
  if (framework === 'react')
    routed = `import { CheckAnInvoice } from './check-an-invoice/check-an-invoice';\n${routed}`;
  writeFileSync(routePath, routed);
  const specPath = join(
    repo,
    'apps',
    'redesign-web-e2e',
    'src',
    'check-an-invoice.spec.ts',
  );
  writeFileSync(specPath, ACCEPTANCE_SPEC);

  const checks = run(
    repo,
    'npx nx run-many -t lint test build -p redesign-web --skip-nx-cache',
  );
  expect(checks.code, checks.out).toBe(0);
  sh(
    repo,
    `npx playwright install ${process.env.CI ? '--with-deps ' : ''}chromium`,
  );
  // As the capabilities-checks workflow runs it: the JSON report, then
  // what it proved.
  const results = join(repo, 'playwright-results.json');
  const e2e = run(
    repo,
    `PLAYWRIGHT_JSON_OUTPUT_FILE=${results} npx nx run redesign-web-e2e:e2e --skip-nx-cache --reporter=line,json`,
  );
  expect(e2e.out, e2e.out).toContain('6 passed');
  expect(e2e.code).toBe(0);
  const proved = run(
    repo,
    `npx --no kit-tools check-acceptance --results ${results}`,
  );
  expect(proved.out, proved.out).toContain('check-acceptance: ok');
  rmSync(results, { force: true });

  writeFileSync(routePath, routes);
  rmSync(specPath);
  rmSync(join(app, 'src', 'app', 'check-an-invoice'), {
    recursive: true,
    force: true,
  });
}

/** Text only one of the example's chat designs holds (chat-result-bug). */
const DESIGN_TEXT =
  'The credit note was accepted for more than the invoice total';

/** A Playwright test of the preview, run with REDESIGN_PREVIEW_CHAT=true. */
const PREVIEW_SPEC = `import { expect, test } from '@playwright/test';

test('shows a chat design inside its box, in the app theme', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/preview/chat');
  await expect(page.getByRole('heading', { name: 'Chat designs' })).toBeVisible();
  await page.getByRole('link', { name: 'Answer: bug' }).click();
  await expect(page.getByRole('heading', { name: 'Answer: bug' })).toBeVisible();
  const box = page.locator('[data-chat-design]');
  await expect(box).toHaveAttribute('inert', '');
  await expect(box.getByText('${DESIGN_TEXT}')).toBeVisible();
  // The design's body classes sit inside the box, so they cannot undo it.
  await expect(box).toHaveClass(/transform-gpu/);
  // The design's fixed panel stays inside the box.
  const outer = (await box.boundingBox())!;
  const panel = (await box.locator('aside').boundingBox())!;
  expect(panel.x).toBeGreaterThanOrEqual(outer.x);
  expect(panel.y).toBeGreaterThanOrEqual(outer.y);
  expect(panel.x + panel.width).toBeLessThanOrEqual(outer.x + outer.width + 1);
  expect(panel.y + panel.height).toBeLessThanOrEqual(outer.y + outer.height + 1);
  // Its classes have CSS (Tailwind read the designs), and follow the toggle.
  const background = () =>
    box.evaluate((el) => getComputedStyle(el.firstElementChild!).backgroundColor);
  const before = await background();
  expect(before).not.toBe('rgba(0, 0, 0, 0)');
  await page.getByRole('button', { name: /switch to the (light|dark) theme/i }).click();
  await expect.poll(background).not.toBe(before);
  expect(errors).toEqual([]);
});

test('is not served when the setting is off', async ({ page }) => {
  const response = await page.goto('/preview/chat/chat-result-bug');
  await page.waitForLoadState('networkidle');
  // Next.js answers 404; the other apps have no such route.
  if (response?.status() !== 404)
    await expect(page.locator('[data-chat-design]')).toHaveCount(0);
  await expect(page.getByText('${DESIGN_TEXT}')).toHaveCount(0);
});
`;

/** Every file under the given folders (that exist), as text. */
function filesUnder(dirs: string[]): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(js|mjs|html|json|txt|rsc)$/.test(entry.name))
        out.push(readFileSync(path, 'utf8'));
    }
  };
  for (const dir of dirs) if (existsSync(dir)) walk(dir);
  return out;
}

/**
 * The chat designs preview (D36) in the real app: the example's chat
 * designs normalized, chat-preview writes the preview, ci holds it, lint,
 * tests and the build pass. Off, the designs are not in what the browser
 * loads; on, Playwright opens one in both themes.
 */
function previewProbe(repo: string, framework: string) {
  const app = join(repo, 'apps', 'redesign-web');
  const chat = join(repo, 'redesign', 'chat');
  const recorded = join(EXAMPLE, 'recorded', 'redesign', 'chat');
  mkdirSync(chat, { recursive: true });
  writeFileSync(
    join(chat, 'brief.json'),
    readFileSync(join(recorded, 'brief.json')),
  );
  for (const key of readdirSync(join(recorded, 'stitch'))) {
    mkdirSync(join(chat, 'designs', key), { recursive: true });
    writeFileSync(
      join(chat, 'designs', key, 'source.html'),
      readFileSync(join(recorded, 'stitch', key, 'source.html')),
    );
  }
  sh(repo, 'npx --no kit-tools normalize-design --subject chat');
  // Behind the designs, ci fails until chat-preview runs.
  const behind = run(repo, 'npx --no kit-tools ci');
  expect(behind.code).toBe(1);
  expect(behind.out).toContain(
    'check-chat-preview: apps/redesign-web/src/app/preview/designs.ts differs from what chat-preview writes',
  );
  const written = run(repo, 'npx --no kit-tools chat-preview');
  expect(written.out, written.out).toContain(
    `chat-preview: apps/redesign-web/src/app/preview (${framework}): 12 designs;`,
  );
  expect(run(repo, 'npx --no kit-tools ci').out).toContain(
    'ok    check-chat-preview',
  );

  // Off (the default): the gates pass, and the browser gets no design.
  const checks = run(
    repo,
    'npx nx run-many -t lint test build -p redesign-web --skip-nx-cache',
  );
  expect(checks.code, checks.out).toBe(0);
  const browser =
    framework === 'next'
      ? [join(app, '.next', 'static')]
      : [join(repo, 'dist', 'apps', 'redesign-web'), join(app, 'dist')];
  const shipped = () => filesUnder(browser);
  expect(shipped().length).toBeGreaterThan(0);
  expect(shipped().some((t) => t.includes(DESIGN_TEXT))).toBe(false);
  // On: built in. Next.js renders the pages on the server, whatever the
  // setting, so Playwright below shows they answer 404 when it is off.
  const on = run(
    repo,
    'REDESIGN_PREVIEW_CHAT=true npx nx run redesign-web:build --skip-nx-cache',
  );
  expect(on.code, on.out).toBe(0);
  expect(shipped().some((t) => t.includes(DESIGN_TEXT))).toBe(
    framework !== 'next',
  );

  // Playwright, with the browser set to light and to dark.
  sh(
    repo,
    `npx playwright install ${process.env.CI ? '--with-deps ' : ''}chromium`,
  );
  const specPath = join(
    repo,
    'apps',
    'redesign-web-e2e',
    'src',
    'chat-preview.spec.ts',
  );
  writeFileSync(specPath, PREVIEW_SPEC);
  const e2e = run(
    repo,
    'REDESIGN_PREVIEW_CHAT=true npx nx run redesign-web-e2e:e2e --skip-nx-cache --grep=inside.its.box',
  );
  expect(e2e.out, e2e.out).toContain('2 passed');
  expect(e2e.code).toBe(0);
  const off = run(
    repo,
    'npx nx run redesign-web-e2e:e2e --skip-nx-cache --grep=setting.is.off',
  );
  expect(off.out, off.out).toContain('2 passed');
  expect(off.code).toBe(0);
  rmSync(specPath);

  // Without designs, the preview is empty again and ci passes.
  rmSync(chat, { recursive: true, force: true });
  sh(repo, 'npx --no kit-tools chat-preview');
  expect(
    readFileSync(join(app, 'src', 'app', 'preview', 'designs.ts'), 'utf8'),
  ).toContain(
    'export const CHAT_DESIGNS: readonly ChatDesign[] = Object.freeze([]);',
  );
  sh(repo, 'npx --no kit-tools redesign-env');
}

/** A recorded output of the example, parsed. */
const readRecorded = (rel: string) =>
  JSON.parse(readFileSync(join(EXAMPLE, 'recorded', rel), 'utf8'));

/**
 * What the pipeline has written by the time the API client is generated:
 * the example's config, its 1.1 backend inventory once extract-types added
 * the shapes, and the screens brief. Returns the data files it wrote.
 */
function shapedInventory(repo: string): string[] {
  sh(
    repo,
    `npx --no kit-tools config-from-env --force --env-file ${join(EXAMPLE, 'example.env')}`,
  );
  const inventory = readRecorded('1.1/inventory/invoicing-backend.json');
  const shapes = readRecorded('1.1/types/invoicing-backend.json');
  const ids: Record<string, string> = {
    'InvoicesController.getInvoice': 'EP-0001',
    'InvoicesController.issueCreditNote': 'EP-0002',
    'HealthController.check': 'EP-0003',
    'InvoicesController.lockInvoice': 'EP-0004',
  };
  inventory.commit = 'c0ffee'.padEnd(40, '0');
  inventory.types = shapes.types;
  inventory.endpoints = inventory.endpoints.map(
    (e: { action_symbol: string }) => ({
      id: ids[e.action_symbol],
      ...e,
      params: shapes.params[e.action_symbol],
    }),
  );
  const data = [
    'snapshots/1.1/inventory/invoicing-backend.json',
    'redesign/screens/brief.json',
  ];
  for (const [rel, value] of [
    [data[0]!, inventory],
    [data[1]!, readRecorded('redesign/screens/brief.json')],
  ] as const) {
    mkdirSync(join(repo, rel, '..'), { recursive: true });
    writeFileSync(join(repo, rel), `${JSON.stringify(value, null, 2)}\n`);
  }
  return data;
}

/**
 * The generated API client (D36) in the real app: written by api-client
 * from the example's shaped 1.1 inventory and screens brief, held by ci,
 * and with code that uses it, it passes lint, its specs and the build.
 */
function apiClientProbe(repo: string, framework: string) {
  const app = join(repo, 'apps', 'redesign-web');
  const configPath = join(repo, 'capabilities.config.yaml');
  const config = readFileSync(configPath, 'utf8');
  const data = shapedInventory(repo);

  const generated = run(repo, 'npx --no kit-tools api-client');
  expect(generated.code, generated.out).toBe(0);
  expect(generated.out).toContain(
    `api-client: apps/redesign-web/src/app/api (${framework}): 3 methods, 4 types from snapshot 1.1`,
  );
  expect(run(repo, 'npx --no kit-tools check-api-client').out).toContain(
    'check-api-client: ok',
  );

  if (framework === 'angular') angularScreenProbe(repo);
  else {
    for (const [rel, text] of Object.entries(CLIENT_USER)) {
      mkdirSync(join(app, rel, '..'), { recursive: true });
      writeFileSync(join(app, rel), text);
    }
    const checks = run(
      repo,
      'npx nx run-many -t lint test build -p redesign-web --skip-nx-cache',
    );
    expect(checks.code, checks.out).toBe(0);
    rmSync(join(app, 'src', 'app', 'check-an-invoice'), {
      recursive: true,
      force: true,
    });
  }

  acceptanceProbe(repo, framework);

  // Edited by hand, the client fails ci until api-client writes it again.
  const mockPath = join(app, 'src', 'app', 'api', 'mock.ts');
  const mock = readFileSync(mockPath, 'utf8');
  writeFileSync(mockPath, mock.replace("status: 'Open'", "status: 'Paid'"));
  const edited = run(repo, 'npx --no kit-tools ci');
  expect(edited.code).toBe(1);
  expect(edited.out).toContain(
    'check-api-client: apps/redesign-web/src/app/api/mock.ts differs from what api-client writes',
  );
  sh(repo, 'npx --no kit-tools api-client');
  expect(readFileSync(mockPath, 'utf8')).toBe(mock);

  // What api-client wrote: the client, Next.js's mock-api route, the e2e
  // helper.
  for (const dir of [
    join(app, 'src', 'app', 'api'),
    join(app, 'src', 'app', 'mock-api'),
    join(repo, 'apps', 'redesign-web-e2e', 'src', 'support'),
  ])
    rmSync(dir, { recursive: true, force: true });
  for (const rel of data) rmSync(join(repo, rel), { force: true });
  rmSync(join(repo, 'snapshots'), { recursive: true, force: true });
  rmSync(join(repo, 'redesign', 'screens'), { recursive: true, force: true });
  writeFileSync(configPath, config);
}

/**
 * The example's recorded converted app (D36, build step 5g): per framework,
 * one folder per screen pull request (its files under apps/redesign-web);
 * in e2e/, each screen's acceptance tests and the acceptance-verifier's
 * reading of them, the same in every framework.
 */
const RECORDED_APP = join(EXAMPLE, 'recorded', 'redesign', 'app');

/**
 * The rest of what the pipeline has written by the time a screen is
 * converted:
 * the 1.1 scenarios (EP-0001 and EP-0004 changed in the walk, EP-0002
 * carried from 1.0), their permanent ids, the approved screens and the
 * jobs.
 */
function conversionInputs(repo: string) {
  const write = (rel: string, value: unknown) => {
    mkdirSync(join(repo, rel, '..'), { recursive: true });
    writeFileSync(join(repo, rel), `${JSON.stringify(value, null, 2)}\n`);
  };
  for (const [snapshot, endpoint] of [
    ['1.1', 'EP-0001'],
    ['1.0', 'EP-0002'],
    ['1.1', 'EP-0004'],
  ])
    write(`snapshots/1.1/data/scenarios/${endpoint}.json`, {
      ...readRecorded(`${snapshot}/data/scenarios/${endpoint}.json`),
      snapshot: '1.1',
    });
  const id = (
    scenario: string,
    endpoint: string,
    title: string,
    firstSeen: string,
  ) => ({ id: scenario, endpoint_id: endpoint, title, first_seen: firstSeen });
  write('ids/scenarios.json', {
    scenarios: [
      id(
        'invoicing.invoices.2d9d',
        'EP-0001',
        'Look up an existing invoice',
        '1.0',
      ),
      {
        ...id(
          'invoicing.invoices.faed',
          'EP-0001',
          'Look up an invoice that does not exist',
          '1.0',
        ),
        aliases: [{ title: 'Look up a missing invoice', snapshot: '1.1' }],
      },
      id(
        'invoicing.credit-notes.b7cc',
        'EP-0002',
        'Issue a credit note against a paid invoice',
        '1.0',
      ),
      id(
        'invoicing.credit-notes.394d',
        'EP-0002',
        'Reject a credit note for an unpaid invoice',
        '1.0',
      ),
      id(
        'invoicing.credit-notes.1cde',
        'EP-0002',
        'Reject a credit note larger than the invoice total',
        '1.0',
      ),
      id('invoicing.locking.c23d', 'EP-0004', 'Lock an invoice', '1.1'),
    ],
  });
  for (const rel of [
    'redesign/screens/decision.json',
    'redesign/jobs/jobs.json',
  ])
    write(rel, readRecorded(rel));
}

/**
 * The recorded converted app, replayed as Phase 7 builds it: one screen per
 * pull request, in the brief's order, each passing check-conversion and
 * check-pr against the main branch. Then the app's gates once on the whole
 * app: lint, unit tests, build, ci's checks of the app, every acceptance
 * test in both themes, and what the run proved (check-acceptance). Any
 * change to a test after the verifier read it fails check-conversion (the
 * reading binds to the spec's hash); this one, which expects what the
 * screen does not show, also fails Playwright and check-acceptance. It is
 * the recording's drift alarm: a kit change that breaks a converted screen
 * fails here (on CI it blocks for Angular; React, Vue and Next.js run in
 * the job that is not required yet).
 */
function replayConvertedApp(repo: string, framework: string) {
  const app = join(repo, 'apps', 'redesign-web');
  const e2e = join(repo, 'apps', 'redesign-web-e2e', 'src');
  shapedInventory(repo);
  conversionInputs(repo);
  sh(repo, 'npx --no kit-tools api-client');
  const git = (args: string) =>
    sh(
      repo,
      `git -c user.name=Person -c user.email=person@example.com ${args}`,
    );
  git('add -A');
  git(
    'commit -q -m "The sample app, its API client and the pipeline\'s records"',
  );

  const keys = (
    readRecorded('redesign/screens/brief.json') as {
      screens: { key: string }[];
    }
  ).screens.map((s) => s.key);
  expect(keys).toHaveLength(5);
  for (const key of keys) {
    git(`checkout -q -b convert/${key}`);
    cpSync(join(RECORDED_APP, framework, key), app, { recursive: true });
    for (const file of [`${key}.spec.ts`, `${key}.verify.json`])
      cpSync(join(RECORDED_APP, 'e2e', file), join(e2e, file));
    const conversion = run(repo, 'npx --no kit-tools check-conversion');
    expect(conversion.out, `${key}: ${conversion.out}`).toContain(
      'check-conversion: ok',
    );
    git('add -A');
    git(`commit -q -m "Phase 7: the ${key} screen"`);
    const pr = run(repo, 'npx --no kit-tools check-pr --base main');
    expect(pr.code, `${key}: ${pr.out}`).toBe(0);
    git('checkout -q main');
    git(`merge -q --ff-only convert/${key}`);
  }

  const checks = run(
    repo,
    'npx nx run-many -t lint test build -p redesign-web --skip-nx-cache',
  );
  expect(checks.code, checks.out).toBe(0);
  // ci's checks of the app (the rest of ci needs Phases 5 and 6's records).
  for (const check of [
    'check-redesign-web',
    'check-api-client',
    'check-chat-preview',
    'check-conversion',
  ]) {
    const checked = run(repo, `npx --no kit-tools ${check}`);
    expect(checked.code, checked.out).toBe(0);
  }
  sh(
    repo,
    `npx playwright install ${process.env.CI ? '--with-deps ' : ''}chromium`,
  );
  const results = join(repo, 'playwright-results.json');
  const acceptance = (spec = '') =>
    run(
      repo,
      `PLAYWRIGHT_JSON_OUTPUT_FILE=${results} npx nx run redesign-web-e2e:e2e --skip-nx-cache --reporter=line,json ${spec}`,
    );
  // Twelve scenario tests and the smoke test, in both themes.
  const passed = acceptance();
  expect(passed.out, passed.out).toContain('26 passed');
  expect(passed.code).toBe(0);
  const proved = run(
    repo,
    `npx --no kit-tools check-acceptance --results ${results}`,
  );
  expect(proved.out, proved.out).toContain('check-acceptance: ok');

  // A test changed after the verifier read it, to expect what the screen
  // does not show.
  const specPath = join(e2e, 'close-the-month.spec.ts');
  const spec = readFileSync(specPath, 'utf8');
  writeFileSync(
    specPath,
    spec.replace(
      "'Invoice cm-open-1 is Locked'",
      "'Invoice cm-open-1 is Paid'",
    ),
  );
  expect(readFileSync(specPath, 'utf8')).not.toBe(spec);
  const reread = run(repo, 'npx --no kit-tools check-conversion');
  expect(reread.code).toBe(1);
  expect(reread.out).toContain(
    'close-the-month: apps/redesign-web-e2e/src/close-the-month.verify.json read another version of apps/redesign-web-e2e/src/close-the-month.spec.ts',
  );
  const failed = acceptance('close-the-month.spec.ts');
  expect(failed.out, failed.out).toContain('2 failed');
  expect(
    run(repo, `npx --no kit-tools check-acceptance --results ${results}`).out,
  ).toContain(
    'close-the-month: the test of invoicing.locking.c23d did not pass in the light theme: failed',
  );
  writeFileSync(specPath, spec);
  rmSync(results, { force: true });
}

/** The frameworks whose install test passed, which the replay builds on. */
const installed = new Set<string>();

describe.each(frameworks)('the Phase 7 sample app in %s', (framework) => {
  it('is installed by a person with redesign-web, builds, lints, tests, and passes the smoke test in both themes', () => {
    // The npm workspace of the setup test, at a copy per framework.
    const setup = join(work, 'npm', 'capabilities');
    if (!existsSync(join(setup, 'kit-install.json')))
      throw new Error('the npm setup test must run first');
    const repo = join(work, `app-${framework}`);
    rmSync(repo, { recursive: true, force: true });
    execFileSync('cp', ['-a', setup, repo]);
    // The copy gets its own Nx state: the original's names its daemon.
    rmSync(join(repo, '.nx'), { recursive: true, force: true });

    // Phase 5.5 wrote the theme from the company's tokens.
    mkdirSync(join(repo, 'inputs', 'design'), { recursive: true });
    writeFileSync(
      join(repo, 'inputs', 'design', 'tokens.json'),
      readFileSync(EXAMPLE_TOKENS),
    );
    sh(repo, 'npx --no kit-tools design-theme');

    // The person's step. The framework's skills come from upstream and
    // are left out here: the network is not what this test is about.
    sh(
      repo,
      `npx nx g @graph-rag-kit/nx:redesign-web --framework=${framework} --skills=false --no-interactive`,
    );
    const record = JSON.parse(
      readFileSync(join(repo, 'kit-install.json'), 'utf8'),
    );
    expect(record.redesignWeb.framework).toBe(framework);
    const ci = run(repo, 'npx --no kit-tools ci');
    expect(ci.out).toContain('ok    check-redesign-web');
    expect(ci.code).toBe(0);

    const checks = run(
      repo,
      'npx nx run-many -t build lint test -p redesign-web --skip-nx-cache',
    );
    expect(checks.out, checks.out).toContain('Successfully ran targets');
    expect(checks.code).toBe(0);

    // A class outside the theme, an arbitrary value in either form, and the
    // same in an active link's classes, fail lint.
    const probes: Record<string, [string, [string, string][]]> = {
      angular: [
        'src/app/app.html',
        [
          [
            'routerLinkActive="font-semibold"',
            'routerLinkActive="bg-purple-500"',
          ],
          [
            'class="w-56 border-r p-4"',
            'class="w-56 border-r p-[13px] bg-(--x)"',
          ],
        ],
      ],
      react: [
        'src/app/app.tsx',
        [
          [
            "active: 'block px-2 py-1 font-semibold'",
            "active: 'block px-2 py-1 bg-purple-500'",
          ],
          [
            'className="w-56 border-r p-4"',
            'className="w-56 border-r p-[13px] bg-(--x)"',
          ],
        ],
      ],
      vue: [
        'src/app/App.vue',
        [
          ['active-class="font-semibold"', 'active-class="bg-purple-500"'],
          [
            'class="w-56 border-r p-4"',
            'class="w-56 border-r p-[13px] bg-(--x)"',
          ],
        ],
      ],
      next: [
        'src/app/layout.tsx',
        [
          ['className="font-semibold"', 'className="bg-purple-500"'],
          [
            'className="w-56 border-r p-4"',
            'className="w-56 border-r p-[13px] bg-(--x)"',
          ],
        ],
      ],
    };
    const [probeFile, edits] = probes[framework]!;
    const probePath = join(repo, 'apps', 'redesign-web', probeFile);
    const original = readFileSync(probePath, 'utf8');
    let probed = original;
    for (const [from, to] of edits) {
      expect(probed, from).toContain(from);
      probed = probed.replace(from, to);
    }
    writeFileSync(probePath, probed);
    const lint = run(repo, 'npx nx run redesign-web:lint --skip-nx-cache');
    expect(lint.code).toBe(1);
    expect(lint.out).toContain('Unknown class detected: bg-purple-500');
    expect(lint.out.match(/Arbitrary values/g)?.length).toBe(2);
    writeFileSync(probePath, original);

    rulesProbe(repo, framework);
    apiClientProbe(repo, framework);
    previewProbe(repo, framework);

    // The banner setting reaches the app: off, the unit tests see it off.
    const off = run(
      repo,
      'REDESIGN_SHOW_DISCLAIMER_BANNER=false npx nx run redesign-web:test --skip-nx-cache',
    );
    expect(off.code, off.out).toBe(0);
    expect(
      readFileSync(
        join(repo, 'apps', 'redesign-web', 'src', 'redesign-env.ts'),
        'utf8',
      ),
    ).toContain('showDisclaimerBanner: false,');

    // The smoke test, with the browser set to light and then to dark.
    // On CI, with the system libraries the browser needs.
    sh(
      repo,
      `npx playwright install ${process.env.CI ? '--with-deps ' : ''}chromium`,
    );
    const smoke = run(repo, 'npx nx run redesign-web-e2e:e2e --skip-nx-cache');
    expect(smoke.out, smoke.out).toContain('2 passed');
    expect(smoke.code).toBe(0);

    // Drifted wiring fails ci; the generator puts it back.
    const lintConfig = join(repo, 'apps', 'redesign-web', 'eslint.config.mjs');
    writeFileSync(
      lintConfig,
      readFileSync(lintConfig, 'utf8').replace(
        "'better-tailwindcss/no-unknown-classes': ['error', {}]",
        "'better-tailwindcss/no-unknown-classes': 'off'",
      ),
    );
    const drifted = run(repo, 'npx --no kit-tools ci');
    expect(drifted.code).toBe(1);
    expect(drifted.out).toContain(
      `check-redesign-web: apps/redesign-web/eslint.config.mjs lacks the kit's lint block (token-only Tailwind, the code rules and the API client seam)`,
    );
    // So does an entry after the kit's block that turns its rules off.
    sh(
      repo,
      'npx nx g @graph-rag-kit/nx:redesign-web --skills=false --no-interactive',
    );
    const kitBlock = readFileSync(lintConfig, 'utf8');
    writeFileSync(
      lintConfig,
      kitBlock.replace(
        /\n(\]\)?;\s*(export default [\w$]+;\s*)?)$/,
        "\n  { rules: { 'better-tailwindcss/no-unknown-classes': 'off' } },\n$1",
      ),
    );
    expect(readFileSync(lintConfig, 'utf8')).not.toBe(kitBlock);
    expect(run(repo, 'npx --no kit-tools ci').out).toContain(
      'as the last entry of its config',
    );
    sh(
      repo,
      'npx nx g @graph-rag-kit/nx:redesign-web --skills=false --no-interactive',
    );
    expect(run(repo, 'npx --no kit-tools ci').code).toBe(0);
    installed.add(framework);
  }, 1_800_000);

  it("takes the recorded converted app one screen per pull request, then passes the app's gates (5g)", () => {
    const repo = join(work, `app-${framework}`);
    if (!installed.has(framework))
      throw new Error('the install test of this framework must pass first');
    replayConvertedApp(repo, framework);
  }, 1_800_000);
});
