// The gates. Checks never repair data: they report and fail. None of them can
// be skipped by a flag or an environment variable.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkoutPath, loadConfig, repoById } from '../lib/config.js';
import {
  type Command,
  type Ctx,
  list,
  report,
  required,
} from '../lib/command.js';
import { git, showFile } from '../lib/git.js';
import { exists, listFiles, readJson, readYaml, UserError } from '../lib/io.js';
import { type SchemaName, validate } from '../lib/schemas.js';
import {
  capabilityOf,
  dataIds,
  endpointsById,
  loadEvidence,
  loadInventories,
  loadLedger,
  loadManifest,
  loadOptional,
  loadScenarios,
  loadVerify,
} from '../lib/snapshot.js';
import { loadChanges } from '../lib/phase2.js';
import { checkRoadmapPr, type DeciderRules } from '../lib/roadmap.js';
import { checkScreenDecisionPr } from '../lib/screens.js';
import { dataFactProblems, secretProblems } from '../lib/data-contract.js';
import { onlyShapesDiffer, shapeProblems } from '../lib/shapes.js';
import {
  contractEvidenceProblems,
  openapiSchemaProblems,
} from '../lib/contracts.js';
import { gitSources } from './contracts.js';
import {
  deltaContext,
  deltaProblems,
  loadDeltaInputs,
} from './delta-checks.js';
import type {
  Evidence,
  Inventory,
  Ledger,
  Manifest,
  ScenarioFile,
  Taxonomy,
  VerifyFile,
} from '../lib/types.js';

const MAX_SNIPPET_LINES = 25;

// ---------------------------------------------------------------------------
// validate
// ---------------------------------------------------------------------------

/** Which schema a repo-relative path uses, or null for files the kit does not own. */
export function schemaFor(
  path: string,
): { schema: SchemaName; yaml: boolean } | null {
  const rules: [RegExp, SchemaName, boolean?][] = [
    [/^capabilities\.config\.yaml$/, 'config', true],
    [/^ids\/endpoints\.json$/, 'ids-endpoints'],
    [/^ids\/scenarios\.json$/, 'ids-scenarios'],
    [/^history\/[^/]+\.commits\.json$/, 'commits'],
    [/^history\/[^/]+\.pull-requests\.json$/, 'pull-requests'],
    [/^jira\/issues\.json$/, 'issues'],
    [/^jira\/links\.json$/, 'ticket-links'],
    [/^snapshots\/[^/]+\/manifest\.json$/, 'manifest'],
    [/^snapshots\/[^/]+\/run-config\.json$/, 'run-config'],
    [/^snapshots\/[^/]+\/ledger\.json$/, 'ledger'],
    [/^snapshots\/[^/]+\/capabilities\.yaml$/, 'taxonomy', true],
    [/^snapshots\/[^/]+\/inventory\/join\.json$/, 'join'],
    [/^snapshots\/[^/]+\/diff\/changes\.json$/, 'changes'],
    [/^snapshots\/[^/]+\/diff\/matches\.json$/, 'matches'],
    [/^snapshots\/[^/]+\/data\/deltas\/[^/]+\.json$/, 'delta'],
    [/^snapshots\/[^/]+\/data\/delta-verify\/[^/]+\.json$/, 'delta-verify'],
    [/^snapshots\/[^/]+\/inventory\/[^/]+\.json$/, 'inventory'],
    [/^snapshots\/[^/]+\/data\/evidence\/[^/]+\.json$/, 'evidence'],
    [/^snapshots\/[^/]+\/data\/scenarios\/[^/]+\.json$/, 'scenarios'],
    [/^snapshots\/[^/]+\/data\/verify\/[^/]+\.json$/, 'verify'],
    [/^snapshots\/[^/]+\/changelog\.json$/, 'changelog'],
    [/^snapshots\/[^/]+\/contracts\/proto\/index\.json$/, 'proto-index'],
    [/^snapshots\/[^/]+\/contracts\/changes\.json$/, 'contract-changes'],
    [/^snapshots\/[^/]+\/contracts\/data\.json$/, 'data-contract'],
    [/^snapshots\/[^/]+\/contracts\/runtime\.json$/, 'runtime-contract'],
    [/^graph\/loaded(\.client)?\.json$/, 'graph-loaded'],
    [/^client-projection\.yaml$/, 'client-projection', true],
    [/^triage\/labels\.json$/, 'triage-labels'],
    [/^triage\/eval\/plan\.json$/, 'triage-eval-plan'],
    [/^triage\/eval\/report\.json$/, 'triage-eval-report'],
    [/^triage\/eval\/context\/[^/]+\.json$/, 'triage-context'],
    [/^triage\/eval\/judgements\/[^/]+\.json$/, 'triage-judgement'],
    [/^roadmap\/signals\.json$/, 'gap-signals'],
    [/^roadmap\/proposals\.json$/, 'roadmap-proposals'],
    [/^roadmap\/roadmap\.json$/, 'roadmap'],
    [/^inputs\/traffic\.json$/, 'traffic'],
    [/^redesign\/chat\/brief\.json$/, 'design-brief'],
    [/^redesign\/screens\/brief\.json$/, 'screens-brief'],
    [/^redesign\/[^/]+\/stitch\.json$/, 'stitch-project'],
    [/^redesign\/[^/]+\/designs\/[^/]+\/normalize\.json$/, 'design-normalize'],
    [/^redesign\/conventions\/[^/]+\.json$/, 'conventions'],
    [/^redesign\/chat\/pull-request\.json$/, 'chat-pull-request'],
    [/^redesign\/jobs\/inputs\.json$/, 'job-inputs'],
    [/^redesign\/jobs\/jobs\.json$/, 'jobs'],
    [/^redesign\/screens\/inputs\.json$/, 'screen-inputs'],
    [/^redesign\/screens\/ranking\.json$/, 'screen-ranking'],
    [/^redesign\/screens\/decision\.json$/, 'screen-decision'],
  ];
  for (const [re, schema, yaml] of rules)
    if (re.test(path)) return { schema, yaml: !!yaml };
  return null;
}

export function validateRepo(root: string): string[] {
  const problems: string[] = [];
  if (!exists(`${root}/capabilities.config.yaml`))
    return [
      `${root} has no capabilities.config.yaml; is this a capabilities repo?`,
    ];
  for (const file of listFiles(root)) {
    if (file.startsWith('node_modules/') || file.startsWith('.git/')) continue;
    // Phase 8: the API contract is OpenAPI 3.1, checked against its own
    // schema (D40).
    if (/^snapshots\/[^/]+\/contracts\/openapi\.yaml$/.test(file)) {
      try {
        for (const p of openapiSchemaProblems(readYaml(`${root}/${file}`)))
          problems.push(`${file} ${p}`);
      } catch (err) {
        problems.push((err as Error).message);
      }
      continue;
    }
    const rule = schemaFor(file);
    if (!rule) continue;
    try {
      const data = rule.yaml
        ? readYaml(`${root}/${file}`)
        : readJson(`${root}/${file}`);
      const found = validate(rule.schema, data);
      for (const p of found) problems.push(`${file} ${p}`);
      if (
        (rule.schema === 'data-contract' ||
          rule.schema === 'runtime-contract') &&
        !found.length
      )
        for (const p of secretProblems(data, file)) problems.push(p);
      if (rule.schema === 'inventory' && !found.length)
        for (const p of [
          ...shapeProblems(data as Inventory),
          ...dataFactProblems(data as Inventory),
        ])
          problems.push(`${file} ${p}`);
    } catch (err) {
      problems.push((err as Error).message);
    }
  }
  return problems;
}

export const validateCommand: Command = {
  name: 'validate',
  summary: 'Check every data file in the repo against its JSON schema',
  usage: '',
  run: (ctx) => report(ctx, 'validate', validateRepo(ctx.paths.root)),
};

// ---------------------------------------------------------------------------
// check-evidence
// ---------------------------------------------------------------------------

const normalise = (text: string) =>
  text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''))
    .join('\n')
    .replace(/\n+$/, '');

export type FileReader = (
  repo: string,
  commit: string,
  path: string,
) => string | null;

export function gitReader(ctx: Ctx): FileReader {
  const config = loadConfig(ctx.paths);
  return (repo, commit, path) =>
    showFile(checkoutPath(ctx.paths, repoById(config, repo)), commit, path);
}

/** Every snippet must equal the recorded lines of the file at the manifest commit. */
export function checkEvidenceFiles(
  evidence: Evidence[],
  manifest: Manifest,
  read: FileReader,
): string[] {
  const problems: string[] = [];
  const cache = new Map<string, string | null>();
  for (const file of evidence) {
    const where = `${file.endpoint_id}.${file.side}`;
    const seen = new Set<string>();
    for (const item of file.evidence) {
      const at = `${where} ${item.ev}`;
      if (seen.has(item.ev)) problems.push(`${at}: duplicate evidence id`);
      seen.add(item.ev);
      const pinned = manifest.repos[item.repo];
      if (!pinned) {
        problems.push(
          `${at}: repo "${item.repo}" is not in this snapshot's manifest`,
        );
        continue;
      }
      const [start, end] = item.lines;
      if (end < start)
        problems.push(`${at}: line range ${start}-${end} is backwards`);
      if (end - start + 1 > MAX_SNIPPET_LINES) {
        problems.push(
          `${at}: ${end - start + 1} lines; the limit is ${MAX_SNIPPET_LINES}`,
        );
      }
      const key = `${item.repo}\0${item.file}`;
      if (!cache.has(key))
        cache.set(key, read(item.repo, pinned.commit, item.file));
      const content = cache.get(key);
      if (content == null) {
        problems.push(
          `${at}: ${item.file} does not exist in ${item.repo} at ${pinned.commit.slice(0, 12)}`,
        );
        continue;
      }
      const actual = content
        .replace(/\r\n?/g, '\n')
        .split('\n')
        .slice(start - 1, end)
        .join('\n');
      if (normalise(actual) !== normalise(item.snippet)) {
        const want = normalise(actual).split('\n');
        const got = normalise(item.snippet).split('\n');
        const i = want.findIndex((l, n) => l !== got[n]);
        const line = i < 0 ? Math.min(want.length, got.length) : i;
        problems.push(
          `${at}: snippet differs from ${item.file} L${start}-L${end} at line ${start + line}\n` +
            `      source : ${JSON.stringify(want[line] ?? '<end of range>')}\n` +
            `      snippet: ${JSON.stringify(got[line] ?? '<end of snippet>')}`,
        );
      }
    }
  }
  return problems;
}

function idsFor(
  ctx: Ctx,
  snapshot: string,
  kind: 'evidence' | 'scenarios' | 'verify',
): string[] {
  const ids = list(ctx, 'ids');
  return ids.length ? ids : dataIds(ctx.paths, snapshot, kind);
}

export const checkEvidenceCommand: Command = {
  name: 'check-evidence',
  summary:
    'Re-read every evidence snippet from git at the manifest commit; fail on any difference',
  usage: '--snapshot <label> [--ids EP-0001,EP-0002]',
  options: {
    snapshot: { type: 'string' },
    ids: { type: 'string', multiple: true },
  },
  run(ctx) {
    const snapshot = required(ctx, 'snapshot');
    const manifest = loadManifest(ctx.paths, snapshot);
    const files = idsFor(ctx, snapshot, 'evidence').flatMap((id) =>
      loadEvidence(ctx.paths, snapshot, id),
    );
    // Phase 8: the contract's citations and .proto copies are evidence too.
    const contract =
      exists(ctx.paths.openapi(snapshot)) && !list(ctx, 'ids').length;
    return report(
      ctx,
      'check-evidence',
      [
        ...checkEvidenceFiles(files, manifest, gitReader(ctx)),
        ...(contract
          ? contractEvidenceProblems(ctx.paths, snapshot, gitSources(ctx.paths))
          : []),
      ],
      `ok (${files.length} files${contract ? ', and the contract' : ''})`,
    );
  },
};

// ---------------------------------------------------------------------------
// check-verdicts
// ---------------------------------------------------------------------------

export function checkVerdicts(
  scenarios: ScenarioFile,
  verify: VerifyFile,
  evidence: Evidence[],
): string[] {
  const id = scenarios.endpoint_id;
  const problems: string[] = [];
  const items = new Map(
    evidence.flatMap((f) => f.evidence.map((e) => [e.ev, e] as const)),
  );
  // Evidence ids are per side; a duplicate across sides would make citations ambiguous.
  const all = evidence.flatMap((f) => f.evidence.map((e) => e.ev));
  if (new Set(all).size !== all.length)
    problems.push(`${id}: the same evidence id is used on both sides`);

  for (const s of scenarios.scenarios) {
    for (const [i, step] of s.steps.entries()) {
      for (const ev of step.ev)
        if (!items.has(ev))
          problems.push(`${id} ${s.local_key} step ${i}: cites unknown ${ev}`);
    }
  }
  const keys = new Set(scenarios.scenarios.map((s) => s.local_key));
  const verdictKeys = new Set(verify.scenario_verdicts.map((v) => v.local_key));
  for (const k of keys)
    if (!verdictKeys.has(k)) problems.push(`${id} ${k}: no verdict`);
  for (const k of verdictKeys)
    if (!keys.has(k))
      problems.push(`${id} ${k}: verdict for a scenario that does not exist`);

  let pass = 0;
  let fail = 0;
  for (const v of verify.scenario_verdicts) {
    const scenario = scenarios.scenarios.find(
      (s) => s.local_key === v.local_key,
    );
    if (!scenario) continue;
    const indexes = v.steps.map((s) => s.index).sort((a, b) => a - b);
    const expected = scenario.steps.map((_, i) => i);
    if (indexes.join() !== expected.join()) {
      problems.push(
        `${id} ${v.local_key}: results cover steps [${indexes}] but the scenario has steps [${expected}]`,
      );
    }
    for (const r of v.steps) {
      const step = scenario.steps[r.index];
      if (!step) continue;
      if (r.result !== 'uncited') {
        const snippets = step.ev.map((ev) => items.get(ev)?.snippet ?? '');
        if (!r.quote)
          problems.push(
            `${id} ${v.local_key} step ${r.index}: result has no quote`,
          );
        else if (!snippets.some((s) => s.includes(r.quote))) {
          problems.push(
            `${id} ${v.local_key} step ${r.index}: quote is not an exact substring of a cited snippet`,
          );
        }
      }
    }
    const allSupported =
      v.steps.length > 0 && v.steps.every((r) => r.result === 'supported');
    if (v.verdict === 'pass' && !allSupported) {
      problems.push(
        `${id} ${v.local_key}: verdict is pass but not every step is supported`,
      );
    }
    if (v.verdict === 'fail' && allSupported)
      problems.push(
        `${id} ${v.local_key}: verdict is fail but every step is supported`,
      );
    if (v.verdict === 'pass') pass++;
    else fail++;
  }
  if (verify.summary.pass !== pass || verify.summary.fail !== fail) {
    problems.push(
      `${id}: summary says ${verify.summary.pass} pass / ${verify.summary.fail} fail, verdicts say ${pass} / ${fail}`,
    );
  }
  for (const gap of verify.coverage_gaps) {
    if (!items.has(gap.ev))
      problems.push(`${id}: coverage gap names unknown ${gap.ev}`);
  }
  return problems;
}

export const checkVerdictsCommand: Command = {
  name: 'check-verdicts',
  summary:
    'Check verifier files: every step judged, every quote an exact substring of a cited snippet',
  usage: '--snapshot <label> [--ids EP-0001,EP-0002]',
  options: {
    snapshot: { type: 'string' },
    ids: { type: 'string', multiple: true },
  },
  run(ctx) {
    const snapshot = required(ctx, 'snapshot');
    const problems: string[] = [];
    const ids = idsFor(ctx, snapshot, 'verify');
    for (const id of ids) {
      const scenarios = loadScenarios(ctx.paths, snapshot, id);
      const verify = loadVerify(ctx.paths, snapshot, id);
      if (!scenarios || !verify) {
        problems.push(
          `${id}: needs both data/scenarios/${id}.json and data/verify/${id}.json`,
        );
        continue;
      }
      problems.push(
        ...checkVerdicts(
          scenarios,
          verify,
          loadEvidence(ctx.paths, snapshot, id),
        ),
      );
    }
    return report(
      ctx,
      'check-verdicts',
      problems,
      `ok (${ids.length} endpoints)`,
    );
  },
};

// ---------------------------------------------------------------------------
// check-ledger
// ---------------------------------------------------------------------------

/** True when every kept scenario passed and the verifier found no coverage gaps. */
export function isVerifiedClean(
  scenarios: ScenarioFile | null,
  verify: VerifyFile | null,
): boolean {
  if (!scenarios || !verify || !scenarios.scenarios.length) return false;
  return (
    verify.coverage_gaps.length === 0 &&
    scenarios.scenarios.every(
      (s) =>
        verify.scenario_verdicts.find((v) => v.local_key === s.local_key)
          ?.verdict === 'pass',
    )
  );
}

export function checkLedger(ctx: Ctx, snapshot: string): string[] {
  const config = loadConfig(ctx.paths);
  const ledger = loadLedger(ctx.paths, snapshot);
  const endpoints = endpointsById(loadInventories(ctx.paths, config, snapshot));
  const taxonomy = loadOptional<Taxonomy>(
    ctx.paths.taxonomy(snapshot),
    'taxonomy',
    true,
  );
  const caps = taxonomy ? capabilityOf(taxonomy) : null;
  const problems: string[] = [];
  const rowIds = new Set(ledger.rows.map((r) => r.endpoint_id));
  for (const id of endpoints.keys())
    if (!rowIds.has(id))
      problems.push(`${id}: in the inventory but not in the ledger`);
  for (const id of rowIds)
    if (!endpoints.has(id))
      problems.push(`${id}: in the ledger but not in the inventory`);
  if (rowIds.size !== ledger.rows.length)
    problems.push('the ledger has duplicate rows');

  for (const row of ledger.rows) {
    const id = row.endpoint_id;
    if (caps && row.capability && caps.get(id) !== row.capability) {
      problems.push(
        `${id}: ledger capability ${row.capability} differs from capabilities.yaml (${caps.get(id) ?? 'unassigned'})`,
      );
    }
    const scenarios = loadScenarios(ctx.paths, snapshot, id);
    if (row.status === 'verified') {
      if (!row.capability)
        problems.push(`${id}: verified but has no capability`);
      if (!isVerifiedClean(scenarios, loadVerify(ctx.paths, snapshot, id))) {
        problems.push(
          `${id}: marked verified, but its verify file does not pass every scenario with no coverage gaps`,
        );
      }
      if (scenarios && scenarios.capability !== row.capability) {
        problems.push(
          `${id}: scenario file capability ${scenarios.capability} differs from the ledger`,
        );
      }
    }
    if (row.status === 'needs_human' && !row.last_error)
      problems.push(`${id}: needs_human with no reason in last_error`);
  }
  if (ledger.from) problems.push(...walkLedgerProblems(ctx, snapshot, ledger));
  return problems;
}

/** Phase 2 ledgers: every row matches diff/changes.json, and every verified delta passes its checks. */
function walkLedgerProblems(
  ctx: Ctx,
  snapshot: string,
  ledger: Ledger,
): string[] {
  const problems: string[] = [];
  const changes = loadChanges(ctx.paths, snapshot);
  if (changes.from !== ledger.from)
    problems.push(
      `the ledger walks from ${ledger.from}, diff/changes.json from ${changes.from}`,
    );
  const kind = new Map(changes.endpoints.map((e) => [e.endpoint_id, e.change]));
  for (const row of ledger.rows) {
    if (!row.change) {
      problems.push(`${row.endpoint_id}: a Phase 2 row needs "change"`);
      continue;
    }
    if (kind.get(row.endpoint_id) !== row.change)
      problems.push(
        `${row.endpoint_id}: ledger says ${row.change}, diff/changes.json says ${kind.get(row.endpoint_id) ?? 'nothing'}`,
      );
  }
  const shared = deltaContext(
    ctx.paths,
    loadConfig(ctx.paths),
    snapshot,
    false,
  );
  for (const row of ledger.rows) {
    if (row.status !== 'verified' || row.change === 'carried') continue;
    const inputs = loadDeltaInputs(ctx.paths, snapshot, row, shared);
    problems.push(...deltaProblems(inputs));
    if (inputs.deltaVerify?.verdict !== 'pass')
      problems.push(
        `${row.endpoint_id}: marked verified, but the delta verifier did not pass it`,
      );
  }
  return problems;
}

export const checkLedgerCommand: Command = {
  name: 'check-ledger',
  summary:
    'Check the ledger matches the inventory, the taxonomy and the verify files',
  usage: '--snapshot <label>',
  options: { snapshot: { type: 'string' } },
  run: (ctx) =>
    report(ctx, 'check-ledger', checkLedger(ctx, required(ctx, 'snapshot'))),
};

// ---------------------------------------------------------------------------
// check-coverage
// ---------------------------------------------------------------------------

export function coverageGaps(ledger: Ledger): string[] {
  return ledger.rows
    .filter((r) => r.status === 'queued')
    .map((r) => `${r.endpoint_id}: still queued`);
}

export const checkCoverageCommand: Command = {
  name: 'check-coverage',
  summary:
    'Phase 1 and 2 gate: every entry point has verified scenarios or an open item',
  usage: '--snapshot <label>',
  options: { snapshot: { type: 'string' } },
  run(ctx) {
    const snapshot = required(ctx, 'snapshot');
    const ledger = loadLedger(ctx.paths, snapshot);
    const verified = ledger.rows.filter((r) => r.status === 'verified').length;
    const human = ledger.rows.filter((r) => r.status === 'needs_human').length;
    return report(
      ctx,
      'check-coverage',
      [...checkLedger(ctx, snapshot), ...coverageGaps(ledger)],
      `ok (${verified} verified, ${human} open items)`,
    );
  },
};

// ---------------------------------------------------------------------------
// check-pr
// ---------------------------------------------------------------------------

/** Rules about what a pull request may change, judged against the base branch. */
export function checkPr(
  root: string,
  base: string,
  rules: DeciderRules & { screenDeciders?: string[] } = {},
): string[] {
  const problems: string[] = [];
  // --no-renames: a renamed file shows as deleted, so moving a person's
  // file away counts as removing it.
  const changed = git(root, [
    'diff',
    '--name-only',
    '--no-renames',
    `${base}...HEAD`,
  ])
    .split('\n')
    .filter(Boolean);

  // 1. ids/ is append-only: the base rows must be an unchanged prefix of the new rows.
  for (const [file, key] of [
    ['ids/endpoints.json', 'endpoints'],
    ['ids/scenarios.json', 'scenarios'],
  ] as const) {
    if (!changed.includes(file)) continue;
    const before = showFile(root, base, file);
    if (!before) continue;
    const oldRows =
      (JSON.parse(before) as Record<string, unknown[]>)[key] ?? [];
    const newRows = exists(`${root}/${file}`)
      ? ((readJson(`${root}/${file}`) as Record<string, unknown[]>)[key] ?? [])
      : [];
    oldRows.forEach((row, i) => {
      const now = newRows[i] as { aliases?: unknown[] } | undefined;
      const was = row as { aliases?: unknown[] };
      // Endpoint rows may gain aliases; everything else must be identical.
      const strip = (r: { aliases?: unknown[] } | undefined) =>
        r && {
          ...r,
          aliases: (r.aliases ?? []).slice(0, was.aliases?.length ?? 0),
        };
      if (JSON.stringify(strip(now)) !== JSON.stringify(strip(was))) {
        problems.push(
          `${file}: row ${i} was changed or removed; ids are append-only`,
        );
      }
    });
  }

  // 2. Rendered files change only together with the data they are rendered from.
  const anyData = changed.some(
    (f) =>
      /^snapshots\/[^/]+\/(data\/|diff\/|ledger\.json$|capabilities\.yaml$|contracts\/changes\.json$)/.test(
        f,
      ) || f.startsWith('ids/'),
  );
  if (changed.includes('CHANGELOG.md') && !anyData)
    problems.push(
      'CHANGELOG.md changed without any data change; edit data and re-render',
    );
  const bySnapshot = new Map<string, string[]>();
  for (const f of changed) {
    const m = f.match(/^snapshots\/([^/]+)\/(.+)$/);
    if (m) bySnapshot.set(m[1], [...(bySnapshot.get(m[1]) ?? []), m[2]]);
  }
  for (const [snapshot, files] of bySnapshot) {
    const rendered = files.filter(
      (f) =>
        f.startsWith('capabilities/') ||
        f === 'index.md' ||
        f === 'changelog.md' ||
        f === 'changelog.json',
    );
    const data = files.filter(
      (f) =>
        f.startsWith('data/') ||
        f.startsWith('diff/') ||
        f === 'ledger.json' ||
        f === 'capabilities.yaml' ||
        // Phase 8: the changelog renders the contract changes (D41).
        f === 'contracts/changes.json',
    );
    if (
      rendered.length &&
      !data.length &&
      !changed.some((f) => f.startsWith('ids/'))
    ) {
      problems.push(
        `snapshots/${snapshot}: rendered files changed without any data change; edit data and re-render`,
      );
    }
    // 3. The inventory is frozen once work has started on the snapshot,
    // except that extract-types may add the type shapes (types, params) and
    // extract-data the database and runtime sections.
    const facts = files.filter(
      (f) =>
        f.startsWith('inventory/') &&
        !shapesOnly(root, base, `snapshots/${snapshot}/${f}`),
    );
    if (facts.length) {
      const ledger = showFile(root, base, `snapshots/${snapshot}/ledger.json`);
      if (
        ledger &&
        (JSON.parse(ledger) as Ledger).rows.some((r) => r.status !== 'queued')
      ) {
        problems.push(
          `snapshots/${snapshot}: inventory changed after Phase 1 work started on this snapshot`,
        );
      }
    }
  }

  // 4. Roadmap decisions are a person's, set in a pull request of their own.
  problems.push(...checkRoadmapPr(root, base, changed, rules));
  // 5. So is the approval of the first screens of the redesign (D36).
  problems.push(
    ...checkScreenDecisionPr(root, changed, {
      author: rules.author,
      deciders: rules.screenDeciders,
    }),
  );
  // 6. A converted screen is held to the brief and the jobs of the base
  // branch: its pull request changes neither, and converts one screen
  // (D36). What api-client and chat-preview write may change with them.
  const generated =
    /^apps\/redesign-web\/src\/app\/(api|mock-api|preview)\/|^apps\/redesign-web-e2e\/src\/support\//;
  const screenKey = (file: string) =>
    /^apps\/redesign-web\/src\/app\/([^/]+)\//.exec(file)?.[1] ??
    /^apps\/redesign-web-e2e\/src\/([^/]+)\.(spec\.ts|verify\.json)$/.exec(
      file,
    )?.[1] ??
    null;
  const screenFiles = changed.filter(
    (f) =>
      !generated.test(f) &&
      screenKey(f) &&
      !['ui', 'smoke'].includes(screenKey(f)!),
  );
  if (screenFiles.length) {
    const redesign = changed.filter((f) => f.startsWith('redesign/'));
    if (redesign.length)
      problems.push(
        `this pull request changes a converted screen and ${redesign.join(', ')}; a screen is converted against the brief and jobs already merged, so they change in a pull request of their own (D36)`,
      );
    // The screens of the brief; a stray folder is check-conversion's.
    let approved: string[] = [];
    try {
      approved =
        (
          readJson(`${root}/redesign/screens/brief.json`) as {
            screens?: { key: string }[];
          }
        ).screens?.map((x) => x.key) ?? [];
    } catch {
      approved = [];
    }
    const keys = [...new Set(screenFiles.map((f) => screenKey(f)!))]
      .filter((k) => approved.includes(k))
      .sort();
    if (keys.length > 1)
      problems.push(
        `this pull request changes the screens ${keys.join(', ')}; one screen per pull request (D36)`,
      );
  }
  return problems;
}

/** A changed inventory file whose facts are unchanged: only what extract-types and extract-data add differs from the base. */
function shapesOnly(root: string, base: string, path: string): boolean {
  if (path.endsWith('/join.json')) return false;
  const before = showFile(root, base, path);
  const now = join(root, path);
  if (!before || !existsSync(now)) return false;
  try {
    return onlyShapesDiffer(
      JSON.parse(before) as Inventory,
      JSON.parse(readFileSync(now, 'utf8')) as Inventory,
    );
  } catch {
    return false;
  }
}

const logins = (raw: string | undefined) =>
  (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * Who may decide: the pull request's author (--author); ROADMAP_DECIDERS for
 * roadmap decisions, and SCREEN_DECIDERS (else ROADMAP_DECIDERS) for the
 * screens of the redesign.
 */
export function deciderRules(ctx: {
  opts: Record<string, unknown>;
  env: NodeJS.ProcessEnv;
}): DeciderRules & { screenDeciders: string[] } {
  const author =
    typeof ctx.opts.author === 'string' && ctx.opts.author.trim()
      ? ctx.opts.author.trim()
      : undefined;
  const deciders = logins(ctx.env.ROADMAP_DECIDERS);
  const screens = logins(ctx.env.SCREEN_DECIDERS);
  return {
    author,
    deciders,
    screenDeciders: screens.length ? screens : deciders,
  };
}

export const checkPrCommand: Command = {
  name: 'check-pr',
  summary:
    "Pull request rules: ids append-only, rendered files only with data, frozen inventories, roadmap decisions and the screens' approval only in a pull request of their own",
  usage:
    '--base <ref> [--author <login>]   env: ROADMAP_DECIDERS (comma-separated logins allowed to set roadmap decisions), SCREEN_DECIDERS (allowed to approve the screens; ROADMAP_DECIDERS when unset)',
  options: { base: { type: 'string' }, author: { type: 'string' } },
  run(ctx) {
    const base = required(ctx, 'base');
    if (!git(ctx.paths.root, ['rev-parse', '--verify', base]).trim())
      throw new UserError(`unknown base ${base}`);
    return report(
      ctx,
      'check-pr',
      checkPr(ctx.paths.root, base, deciderRules(ctx)),
    );
  },
};
