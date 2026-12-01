// The documented setup, end to end, against a local registry: a person runs
// create-nx-workspace, adds the kit with nx add, commits and pushes to an
// empty repository. Then the kit's commands run from the workspace, the
// gates pass, and a hand edit to a kit-owned file fails them until init puts
// it back. Once with npm, once with pnpm (skipped when pnpm is not on PATH).
// Then, in the npm workspace, a person installs the Phase 7 sample app with
// the redesign-web generator: it builds, lints, passes its unit tests and
// the Playwright smoke test in both themes, and ci holds its wiring.
// KIT_E2E_FRAMEWORKS picks the frameworks (default angular; CI runs react,
// vue and next in a job of their own); KIT_E2E_PACKAGE_MANAGERS the setups.

import { execFileSync, execSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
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
const EXAMPLE_TOKENS = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'examples',
  'invoicing',
  'design',
  'tokens.json',
);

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

/**
 * D31's Angular rules and the API client seam (D36): each probe breaks one
 * rule and fails lint with exactly that rule's id; the same transport
 * imports pass in the API client and the app config.
 */
function angularRulesProbe(repo: string) {
  const app = join(repo, 'apps', 'redesign-web');
  const component = (name: string, metadata: string, body = '') =>
    [
      `import { ${['ChangeDetectionStrategy', 'Component', 'Input']
        .filter((n) => n === 'Component' || `${metadata}${body}`.includes(n))
        .join(', ')} } from '@angular/core';`,
      '',
      '@Component({',
      `  selector: 'app-${name}',`,
      `  ${metadata},`,
      '})',
      `export class Probe${name.replace(/-/g, '')} {${body}}`,
      '',
    ].join('\n');
  const probes: Record<string, [string, string[]]> = {
    // A screen and a store that reach a transport themselves. The store's
    // comment cannot switch the rule off.
    'src/app/invoices/invoices.ts': [
      [
        "import { Component, inject } from '@angular/core';",
        "import { HttpClient } from '@angular/common/http';",
        '',
        "@Component({ selector: 'app-invoices', template: '<p>Invoices</p>' })",
        'export class Invoices {',
        '  protected readonly http = inject(HttpClient);',
        '}',
        '',
      ].join('\n'),
      ['@typescript-eslint/no-restricted-imports'],
    ],
    'src/app/invoices/invoices.store.ts': [
      [
        "import { signalStore, withState } from '@ngrx/signals';",
        '// eslint-disable-next-line @typescript-eslint/no-restricted-imports',
        "import { createClient } from '@connectrpc/connect';",
        '',
        'export const InvoicesStore = signalStore(withState({ ids: [] as string[] }));',
        'export const client = createClient;',
        '',
      ].join('\n'),
      ['@typescript-eslint/no-restricted-imports'],
    ],
    // The API client may.
    'src/app/api/invoices-api.ts': [
      [
        "import { HttpClient } from '@angular/common/http';",
        "import { createClient } from '@connectrpc/connect';",
        '',
        'export const transports = [HttpClient, createClient];',
        "export const listInvoices = () => fetch('/api/invoices');",
        '',
      ].join('\n'),
      [],
    ],
    'src/app/probe/standalone.ts': [
      component('not-standalone', "template: '<p>a</p>', standalone: false"),
      ['@angular-eslint/prefer-standalone'],
    ],
    'src/app/probe/eager.ts': [
      component(
        'eager',
        "template: '<p>b</p>', changeDetection: ChangeDetectionStrategy.Eager",
      ),
      ['@angular-eslint/prefer-on-push-component-change-detection'],
    ],
    'src/app/probe/decorator-input.ts': [
      component(
        'decorator-input',
        "template: '<p>c</p>'",
        ' @Input() total = 0; ',
      ),
      ['@angular-eslint/prefer-signals'],
    ],
    'src/app/probe/inputs-metadata.ts': [
      component(
        'inputs-metadata',
        "template: '<p>d</p>', inputs: ['total']",
        ' total = 0; ',
      ),
      ['@angular-eslint/no-inputs-metadata-property'],
    ],
    'src/app/probe/structural.ts': [
      component(
        'structural',
        'template: \'<p *ngIf="open">e</p>\'',
        ' protected readonly open = true; ',
      ),
      ['@angular-eslint/template/prefer-control-flow'],
    ],
    'src/app/probe/explicit-any.ts': [
      'export const parse = (value: any) => value;\n',
      ['@typescript-eslint/no-explicit-any'],
    ],
    'src/app/probe/template-any.html': [
      '<p>{{ $any(total).amount }}</p>\n',
      ['@angular-eslint/template/no-any'],
    ],
    'src/app/probe/long.html': [
      Array.from({ length: 201 }, (_, i) => `<p>Line ${i}</p>`).join('\n'),
      ['max-lines'],
    ],
    'src/app/probe/other-state.ts': [
      "import { createAction } from '@ngrx/store';\n\nexport const load = createAction('load');\n",
      ['@typescript-eslint/no-restricted-imports'],
    ],
    'src/app/probe/network-global.ts': [
      "export const load = () => fetch('/api/invoices');\n",
      ['no-restricted-globals'],
    ],
    'src/app/probe/network-property.ts': [
      "export const load = () => (window as Window).fetch('/api/invoices');\n",
      ['no-restricted-syntax'],
    ],
    // Found by the review of 5f: each passed lint before.
    'src/app/probe/long.ts': [
      Array.from({ length: 201 }, (_, i) => `export const v${i} = ${i};`).join(
        '\n',
      ),
      ['max-lines'],
    ],
    'src/app/probe/stub.ts': [
      "import { InvoiceService } from './invoice_pb';\n\nexport const service = InvoiceService;\n",
      ['@typescript-eslint/no-restricted-imports'],
    ],
    'src/app/probe/deep-api.ts': [
      "import { listInvoices } from '../api/invoices-api';\n\nexport const load = listInvoices;\n",
      ['@typescript-eslint/no-restricted-imports'],
    ],
    'src/app/probe/web-socket.ts': [
      "import { webSocket } from 'rxjs/webSocket';\n\nexport const socket = webSocket;\n",
      ['@typescript-eslint/no-restricted-imports'],
    ],
    'src/app/probe/shadowed.ts': [
      "declare const fetch: (url: string) => Promise<unknown>;\n\nexport const load = () => fetch('/api/invoices');\n",
      ['no-restricted-syntax'],
    ],
    'src/app/probe/required.ts': [
      "declare function require(id: string): unknown;\n\nexport const ajax = () => require('rxjs/ajax');\n",
      ['no-restricted-syntax', 'no-restricted-syntax'],
    ],
    'src/app/probe/ts-comment.ts': [
      '// @ts-expect-error: untyped\nexport const parse = (value) => value;\n',
      ['@typescript-eslint/ban-ts-comment'],
    ],
    'src/app/probe/queries.ts': [
      component('queries', "template: '<p>f</p>', queries: {}"),
      ['@angular-eslint/no-queries-metadata-property'],
    ],
    'src/app/probe/host-class.ts': [
      component(
        'host-class',
        "template: '<p>g</p>', host: { class: 'p-[13px]' }",
      ),
      ['no-restricted-syntax'],
    ],
    'src/app/probe/component-styles.ts': [
      component(
        'component-styles',
        "template: '<p>h</p>', styles: 'p { color: red; }'",
      ),
      ['no-restricted-syntax'],
    ],
    'src/app/probe/svg-template.ts': [
      component('svg-template', "templateUrl: './svg-template.svg'"),
      ['no-restricted-syntax'],
    ],
    'src/app/probe/inline-style.html': [
      '<p style="color: red">i</p>\n',
      ['@angular-eslint/template/no-inline-styles'],
    ],
    // A comment in a template cannot switch a rule off either.
    'src/app/probe/disabled.html': [
      '<!-- eslint-disable -->\n<p *ngIf="open">j</p>\n',
      ['@angular-eslint/template/prefer-control-flow'],
    ],
    'src/app/probe/module.mts': [
      'export const value = 1;\n',
      ['no-restricted-syntax'],
    ],
    // The API client hands out no transport and holds no screen.
    'src/app/api/index.ts': [
      "export { HttpClient } from '@angular/common/http';\n",
      ['no-restricted-syntax'],
    ],
    'src/app/api/screen.ts': [
      component('api-screen', "template: '<p>k</p>'"),
      ['no-restricted-syntax'],
    ],
    // Code generated for a transport is not linted.
    'src/app/api/generated/invoice_pb.ts': [
      '/* eslint-disable */\nexport const raw: any = 1;\n',
      [],
    ],
    'src/app/probe/dynamic-import.ts': [
      "export const load = () => import('axios');\n",
      ['no-restricted-syntax'],
    ],
  };
  // The app config may provide the HTTP client.
  const configPath = join(app, 'src', 'app', 'app.config.ts');
  const config = readFileSync(configPath, 'utf8');
  expect(config).toContain('providers: [');
  writeFileSync(
    configPath,
    `import { provideHttpClient } from '@angular/common/http';\n${config.replace('providers: [', 'providers: [provideHttpClient(), ')}`,
  );
  for (const [rel, [text]] of Object.entries(probes)) {
    mkdirSync(join(app, rel, '..'), { recursive: true });
    writeFileSync(join(app, rel), text);
  }
  // A team entry before the kit's block that turns every probed rule off,
  // or loosens its options: the kit's block still decides.
  const lintConfigPath = join(app, 'eslint.config.mjs');
  const lintConfig = readFileSync(lintConfigPath, 'utf8');
  const probed = [
    ...new Set(Object.values(probes).flatMap(([, rules]) => rules)),
  ];
  const team = `  { files: ['**/*.ts', '**/*.html'], rules: { ${probed.map((id) => `'${id}': 'off'`).join(', ')} } },
  { files: ['**/*.ts'], rules: { '@typescript-eslint/no-explicit-any': ['error', { ignoreRestArgs: true }], '@angular-eslint/prefer-signals': ['error', { preferInputSignals: false }] } },
`;
  const marker = '  // graph-rag kit: token-only Tailwind';
  expect(lintConfig).toContain(marker);
  writeFileSync(lintConfigPath, lintConfig.replace(marker, team + marker));
  expect(run(repo, 'npx --no kit-tools ci').code).toBe(0);
  const lint = run(repo, 'npx nx run redesign-web:lint --skip-nx-cache');
  expect(lint.code, lint.out).toBe(1);
  const found = lintErrors(lint.out, app);
  for (const [rel, [, rules]] of Object.entries(probes))
    expect(found[rel] ?? [], `${rel}\n${lint.out}`).toEqual(rules);
  expect(found['src/app/app.config.ts'], lint.out).toBeUndefined();
  for (const rel of ['src/app/invoices', 'src/app/api', 'src/app/probe'])
    rmSync(join(app, rel), { recursive: true, force: true });
  writeFileSync(configPath, config);

  // ci reads the lint settings in effect, not only the text (review of 5f).
  const drifts: [string, () => void, string][] = [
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
      'lint ignores apps/redesign-web/src/app/screen/screen.ts',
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
    rmSync(join(app, 'eslint.config.js'), { force: true });
  }
  expect(run(repo, 'npx --no kit-tools ci').code).toBe(0);
}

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

    if (framework === 'angular') angularRulesProbe(repo);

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
      `check-redesign-web: apps/redesign-web/eslint.config.mjs lacks the kit's ${framework === 'angular' ? 'lint block (token-only Tailwind, the Angular rules and the API client seam)' : 'token-only Tailwind block'}`,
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
  }, 1_800_000);
});
