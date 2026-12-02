// What a Playwright run of the redesign app proved (D36, build step 5g):
// the shipped workflow runs the e2e project with Playwright's JSON reporter,
// and this reads the report. Every converted screen's scenarios, and the
// smoke test, passed in both themes, run as written: not skipped, not
// marked to fail, not filtered out. What the spec says is check-conversion's;
// what ran is this.

import { readFileSync } from 'node:fs';
import { acceptanceSpec, conversionState } from './conversion.js';
import { loadBrief, scenarioIndex } from './design.js';
import { exists, UserError } from './io.js';
import { loadJobs } from './jobs.js';
import type { Paths } from './paths.js';

/** The Playwright projects the generator writes: the browser in light and in dark (D36). */
export const THEMES = ['light', 'dark'];
const SMOKE = 'smoke.spec.ts';

interface ReportTest {
  projectName: string;
  expectedStatus: string;
  status: string;
  annotations?: { type: string }[];
  results?: { status: string }[];
}
interface ReportSpec {
  title: string;
  file?: string;
  tests: ReportTest[];
}
interface ReportSuite {
  title: string;
  file?: string;
  specs?: ReportSpec[];
  suites?: ReportSuite[];
}
interface Report {
  config?: { projects?: { name: string }[] };
  suites?: ReportSuite[];
}

/** Every test of the report, with the file it is in. */
function testsOf(
  report: Report,
): { file: string; title: string; test: ReportTest }[] {
  const out: { file: string; title: string; test: ReportTest }[] = [];
  const walk = (suite: ReportSuite, file: string) => {
    const here = suite.file ?? file;
    for (const spec of suite.specs ?? [])
      for (const test of spec.tests)
        out.push({ file: spec.file ?? here, title: spec.title, test });
    for (const child of suite.suites ?? []) walk(child, here);
  };
  for (const suite of report.suites ?? [])
    walk(suite, suite.file ?? suite.title);
  return out;
}

/** Why a test did not pass as written, or null when it did. */
function notPassed(test: ReportTest): string | null {
  const marked = (test.annotations ?? [])
    .map((a) => a.type)
    .filter((t) => ['skip', 'fixme', 'fail'].includes(t));
  if (marked.length) return `marked ${marked.join(', ')}`;
  if (test.expectedStatus !== 'passed')
    return `expected to be ${test.expectedStatus}`;
  const last = test.results?.at(-1)?.status;
  if (test.status !== 'expected' || last !== 'passed')
    return `${last ?? test.status}`;
  return null;
}

/** Problems with a Playwright JSON report of the e2e project. */
export function acceptanceProblems(paths: Paths, reportPath: string): string[] {
  let report: Report;
  try {
    report = JSON.parse(readFileSync(reportPath, 'utf8')) as Report;
  } catch (err) {
    throw new UserError(
      `${reportPath} is not a Playwright JSON report: ${(err as Error).message}`,
    );
  }
  const problems: string[] = [];
  const projects = (report.config?.projects ?? []).map((p) => p.name);
  for (const theme of THEMES)
    if (!projects.includes(theme))
      problems.push(
        `the run has no ${theme} project; the e2e project runs every test in both themes (D36)`,
      );
  const tests = testsOf(report);
  const need = (file: string, title: string, what: string) => {
    for (const theme of THEMES) {
      const found = tests.filter(
        (t) =>
          (t.file === file || t.file.endsWith(`/${file}`)) &&
          t.title === title &&
          t.test.projectName === theme,
      );
      if (!found.length)
        problems.push(`${what} did not run in the ${theme} theme`);
      for (const t of found) {
        const why = notPassed(t.test);
        if (why)
          problems.push(`${what} did not pass in the ${theme} theme: ${why}`);
      }
    }
  };
  const smoke = tests.filter(
    (t) => t.file === SMOKE || t.file.endsWith(`/${SMOKE}`),
  );
  if (!smoke.length) problems.push(`the smoke test (${SMOKE}) did not run`);
  for (const title of new Set(smoke.map((t) => t.title)))
    need(SMOKE, title, `the smoke test "${title}"`);

  const state = conversionState(paths);
  if (!state?.converted.length) return problems;
  const brief = loadBrief(paths, 'screens');
  const scenarios = scenarioIndex(paths, brief.snapshot);
  const jobs = exists(paths.jobs) ? loadJobs(paths).jobs : [];
  for (const key of state.converted) {
    const file = acceptanceSpec(key).split('/').pop()!;
    const job = jobs.find((j) => j.key === key);
    for (const id of job?.use_cases.flatMap((u) => u.scenarios) ?? []) {
      const s = scenarios.get(id);
      if (s) need(file, `${id}: ${s.title}`, `${key}: the test of ${id}`);
    }
  }
  return problems;
}
