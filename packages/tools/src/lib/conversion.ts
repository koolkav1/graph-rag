// Phase 7's conversion (D36, build step 5g): the screen-builder role writes
// each approved screen into apps/redesign-web, one screen per pull request,
// with a Playwright acceptance test per scenario of the screen's job. This
// checks what a script can: the screen's files and route, one test per
// scenario titled with its id, each test setting the mock's answers and
// asserting, and the screen calling only the API methods of its own
// endpoints. Lint (D31) and the tests themselves do the rest.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { apiModel, REDESIGN_E2E } from './api-client.js';
import { loadBrief, scenarioIndex } from './design.js';
import { exists, UserError } from './io.js';
import { loadJobs } from './jobs.js';
import type { Paths } from './paths.js';
import { REDESIGN_APP } from './redesign-web.js';
import { RESERVED_SCREEN_KEYS } from './screens.js';

const APP_DIR = `${REDESIGN_APP}/src/app`;

const pascal = (key: string) =>
  key
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join('');

/** The file a screen enters through, relative to the app, per framework (the rules skills' layout). */
export function screenEntry(framework: string, key: string): string {
  switch (framework) {
    case 'angular':
      return `src/app/${key}/${key}.ts`;
    case 'react':
      return `src/app/${key}/${key}.tsx`;
    case 'next':
      return `src/app/${key}/page.tsx`;
    case 'vue':
      return `src/app/${key}/${pascal(key)}View.vue`;
    default:
      throw new UserError(`no screen layout for framework ${framework}`);
  }
}

/** Where a screen's route is declared, relative to the app, and how its path is written there. */
function routeOf(
  framework: string,
  key: string,
): { file: string; pattern: RegExp; wanted: string } {
  const quoted = (path: string) =>
    new RegExp(`\\b(path|href)\\s*:\\s*(['"\`])${path}\\2`);
  switch (framework) {
    case 'angular':
      return {
        file: 'src/app/app.routes.ts',
        pattern: quoted(key),
        wanted: `path: '${key}'`,
      };
    case 'react':
      return {
        file: 'src/app/routes.tsx',
        pattern: quoted(`/?${key}`),
        wanted: `path: '/${key}'`,
      };
    case 'next':
      return {
        file: 'src/app/screens.ts',
        pattern: quoted(`/${key}`),
        wanted: `href: '/${key}'`,
      };
    default:
      return {
        file: 'src/router/index.ts',
        pattern: quoted(`/${key}`),
        wanted: `path: '/${key}'`,
      };
  }
}

/** The acceptance tests of a screen, relative to the workspace. */
export const acceptanceSpec = (key: string) =>
  `${REDESIGN_E2E}/src/${key}.spec.ts`;

export interface ConversionState {
  /** The approved screens, in the brief's order. */
  screens: { key: string; title: string }[];
  /** Those with a folder in the app. */
  converted: string[];
}

/** Which approved screens are in the app; null without a screens brief. */
export function conversionState(paths: Paths): ConversionState | null {
  if (!exists(paths.brief('screens'))) return null;
  const brief = loadBrief(paths, 'screens');
  return {
    screens: brief.screens.map((s) => ({ key: s.key, title: s.title })),
    converted: brief.screens
      .map((s) => s.key)
      .filter((key) => isDir(join(paths.root, APP_DIR, key))),
  };
}

const isDir = (path: string) =>
  existsSync(path) && statSync(path).isDirectory();

/** Every file under dir, relative to it. */
function filesIn(dir: string): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const name of readdirSync(join(dir, rel)).sort()) {
      const child = rel ? `${rel}/${name}` : name;
      if (isDir(join(dir, child))) walk(child);
      else out.push(child);
    }
  };
  if (isDir(dir)) walk('');
  return out;
}

/** Code with its comments blanked, so a commented-out call counts for nothing. */
function withoutComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:'"`\\])\/\/[^\n]*/g, (c, lead: string) => lead)
    .replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '));
}

interface AcceptanceTest {
  title: string;
  body: string;
}

/** The `test('<title>', ...)` calls of a Playwright spec, each with the code up to the next one. */
export function acceptanceTests(text: string): AcceptanceTest[] {
  const code = withoutComments(text);
  const starts = [
    ...code.matchAll(
      /\btest(?:\.(?:only|fixme|skip))?\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g,
    ),
  ];
  return starts.map((m, i) => ({
    title: m[2]!.replace(/\\(.)/g, '$1'),
    body: code.slice(m.index!, starts[i + 1]?.index ?? code.length),
  }));
}

/**
 * Problems with the converted screens: every folder of src/app/ is an
 * approved screen (or reserved), and each converted screen has its entry,
 * its route, its acceptance tests, and calls only its own endpoints.
 */
export function conversionProblems(paths: Paths, framework: string): string[] {
  const state = conversionState(paths);
  const appDir = join(paths.root, APP_DIR);
  const problems: string[] = [];
  const keys = new Set(state?.screens.map((s) => s.key) ?? []);
  for (const name of isDir(appDir) ? readdirSync(appDir).sort() : [])
    if (
      isDir(join(appDir, name)) &&
      !keys.has(name) &&
      !RESERVED_SCREEN_KEYS.has(name)
    )
      problems.push(
        `${APP_DIR}/${name}/ is not an approved screen of redesign/screens/brief.json; a screen's code lives in its own folder, reusable components in ${APP_DIR}/ui/ (D31, D36)`,
      );
  if (!state || !state.converted.length) return problems;

  const brief = loadBrief(paths, 'screens');
  const scenarios = scenarioIndex(paths, brief.snapshot);
  const jobs = exists(paths.jobs) ? loadJobs(paths).jobs : [];
  let methods: { name: string; endpoint: string }[] = [];
  try {
    methods = apiModel(paths).methods;
  } catch (err) {
    if (!(err instanceof UserError)) throw err;
    problems.push(`the API client cannot be written: ${err.message}`);
  }
  const app = (rel: string) => join(paths.root, REDESIGN_APP, rel);

  for (const key of state.converted) {
    const screen = brief.screens.find((s) => s.key === key)!;
    const own = new Set(
      methods
        .filter((m) => screen.endpoints.includes(m.endpoint))
        .map((m) => m.name),
    );
    const named = new Map(methods.map((m) => [m.name, m.endpoint]));
    const at = `${key}`;

    const entry = screenEntry(framework, key);
    if (!existsSync(app(entry)))
      problems.push(
        `${at}: ${REDESIGN_APP}/${entry} is missing; the screen enters through it (frontend-rules-${framework})`,
      );
    const route = routeOf(framework, key);
    const routes = existsSync(app(route.file))
      ? withoutComments(readFileSync(app(route.file), 'utf8'))
      : '';
    if (!route.pattern.test(routes))
      problems.push(
        `${at}: ${REDESIGN_APP}/${route.file} has no route for the screen (${route.wanted})`,
      );

    // The screen calls only the methods of the endpoints the brief lists
    // for it; the client is held as \`api\` (the rules skills).
    for (const rel of filesIn(join(appDir, key))) {
      if (/\.spec\.tsx?$/.test(rel)) continue;
      const code = withoutComments(
        readFileSync(join(appDir, key, rel), 'utf8'),
      );
      for (const m of code.matchAll(/\bapi\s*\.\s*(\w+)/g)) {
        const name = m[1]!;
        if (named.has(name) && !own.has(name))
          problems.push(
            `${at}: ${APP_DIR}/${key}/${rel} calls ${name} (${named.get(name)}), an endpoint redesign/screens/brief.json does not list for this screen`,
          );
      }
    }

    const specPath = acceptanceSpec(key);
    if (!existsSync(join(paths.root, specPath))) {
      problems.push(
        `${at}: ${specPath} is missing; it holds one acceptance test per scenario of the screen's job (D36)`,
      );
      continue;
    }
    const specText = readFileSync(join(paths.root, specPath), 'utf8');
    const job = jobs.find((j) => j.key === key);
    const wanted = new Map<string, string>();
    for (const id of job?.use_cases.flatMap((u) => u.scenarios) ?? []) {
      const s = scenarios.get(id);
      if (!s)
        problems.push(
          `${at}: the job's scenario ${id} is not in snapshot ${brief.snapshot}; the jobs are run again first (prompts/phase6-jobs.md)`,
        );
      else wanted.set(id, `${id}: ${s.title}`);
    }
    if (!job) problems.push(`${at}: redesign/jobs/jobs.json has no job ${key}`);
    const tests = acceptanceTests(specText);
    const seen = new Set<string>();
    for (const t of tests) {
      const id = t.title.split(':')[0]!.trim();
      const title = wanted.get(id);
      if (!title) {
        problems.push(
          `${at}: ${specPath} has the test "${t.title}", which is not a scenario of the job; each test is titled "<scenario id>: <scenario title>"`,
        );
        continue;
      }
      if (t.title !== title)
        problems.push(
          `${at}: ${specPath} titles ${id} "${t.title}"; the scenario's title is "${title}"`,
        );
      if (seen.has(id)) problems.push(`${at}: ${specPath} tests ${id} twice`);
      seen.add(id);
      if (/^test\.(only|fixme|skip)\(/.test(t.body))
        problems.push(
          `${at}: ${specPath} does not run ${id} (test.only, fixme or skip)`,
        );
      if (!/\bmockApi\s*\(/.test(t.body))
        problems.push(
          `${at}: ${specPath}: ${id} sets no answers for the mock; call mockApi(page, [...]) for the scenario's Given steps`,
        );
      if (!/\bexpect\s*\(/.test(t.body))
        problems.push(
          `${at}: ${specPath}: ${id} asserts nothing; its Then steps are expect(...) calls`,
        );
      if (
        !new RegExp(`\\bgoto\\s*\\(\\s*(['"\`])/${key}(\\1|[/?#])`).test(t.body)
      )
        problems.push(`${at}: ${specPath}: ${id} does not open /${key}`);
      for (const m of t.body.matchAll(/\bmethod\s*:\s*(['"`])(\w+)\1/g))
        if (!own.has(m[2]!))
          problems.push(
            `${at}: ${specPath}: ${id} answers ${m[2]}, which is not a method of the screen's endpoints`,
          );
    }
    for (const id of wanted.keys())
      if (!seen.has(id))
        problems.push(`${at}: ${specPath} has no test for ${wanted.get(id)}`);
    if (!/from\s+['"]\.\/support\/mock-api['"]/.test(specText))
      problems.push(
        `${at}: ${specPath} does not import mockApi from ./support/mock-api`,
      );
  }
  return problems;
}
