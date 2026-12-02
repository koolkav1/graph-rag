// Phase 7's conversion (D36, build step 5g): the screen-builder role writes
// each approved screen into apps/redesign-web, one screen per pull request,
// with a Playwright acceptance test per scenario of the screen's job, and
// the acceptance-verifier role quotes, for each step of each scenario, the
// lines of its test that carry it out. This checks what a script can: the
// screen's files, route and view of the API client, one test per scenario
// titled with its id that sets the mock's answers, opens the screen and
// asserts, and the verifier's quotes against the tests. Lint holds the
// screen to its own view (graph-rag-kit/screen-api), and check-acceptance
// holds the Playwright run's results.

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { apiModel, REDESIGN_E2E } from './api-client.js';
import { viewName } from './api-code.js';
import { MOCK_ROUTE } from './api-seed.js';
import { loadBrief, scenarioIndex } from './design.js';
import { exists, UserError } from './io.js';
import { loadJobs } from './jobs.js';
import type { Paths } from './paths.js';
import { REDESIGN_APP } from './redesign-web.js';
import { validate } from './schemas.js';
import { RESERVED_SCREEN_KEYS } from './screens.js';
import { scan, skipMarkers, specTests } from './spec-scan.js';
import type { AcceptanceVerify } from './types.js';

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

/** Where routes are declared, relative to the app, and how a screen's path is written there. */
export function routeFile(framework: string): string {
  return {
    angular: 'src/app/app.routes.ts',
    react: 'src/app/routes.tsx',
    next: 'src/app/screens.ts',
    vue: 'src/router/index.ts',
  }[framework]!;
}

function routePattern(framework: string, key: string): RegExp {
  const path = {
    angular: key,
    react: `/?${key}`,
    next: `/${key}`,
    vue: `/${key}`,
  }[framework]!;
  return new RegExp(`\\b(path|href)\\s*:\\s*(['"\`])${path}\\2`);
}

const routeWanted = (framework: string, key: string) =>
  framework === 'angular'
    ? `path: '${key}'`
    : framework === 'next'
      ? `href: '/${key}'`
      : `path: '/${key}'`;

/** The acceptance tests of a screen, relative to the workspace. */
export const acceptanceSpec = (key: string) =>
  `${REDESIGN_E2E}/src/${key}.spec.ts`;
/** The acceptance-verifier's reading of them, relative to the workspace. */
export const acceptanceVerifyFile = (key: string) =>
  `${REDESIGN_E2E}/src/${key}.verify.json`;

/** sha256 of a spec, line endings normalised, as the verifier binds to it. */
export const specHash = (text: string) =>
  `sha256:${createHash('sha256').update(text.replace(/\r\n?/g, '\n')).digest('hex')}`;

export interface ConversionState {
  /** The approved screens, in the brief's order. */
  screens: { key: string; title: string }[];
  /** Those with a folder in the app. */
  converted: string[];
}

const isDir = (path: string) =>
  existsSync(path) && statSync(path).isDirectory();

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

const squash = (text: string) => text.replace(/\s+/g, ' ').trim();

interface Wanted {
  title: string;
  steps: string[];
}

/**
 * Problems with the converted screens: every folder of src/app/ is an
 * approved screen or reserved, a route to an approved screen has its
 * folder, and each converted screen has its entry, route, view, tests and
 * the verifier's reading of them.
 */
export function conversionProblems(paths: Paths, framework: string): string[] {
  const state = conversionState(paths);
  const appDir = join(paths.root, APP_DIR);
  const app = (rel: string) => join(paths.root, REDESIGN_APP, rel);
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
  // src/app/mock-api/ holds Next.js's route for the mock's answers, and
  // nothing else.
  const mockDir = join(appDir, MOCK_ROUTE);
  for (const rel of filesIn(mockDir))
    if (framework !== 'next' || !['route.ts', 'route.spec.ts'].includes(rel))
      problems.push(
        `${APP_DIR}/${MOCK_ROUTE}/${rel}: ${APP_DIR}/${MOCK_ROUTE}/ holds only what api-client writes (D36)`,
      );
  if (!state) return problems;

  const routes = existsSync(app(routeFile(framework)))
    ? scan(readFileSync(app(routeFile(framework)), 'utf8')).code
    : '';
  for (const s of state.screens)
    if (
      !state.converted.includes(s.key) &&
      routePattern(framework, s.key).test(routes)
    )
      problems.push(
        `${s.key}: ${REDESIGN_APP}/${routeFile(framework)} routes /${s.key}, but ${APP_DIR}/${s.key}/ does not exist; a screen's code lives in its own folder (D36)`,
      );
  if (!state.converted.length) return problems;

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

  for (const key of state.converted) {
    const screen = brief.screens.find((s) => s.key === key)!;
    const own = new Set(
      methods
        .filter((m) => screen.endpoints.includes(m.endpoint))
        .map((m) => m.name),
    );
    const at = key;
    const entry = screenEntry(framework, key);
    if (!existsSync(app(entry)))
      problems.push(
        `${at}: ${REDESIGN_APP}/${entry} is missing; the screen enters through it (frontend-rules-${framework})`,
      );
    if (!routePattern(framework, key).test(routes))
      problems.push(
        `${at}: ${REDESIGN_APP}/${routeFile(framework)} has no route for the screen (${routeWanted(framework, key)})`,
      );
    // Lint holds the screen to its own view; here, that it uses it.
    const view = viewName(key, framework);
    const code = filesIn(join(appDir, key))
      .filter((rel) => !/\.spec\.tsx?$/.test(rel))
      .map((rel) => scan(readFileSync(join(appDir, key, rel), 'utf8')).code)
      .join('\n');
    if (own.size && !new RegExp(`\\b${view}\\b`).test(code))
      problems.push(
        `${at}: no file in ${APP_DIR}/${key}/ uses ${view}, the screen's view of the API client (D36)`,
      );

    const job = jobs.find((j) => j.key === key);
    if (!job) problems.push(`${at}: redesign/jobs/jobs.json has no job ${key}`);
    const wanted = new Map<string, Wanted>();
    for (const id of job?.use_cases.flatMap((u) => u.scenarios) ?? []) {
      const s = scenarios.get(id);
      if (!s)
        problems.push(
          `${at}: the job's scenario ${id} is not in snapshot ${brief.snapshot}; the jobs are run again first (prompts/phase6-jobs.md)`,
        );
      else wanted.set(id, { title: `${id}: ${s.title}`, steps: s.steps });
    }
    const specPath = acceptanceSpec(key);
    if (!existsSync(join(paths.root, specPath))) {
      problems.push(
        `${at}: ${specPath} is missing; it holds one acceptance test per scenario of the screen's job (D36)`,
      );
      continue;
    }
    const specText = readFileSync(join(paths.root, specPath), 'utf8');
    problems.push(...specProblems(at, specPath, specText, key, wanted, own));
    problems.push(...verifyProblems(paths, at, key, specText, wanted));
  }
  return problems;
}

/** The spec's tests against the scenarios: one each, titled, setting answers, opening the screen, asserting. */
function specProblems(
  at: string,
  specPath: string,
  specText: string,
  key: string,
  wanted: Map<string, Wanted>,
  own: Set<string>,
): string[] {
  const problems: string[] = [];
  const { code } = scan(specText);
  if (
    !/import\s*\{[^}]*\bmockApi\b[^}]*\}\s*from\s*['"]\.\/support\/mock-api['"]/.test(
      code,
    )
  )
    problems.push(
      `${at}: ${specPath} does not import mockApi from ./support/mock-api`,
    );
  if (
    !/import\s*\{[^}]*\btest\b[^}]*\}\s*from\s*['"]@playwright\/test['"]/.test(
      code,
    )
  )
    problems.push(
      `${at}: ${specPath} does not import test from @playwright/test`,
    );
  for (const marker of skipMarkers(specText))
    problems.push(
      `${at}: ${specPath} uses ${marker}; every scenario's test runs as written (D36)`,
    );
  const seen = new Set<string>();
  for (const t of specTests(specText)) {
    const label = t.title ?? '(a title built at run time)';
    const id = (t.title ?? '').split(':')[0]!.trim();
    const w = wanted.get(id);
    if (!w) {
      problems.push(
        `${at}: ${specPath} has the test "${label}", which is not a scenario of the job; each test is titled "<scenario id>: <scenario title>"`,
      );
      continue;
    }
    if (t.title !== w.title)
      problems.push(
        `${at}: ${specPath} titles ${id} "${label}"; the scenario's title is "${w.title}"`,
      );
    if (seen.has(id)) problems.push(`${at}: ${specPath} tests ${id} twice`);
    seen.add(id);
    if (t.modifier)
      problems.push(
        `${at}: ${specPath}: ${id} is test.${t.modifier}; every scenario's test runs as written`,
      );
    const answers = t.masked.search(/\bmockApi\s*\(/);
    const opens = t.masked.search(/\bgoto\s*\(/);
    if (answers === -1)
      problems.push(
        `${at}: ${specPath}: ${id} sets no answers for the mock; call mockApi(page, [...]) for the scenario's Given steps`,
      );
    else if (opens !== -1 && answers > opens)
      problems.push(
        `${at}: ${specPath}: ${id} sets the mock's answers after opening the page; call mockApi before page.goto`,
      );
    if (!/\bexpect\s*\(/.test(t.masked))
      problems.push(
        `${at}: ${specPath}: ${id} asserts nothing; its Then steps are expect(...) calls`,
      );
    if (
      !new RegExp(`\\bgoto\\s*\\(\\s*(['"\`])/${key}(\\1|[/?#])`).test(t.body)
    )
      problems.push(`${at}: ${specPath}: ${id} does not open /${key}`);
    for (const m of t.body.matchAll(/\bmethod['"]?\s*:\s*(['"`])(\w+)\1/g))
      if (!own.has(m[2]!))
        problems.push(
          `${at}: ${specPath}: ${id} answers ${m[2]}, which is not a method of the screen's endpoints`,
        );
  }
  for (const [id, w] of wanted)
    if (!seen.has(id))
      problems.push(`${at}: ${specPath} has no test for ${w.title}`);
  return problems;
}

/** The acceptance-verifier's reading: for this version of the spec, every step of every scenario quoted from its test. */
function verifyProblems(
  paths: Paths,
  at: string,
  key: string,
  specText: string,
  wanted: Map<string, Wanted>,
): string[] {
  const rel = acceptanceVerifyFile(key);
  const path = join(paths.root, rel);
  if (!existsSync(path))
    return [
      `${at}: ${rel} is missing; the acceptance-verifier role reads the tests against the scenarios (prompts/phase7-convert.md)`,
    ];
  let v: AcceptanceVerify;
  try {
    const value: unknown = JSON.parse(readFileSync(path, 'utf8'));
    const errors = validate('acceptance-verify', value);
    if (errors.length)
      return errors.map((e) => `${at}: ${rel} does not match its schema: ${e}`);
    v = value as AcceptanceVerify;
  } catch (err) {
    return [`${at}: ${rel} is not JSON: ${(err as Error).message}`];
  }
  const problems: string[] = [];
  if (v.screen !== key)
    problems.push(`${at}: ${rel} is for the screen ${v.screen}`);
  if (v.spec_hash !== specHash(specText))
    return [
      ...problems,
      `${at}: ${rel} read another version of ${acceptanceSpec(key)}; the acceptance-verifier reads the tests again after every change`,
    ];
  const tests = new Map(
    specTests(specText).map((t) => [(t.title ?? '').split(':')[0]!.trim(), t]),
  );
  const read = new Set<string>();
  for (const s of v.scenarios) {
    const w = wanted.get(s.id);
    if (!w) {
      problems.push(
        `${at}: ${rel} reads ${s.id}, which is not a scenario of the job`,
      );
      continue;
    }
    read.add(s.id);
    const steps = s.steps.map((x) => x.step);
    if (JSON.stringify(steps) !== JSON.stringify(w.steps))
      problems.push(
        `${at}: ${rel}: the steps of ${s.id} are not the scenario's, word for word and in order`,
      );
    const body = squash(tests.get(s.id)?.body ?? '');
    for (const step of s.steps) {
      for (const quote of step.quotes)
        if (!body.includes(squash(quote)))
          problems.push(
            `${at}: ${rel}: ${s.id} quotes "${quote}" for "${step.step}", which is not in its test`,
          );
      if (
        /^Then\b/.test(step.step) &&
        !step.quotes.some((q) => /\bexpect\s*\(/.test(q))
      )
        problems.push(
          `${at}: ${rel}: ${s.id} quotes no expect(...) for "${step.step}"`,
        );
    }
    if (s.verdict === 'fails')
      problems.push(
        `${at}: the acceptance-verifier finds that the test of ${s.id} does not carry out its scenario: ${s.note ?? 'no note'}`,
      );
    if (s.verdict === 'partial' && !s.note?.trim())
      problems.push(`${at}: ${rel}: ${s.id} is partial but says not why`);
  }
  for (const [id, w] of wanted)
    if (!read.has(id)) problems.push(`${at}: ${rel} does not read ${w.title}`);
  return problems;
}
