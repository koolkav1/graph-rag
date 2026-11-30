// detect-conventions (D28): the existing frontend's own conventions, read from
// its source at the snapshot's pinned commit, before any chat code is written.
// The panel follows them; check-chat enforces the ones a script can see.
// Package-level facts (framework, version, state, styling, tests, lint) are
// read for every framework; source patterns are counted for Angular.

import { posix } from 'node:path';
import { loadConfig, checkoutPath, repoById } from './config.js';
import { git, showFile } from './git.js';
import { UserError } from './io.js';
import type { Paths } from './paths.js';
import { loadManifest } from './snapshot.js';
import type {
  ConventionEvidence,
  ConventionRule,
  ConventionValue,
  Conventions,
} from './types.js';

const PACKAGE_GROUPS: Record<keyof Conventions['packages'], RegExp> = {
  state:
    /^(@ngrx\/(signals|store|component-store)|@ngxs\/store|@datorama\/akita|@tanstack\/(react|vue|svelte|angular)-query(-experimental)?|redux|@reduxjs\/toolkit|zustand|jotai|mobx|pinia|vuex|nanostores|@nanostores\/.+|xstate|recoil)$/,
  styling:
    /^(tailwindcss|@tailwindcss\/.+|sass|less|styled-components|@emotion\/react|bootstrap|daisyui|postcss)$/,
  ui: /^(@angular\/material|@angular\/cdk|primeng|@ng-bootstrap\/ng-bootstrap|@mui\/material|@chakra-ui\/react|vuetify|antd|@radix-ui\/.+|@headlessui\/.+|shadcn)$/,
  tests:
    /^(karma|jasmine-core|jest|vitest|@playwright\/test|cypress|@testing-library\/.+)$/,
  lint: /^(eslint|@angular-eslint\/.+|typescript-eslint|prettier|@biomejs\/biome)$/,
  http: /^(axios|ky|@angular\/common|ofetch|graphql-request|@apollo\/client)$/,
};

const SOURCE = /\.(ts|tsx|js|jsx|html|vue|svelte|astro)$/;
const SKIP =
  /(^|\/)(node_modules|dist|build|\.angular|coverage|e2e)\/|\.(spec|test)\.[jt]sx?$/;

interface Files {
  list: string[];
  read: (path: string) => string;
}

function filesAt(dir: string, commit: string): Files {
  const list = git(dir, ['ls-tree', '-r', '--name-only', commit])
    .split('\n')
    .filter(Boolean);
  const cache = new Map<string, string>();
  return {
    list,
    read: (p) => {
      if (!cache.has(p)) cache.set(p, showFile(dir, commit, p) ?? '');
      return cache.get(p)!;
    },
  };
}

/** The first line of a file matching a pattern, as evidence. */
function lineOf(
  files: Files,
  file: string,
  re: RegExp,
): ConventionEvidence | null {
  const lines = files.read(file).split('\n');
  const i = lines.findIndex((l) => re.test(l));
  return i < 0 ? null : { file, line: i + 1, snippet: lines[i] };
}

const majorOf = (range: string | undefined) =>
  range?.match(/(\d+)(?:\.\d+)?/)?.[1] ?? null;

function value(yes: number, no: number): ConventionValue {
  if (yes && no) return 'mixed';
  if (yes) return 'yes';
  if (no) return 'no';
  return 'unknown';
}

/** Count matches of a pattern across files, keeping up to 3 examples. */
function count(
  files: Files,
  paths: string[],
  re: RegExp,
): { n: number; evidence: ConventionEvidence[] } {
  let n = 0;
  const evidence: ConventionEvidence[] = [];
  for (const file of paths) {
    const lines = files.read(file).split('\n');
    lines.forEach((l, i) => {
      const hits = l.match(new RegExp(re.source, 'g'));
      if (!hits) return;
      n += hits.length;
      if (evidence.length < 3) evidence.push({ file, line: i + 1, snippet: l });
    });
  }
  return { n, evidence };
}

function rule(
  name: string,
  yes: { n: number; evidence: ConventionEvidence[] },
  no: { n: number; evidence: ConventionEvidence[] },
): ConventionRule {
  return {
    rule: name,
    value: value(yes.n, no.n),
    yes: yes.n,
    no: no.n,
    evidence: [...yes.evidence, ...no.evidence].slice(0, 4),
  };
}

function angularRules(
  files: Files,
  root: string,
  version: number | null,
): ConventionRule[] {
  const src = files.list.filter(
    (f) => f.startsWith(root) && SOURCE.test(f) && !SKIP.test(f),
  );
  const ts = src.filter((f) => f.endsWith('.ts'));
  const templates = src.filter((f) => /\.(html|ts)$/.test(f));
  const components = ts.filter((f) => /@Component\s*\(/.test(files.read(f)));
  // Standalone is the default from Angular 19; before it, only standalone: true.
  const standaloneYes = { n: 0, evidence: [] as ConventionEvidence[] };
  const standaloneNo = { n: 0, evidence: [] as ConventionEvidence[] };
  for (const f of components) {
    const text = files.read(f);
    const explicitFalse = /standalone\s*:\s*false/.test(text);
    const explicitTrue = /standalone\s*:\s*true/.test(text);
    const standalone =
      version !== null && version >= 19 ? !explicitFalse : explicitTrue;
    const ev = lineOf(files, f, /@Component\s*\(/);
    const bucket = standalone ? standaloneYes : standaloneNo;
    bucket.n++;
    if (ev && bucket.evidence.length < 2) bucket.evidence.push(ev);
  }
  const modules = count(files, ts, /@NgModule\s*\(/);
  const onPush = count(files, components, /ChangeDetectionStrategy\.OnPush/);
  const suffixYes = components.filter((f) => f.endsWith('.component.ts'));
  const suffixNo = components.filter((f) => !f.endsWith('.component.ts'));
  const ev = (list: string[]) =>
    list
      .slice(0, 2)
      .map((f) => lineOf(files, f, /@Component\s*\(/))
      .filter((e): e is ConventionEvidence => !!e);
  return [
    rule('standalone-components', standaloneYes, {
      n: standaloneNo.n + modules.n,
      evidence: [...standaloneNo.evidence, ...modules.evidence],
    }),
    rule(
      'signal-inputs',
      count(files, ts, /\binput(\.required)?(<[^>]*>)?\(/),
      count(files, ts, /@Input\s*\(/),
    ),
    rule(
      'control-flow-blocks',
      count(files, templates, /@(if|for|switch)\s*\(/),
      count(files, templates, /\*ng(If|For|Switch)\b/),
    ),
    rule(
      'inject-function',
      count(files, ts, /\binject\(/),
      count(
        files,
        ts,
        /constructor\s*\(\s*(private|public|protected|readonly)\b/,
      ),
    ),
    rule('on-push', onPush, {
      n: Math.max(0, components.length - onPush.n),
      evidence: [],
    }),
    rule(
      'component-file-suffix',
      { n: suffixYes.length, evidence: ev(suffixYes) },
      { n: suffixNo.length, evidence: ev(suffixNo) },
    ),
  ];
}

/**
 * Conventions of a repo at a commit: the given one (the chat target branch,
 * where the panel goes), else the snapshot's pinned commit.
 */
export function detectConventions(
  paths: Paths,
  repoId: string,
  snapshot: string,
  at?: string,
): Conventions {
  const config = loadConfig(paths);
  const repo = repoById(config, repoId);
  const manifest = loadManifest(paths, snapshot);
  if (!manifest)
    throw new UserError(`snapshot ${snapshot} has no manifest.json`);
  const pin = manifest.repos[repoId];
  if (!pin)
    throw new UserError(`snapshot ${snapshot} does not pin repo ${repoId}`);
  const dir = checkoutPath(paths, repo);
  const commit = at ?? pin.commit;
  const files = filesAt(dir, commit);
  const notes: string[] = [];

  // The package.json nearest the root that names a framework.
  const manifests = files.list
    .filter((f) => posix.basename(f) === 'package.json' && !SKIP.test(f))
    .sort(
      (a, b) => a.split('/').length - b.split('/').length || (a < b ? -1 : 1),
    );
  const FRAMEWORK_DEPS = /^(@angular\/core|react|vue|svelte|astro|next)$/;
  let pkgFile: string | null = null;
  let deps: Record<string, string> = {};
  for (const f of manifests) {
    let all: Record<string, string>;
    try {
      const pkg = JSON.parse(files.read(f)) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      all = { ...pkg.devDependencies, ...pkg.dependencies };
    } catch {
      notes.push(`${f} is not valid JSON`);
      continue;
    }
    const framework = Object.keys(all).some((d) => FRAMEWORK_DEPS.test(d));
    if (!pkgFile || framework) {
      pkgFile = f;
      deps = all;
    }
    if (framework) break;
  }
  if (!pkgFile)
    notes.push(
      'no package.json: framework and packages come from capabilities.config.yaml only',
    );
  const root = pkgFile ? posix.dirname(pkgFile).replace(/^\.$/, '') : '';
  const under = (p: string) => (root ? `${root}/${p}` : p);
  // A trailing slash, so apps/web never matches apps/web-admin.
  const inRoot = (f: string) => !root || f.startsWith(`${root}/`);
  const depEv = (name: string) =>
    pkgFile
      ? lineOf(
          files,
          pkgFile,
          new RegExp(`"${name.replace(/[/.]/g, '\\$&')}"\\s*:`),
        )
      : null;

  const order: [Conventions['framework']['name'], string][] = [
    ['next', 'next'],
    ['angular', '@angular/core'],
    ['astro', 'astro'],
    ['svelte', 'svelte'],
    ['vue', 'vue'],
    ['react', 'react'],
  ];
  let name: Conventions['framework']['name'] = 'unknown';
  let version: string | null = null;
  for (const [fw, dep] of order)
    if (deps[dep]) {
      name = fw;
      version = majorOf(deps[dep]);
      break;
    }
  if (name === 'unknown') {
    const configured = repo.frameworks.find((f) =>
      order.some(([fw]) => fw === f),
    ) as Conventions['framework']['name'] | undefined;
    if (configured) {
      name = configured;
      notes.push(
        `framework ${configured} comes from capabilities.config.yaml; no version was found`,
      );
    }
  }
  const frameworkDep = order.find(([fw]) => fw === name)?.[1];
  const frameworkEv = frameworkDep ? depEv(frameworkDep) : null;

  const names = Object.keys(deps).sort();
  const packages = Object.fromEntries(
    Object.entries(PACKAGE_GROUPS).map(([group, re]) => [
      group,
      names.filter((n) => re.test(n)),
    ]),
  ) as Conventions['packages'];

  // Styling: the style language from angular.json, else the files.
  let language: Conventions['styling']['language'] = null;
  const angularJson = files.list.find((f) => f === under('angular.json'));
  if (angularJson) {
    const m = files
      .read(angularJson)
      .match(/"(?:inlineStyleLanguage|style)"\s*:\s*"(css|scss|sass|less)"/);
    if (m) language = m[1] as Conventions['styling']['language'];
  }
  if (!language) {
    const exts = ['scss', 'sass', 'less', 'css'] as const;
    language =
      exts.find((e) =>
        files.list.some(
          (f) => inRoot(f) && f.endsWith(`.${e}`) && !SKIP.test(f),
        ),
      ) ?? null;
  }

  // The application's source folder: angular.json's sourceRoot, else src.
  let srcRoot = under('src');
  if (name === 'angular' && angularJson) {
    try {
      const ws = JSON.parse(files.read(angularJson)) as {
        defaultProject?: string;
        projects?: Record<
          string,
          { projectType?: string; root?: string; sourceRoot?: string }
        >;
      };
      const apps = Object.entries(ws.projects ?? {})
        .filter(([, p]) => p.projectType === 'application')
        .sort(([a], [b]) => (a < b ? -1 : 1));
      const chosen =
        apps.find(([n]) => n === ws.defaultProject) ?? apps[0] ?? null;
      if (chosen) {
        const [projectName, p] = chosen;
        const sr = p.sourceRoot ?? posix.join(p.root ?? '', 'src');
        srcRoot = under(posix.normalize(sr).replace(/\/$/, ''));
        if (apps.length > 1)
          notes.push(
            `angular.json has ${apps.length} applications (${apps.map(([n]) => n).join(', ')}); the panel goes into ${projectName}`,
          );
      }
    } catch {
      notes.push(`${angularJson} is not valid JSON`);
    }
  }
  const inSrc = (f: string) => f.startsWith(`${srcRoot}/`);

  const appDir =
    name === 'angular'
      ? (files.list
          .find(
            (f) =>
              f.startsWith(`${srcRoot}/app/`) &&
              /app\.(routes|config|component|module)\.ts$|\/app\.ts$/.test(f),
          )
          ?.replace(/\/[^/]+$/, '') ?? null)
      : (['src/app', 'src', 'app']
          .map(under)
          .find((d) => files.list.some((f) => f.startsWith(`${d}/`))) ?? null);
  const inApp = (re: RegExp) =>
    appDir
      ? (files.list
          .filter((f) => f.startsWith(`${appDir}/`) && re.test(f))
          .sort()[0] ?? null)
      : null;
  const mount =
    name === 'angular'
      ? (files.list
          .filter((f) => inSrc(f) && f.endsWith('.ts') && !SKIP.test(f))
          .find((f) => /selector\s*:\s*['"]app-root['"]/.test(files.read(f))) ??
        null)
      : inApp(
          /(^|\/)(App\.(tsx|jsx|vue|svelte)|layout\.(tsx|jsx)|\+layout\.svelte)$/,
        );
  if (!mount)
    notes.push(
      'no root component found: the chat-panel-builder names where the panel mounts in the pull request',
    );
  const environments = files.list
    .filter(
      (f) =>
        (name === 'angular' ? inSrc(f) : inRoot(f)) &&
        /(^|\/)environments\/environment[^/]*\.ts$|(^|\/)\.env(\.[\w-]+)?\.example$/.test(
          f,
        ),
    )
    .sort();

  const rules =
    name === 'angular'
      ? angularRules(
          files,
          `${srcRoot}/`,
          version === null ? null : Number(version),
        )
      : [];
  if (name !== 'angular' && name !== 'unknown')
    notes.push(
      `source patterns are counted for Angular only so far; for ${name}, follow the packages listed and the existing components`,
    );

  return {
    repo: repoId,
    snapshot,
    commit,
    framework: {
      name,
      version,
      evidence: frameworkEv ? [frameworkEv] : [],
    },
    language: files.list.some((f) => /\.tsx?$/.test(f) && inRoot(f))
      ? 'typescript'
      : 'javascript',
    packages,
    dependencies: names,
    styling: {
      language,
      tailwind: deps.tailwindcss ?? null,
    },
    rules,
    layout: {
      app_dir: appDir,
      chat_dir: `${appDir ?? srcRoot}/chat`,
      mount,
      // The root NgModule wires the panel in an app without app.config.ts.
      config:
        inApp(/(^|\/)app\.config\.ts$/) ?? inApp(/(^|\/)app\.module\.ts$/),
      environments,
    },
    notes,
  };
}
