// Data to Markdown. Nobody edits the rendered files by hand: change the data
// and render again. The same data always renders the same bytes.

import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig, permalink, repoById } from '../lib/config.js';
import {
  type Command,
  type Ctx,
  list,
  report,
  required,
  str,
} from '../lib/command.js';
import {
  exists,
  listFiles,
  toJson,
  toYaml,
  UserError,
  writeText,
} from '../lib/io.js';
import { loadDelta } from '../lib/phase2.js';
import {
  buildChangelog,
  changelogMarkdown,
  rootChangelog,
} from './changelog.js';
import { Paths } from '../lib/paths.js';
import {
  endpointsById,
  loadEvidence,
  loadInventories,
  loadLedger,
  loadManifest,
  loadOptional,
  loadScenarioIds,
  loadScenarios,
  loadTaxonomy,
} from '../lib/snapshot.js';
import type {
  Config,
  Evidence,
  Join,
  Manifest,
  VerifyFile,
} from '../lib/types.js';
import { scenarioIdOf } from './ledger.js';

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

function evidenceLink(
  config: Config,
  manifest: Manifest,
  item: Evidence['evidence'][number],
): string {
  const repo = repoById(config, item.repo);
  const commit = manifest.repos[item.repo]?.commit ?? '';
  const [start, end] = item.lines;
  const name = item.file.split('/').at(-1);
  return `[${name} L${start}-L${end}](${permalink(repo, commit, item.file, start, end)})`;
}

/** Render every capability file and index.md of a snapshot into outDir. Returns relative paths written. */
export function renderSnapshot(
  paths: Paths,
  snapshot: string,
  outDir: string,
): string[] {
  const config = loadConfig(paths);
  const manifest = loadManifest(paths, snapshot);
  const ledger = loadLedger(paths, snapshot);
  const taxonomy = loadTaxonomy(paths, snapshot);
  const endpoints = endpointsById(loadInventories(paths, config, snapshot));
  const joinData = loadOptional<Join>(paths.join(snapshot), 'join');
  const ids = loadScenarioIds(paths);
  const rows = new Map(ledger.rows.map((r) => [r.endpoint_id, r]));
  const deltaCache = new Map<string, ReturnType<typeof loadDelta>>();
  const deltas = (id: string) => {
    if (!deltaCache.has(id)) deltaCache.set(id, loadDelta(paths, snapshot, id));
    return deltaCache.get(id)!;
  };
  const written: string[] = [];
  const indexRows: string[] = [];

  for (const area of taxonomy.areas) {
    for (const cap of area.capabilities) {
      const qualified = `${area.slug}.${cap.slug}`;
      const epIds = [...cap.endpoint_ids].sort();
      const lines: string[] = [];
      const repos = Object.fromEntries(
        Object.entries(manifest.repos)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([id, r]) => [id, { ref: r.ref, commit: r.commit }]),
      );
      lines.push('---');
      lines.push(
        toYaml({
          capability: qualified,
          name: cap.name,
          snapshot,
          repos,
          endpoints: epIds,
        }).trimEnd(),
      );
      lines.push('---');
      lines.push(`# ${cap.name}`, '');
      lines.push(
        '<!-- Rendered by kit-tools render. Do not edit: change the data and render again. -->',
        '',
      );

      lines.push(
        '## Entry points',
        '',
        '| ID | Call | Entry class | Screens | Status |',
        '| --- | --- | --- | --- | --- |',
      );
      const openItems: string[] = [];
      const scenarioSections: string[] = [];
      let verifiedCount = 0;
      let scenarioCount = 0;
      for (const id of epIds) {
        const ep = endpoints.get(id)?.endpoint;
        const row = rows.get(id);
        const evidence = loadEvidence(paths, snapshot, id);
        const screens = new Set<string>();
        for (const f of evidence)
          for (const c of f.callers ?? [])
            c.ui_routes.forEach((r) => screens.add(r));
        const hasCaller = joinData?.links.some((l) => l.endpoint_id === id);
        const screenText = screens.size
          ? [...screens]
              .sort()
              .map((s) => `\`${s}\``)
              .join(', ')
          : hasCaller
            ? 'called from UI'
            : 'none';
        lines.push(
          `| ${id} | \`${cell(ep ? `${ep.verb} ${ep.route}` : 'unknown')}\` | ${ep?.entry_class ?? 'unknown'} | ${screenText} | ${row?.status ?? 'missing'} |`,
        );

        if (row?.status === 'needs_human')
          openItems.push(
            `- ${id}: needs a person: ${row.last_error ?? 'no reason recorded'}`,
          );
        if (row?.status === 'queued')
          openItems.push(`- ${id}: not processed yet`);
        if (row?.status !== 'verified') continue;
        verifiedCount++;
        const file = loadScenarios(paths, snapshot, id);
        if (!file) continue;
        const items = new Map(
          evidence.flatMap((f) => f.evidence.map((e) => [e.ev, e] as const)),
        );
        for (const u of file.unknowns)
          openItems.push(
            `- ${id}: unknown: ${u.question} (blocked on ${u.blocking_ev.join(', ') || 'no evidence'})`,
          );
        for (const s of file.scenarios) {
          scenarioCount++;
          const sid = scenarioIdOf(ids, id, s.title) ?? 'unregistered';
          const relation = ledger.from
            ? deltas(id)?.scenarios.find((d) => d.local_key === s.local_key)
                ?.relation
            : undefined;
          const marker =
            relation === 'changed' || relation === 'added'
              ? ` · ${relation === 'added' ? 'new' : 'changed'} in ${snapshot}`
              : '';
          const cited = [...new Set(s.steps.flatMap((st) => st.ev))].sort(
            (a, b) => Number(a.slice(1)) - Number(b.slice(1)),
          );
          scenarioSections.push(
            `### ${s.title}`,
            '',
            `\`${sid}\` · ${id} · ${s.status} · from ${s.source} · confidence ${s.confidence}${marker}`,
            '',
            '~~~gherkin',
            `Scenario: ${s.title}`,
            ...s.steps.map((st) => `  ${st.kw} ${st.text}`),
            '~~~',
            '',
            `Evidence: ${cited.map((ev) => (items.has(ev) ? evidenceLink(config, manifest, items.get(ev)!) : ev)).join(' · ')}`,
            '',
          );
        }
      }
      lines.push('', '## Scenarios', '');
      lines.push(
        ...(scenarioSections.length
          ? scenarioSections
          : ['No verified scenarios yet.', '']),
      );
      lines.push('## Open items', '');
      lines.push(...(openItems.length ? openItems : ['None.']));
      lines.push('');

      const rel = `capabilities/${area.slug}/${cap.slug}.md`;
      writeText(join(outDir, rel), lines.join('\n'));
      written.push(rel);
      const human = epIds.filter(
        (id) => rows.get(id)?.status === 'needs_human',
      ).length;
      const queued = epIds.filter(
        (id) => rows.get(id)?.status === 'queued',
      ).length;
      indexRows.push(
        `| [${cell(area.name)} / ${cell(cap.name)}](${rel}) | ${epIds.length} | ${verifiedCount} | ${scenarioCount} | ${human} | ${queued} |`,
      );
    }
  }

  const total = ledger.rows.length;
  const count = (s: string) => ledger.rows.filter((r) => r.status === s).length;
  const index = [
    `# Capabilities at ${snapshot}`,
    '',
    '<!-- Rendered by kit-tools render. Do not edit: change the data and render again. -->',
    '',
    `${total} entry points: ${count('verified')} verified, ${count('needs_human')} need a person, ${count('queued')} not processed yet.`,
    joinData
      ? `Frontend-to-backend join rate: ${(joinData.join_rate * 100).toFixed(1)}%.`
      : '',
    ledger.from
      ? `Walked from ${ledger.from}; what changed is in [changelog.md](changelog.md).`
      : '',
    '',
    '| Capability | Entry points | Verified | Scenarios | Need a person | Not processed |',
    '| --- | --- | --- | --- | --- | --- |',
    ...indexRows,
    '',
  ];
  if (taxonomy.unassigned.length) {
    index.push(
      '## Unassigned entry points',
      '',
      ...taxonomy.unassigned.map((u) => `- ${u.endpoint_id}: ${u.why}`),
      '',
    );
  }
  writeText(
    join(outDir, 'index.md'),
    index.filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n'),
  );
  written.push('index.md');
  if (exists(paths.changes(snapshot))) {
    const changelog = buildChangelog(paths, snapshot);
    writeText(join(outDir, 'changelog.json'), toJson(changelog));
    writeText(join(outDir, 'changelog.md'), changelogMarkdown(changelog));
    written.push('changelog.json', 'changelog.md');
  }
  return written;
}

function renderedFiles(paths: Paths, snapshot: string): string[] {
  const dir = paths.snapshotDir(snapshot);
  const caps = listFiles(join(dir, 'capabilities')).map(
    (f) => `capabilities/${f}`,
  );
  return [
    ...caps,
    ...['index.md', 'changelog.json', 'changelog.md'].filter((f) =>
      exists(join(dir, f)),
    ),
  ];
}

export const renderCommand: Command = {
  name: 'render',
  summary:
    'Render capabilities/<area>/<capability>.md and index.md from the data',
  usage: '--snapshot <label>',
  options: { snapshot: { type: 'string' } },
  run(ctx) {
    const snapshot = required(ctx, 'snapshot');
    rmSync(ctx.paths.capabilitiesDir(snapshot), {
      recursive: true,
      force: true,
    });
    const written = renderSnapshot(
      ctx.paths,
      snapshot,
      ctx.paths.snapshotDir(snapshot),
    );
    const root = rootChangelog(ctx.paths);
    if (root !== null) {
      writeText(ctx.paths.rootChangelog, root);
      written.push('CHANGELOG.md');
    }
    ctx.out(`render: ${written.length} files`);
    return 0;
  },
};

/** Differences between committed rendered files and a fresh render. */
export function renderDiff(paths: Paths, snapshot: string): string[] {
  const tmp = mkdtempSync(join(tmpdir(), 'kit-render-'));
  try {
    const fresh = renderSnapshot(paths, snapshot, tmp).sort();
    const committed = renderedFiles(paths, snapshot).sort();
    const problems: string[] = [];
    for (const f of fresh) {
      const path = join(paths.snapshotDir(snapshot), f);
      if (!exists(path)) problems.push(`${f}: not rendered yet; run render`);
      else if (
        readFileSync(path, 'utf8') !== readFileSync(join(tmp, f), 'utf8')
      ) {
        problems.push(
          `${f}: differs from a fresh render (edited by hand, or data changed without render)`,
        );
      }
    }
    for (const f of committed)
      if (!fresh.includes(f))
        problems.push(`${f}: no longer produced by render; run render`);
    return problems;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** The root CHANGELOG.md against a fresh render of every snapshot's changelog. */
export function rootChangelogDiff(paths: Paths): string[] {
  const fresh = rootChangelog(paths);
  const path = paths.rootChangelog;
  if (fresh === null)
    return exists(path)
      ? ['CHANGELOG.md: no snapshot has a changelog; run render']
      : [];
  if (!exists(path)) return ['CHANGELOG.md: not rendered yet; run render'];
  return readFileSync(path, 'utf8') === fresh
    ? []
    : [
        'CHANGELOG.md: differs from a fresh render (edited by hand, or data changed without render)',
      ];
}

export const checkRenderCommand: Command = {
  name: 'check-render',
  summary: 'Fail if rendered files differ from a fresh render of the data',
  usage: '--snapshot <label>',
  options: { snapshot: { type: 'string' } },
  run: (ctx) =>
    report(ctx, 'check-render', [
      ...renderDiff(ctx.paths, required(ctx, 'snapshot')),
      ...rootChangelogDiff(ctx.paths),
    ]),
};

/** Deterministic pseudo-random choice from a seed, so a sample can be reproduced. */
export function seededSample<T>(items: T[], count: number, seed: string): T[] {
  const scored = items.map((item, i) => ({
    item,
    score: createHash('sha256').update(`${seed}\n${i}`).digest('hex'),
  }));
  return scored
    .sort((a, b) => a.score.localeCompare(b.score))
    .slice(0, count)
    .map((s) => s.item);
}

export function sampleLines(
  ctx: Ctx,
  snapshot: string,
  ids: string[],
  seed: string,
): string[] {
  const config = loadConfig(ctx.paths);
  const manifest = loadManifest(ctx.paths, snapshot);
  const ledger = loadLedger(ctx.paths, snapshot);
  const scenarioIds = loadScenarioIds(ctx.paths);
  const pool: { line: string }[] = [];
  for (const id of ids) {
    const row = ledger.rows.find((r) => r.endpoint_id === id);
    if (row?.status !== 'verified' || !row.capability) continue;
    const file = loadScenarios(ctx.paths, snapshot, id);
    const items = new Map(
      loadEvidence(ctx.paths, snapshot, id).flatMap((f) =>
        f.evidence.map((e) => [e.ev, e] as const),
      ),
    );
    const [area, cap] = row.capability.split('.');
    for (const s of file?.scenarios ?? []) {
      const links = [...new Set(s.steps.flatMap((st) => st.ev))]
        .filter((ev) => items.has(ev))
        .map((ev) => evidenceLink(config, manifest, items.get(ev)!));
      pool.push({
        line:
          `- [ ] \`${scenarioIdOf(scenarioIds, id, s.title) ?? id}\` ${s.title}: ` +
          `snapshots/${snapshot}/capabilities/${area}/${cap}.md · ${links.join(' · ')}`,
      });
    }
  }
  const count = Math.min(pool.length, Math.max(3, Math.ceil(pool.length / 10)));
  return seededSample(pool, count, seed).map((p) => p.line);
}

export const sampleCommand: Command = {
  name: 'sample',
  summary:
    'Print a reproducible 10% sample (at least 3) of verified scenarios for review',
  usage:
    '--snapshot <label> --ids EP-0001,... --seed <text, e.g. the branch name>',
  options: {
    snapshot: { type: 'string' },
    ids: { type: 'string', multiple: true },
    seed: { type: 'string' },
  },
  run(ctx) {
    const ids = list(ctx, 'ids');
    if (!ids.length) throw new UserError('--ids is required');
    const lines = sampleLines(
      ctx,
      required(ctx, 'snapshot'),
      ids,
      str(ctx, 'seed') ?? 'sample',
    );
    ctx.out(
      lines.length
        ? lines.join('\n')
        : 'No verified scenarios in these endpoints.',
    );
    return 0;
  },
};

// ---------------------------------------------------------------------------
// batch-report
// ---------------------------------------------------------------------------

export function batchReport(
  ctx: Ctx,
  snapshot: string,
  ids: string[],
  seed: string,
): string {
  const ledger = loadLedger(ctx.paths, snapshot);
  const rows = ids.map((id) => ledger.rows.find((r) => r.endpoint_id === id));
  const models = new Map<string, Set<string>>();
  const note = (role: string, model: string | undefined) => {
    if (!model) return;
    if (!models.has(role)) models.set(role, new Set());
    models.get(role)!.add(model);
  };
  let scenarios = 0;
  let unresolved = 0;
  let unknowns = 0;
  for (const id of ids) {
    for (const ev of loadEvidence(ctx.paths, snapshot, id)) {
      unresolved += ev.unresolved.length;
      note(`${ev.side} explorer`, ev.model);
    }
    const sc = loadScenarios(ctx.paths, snapshot, id);
    if (sc) {
      scenarios += sc.scenarios.length;
      unknowns += sc.unknowns.length;
      note('decipher', sc.model);
    }
    note(
      'verifier',
      loadOptional<VerifyFile>(ctx.paths.verify(snapshot, id), 'verify')?.model,
    );
  }
  const count = (s: string) => rows.filter((r) => r?.status === s).length;
  const lines = [
    `| Endpoints | Verified | Need a person | Still queued | Scenarios | Unresolved calls | Unknowns |`,
    `| --- | --- | --- | --- | --- | --- | --- |`,
    `| ${ids.length} | ${count('verified')} | ${count('needs_human')} | ${count('queued')} | ${scenarios} | ${unresolved} | ${unknowns} |`,
    '',
  ];
  if (ledger.from) {
    const tally = {
      unchanged: 0,
      changed: 0,
      added: 0,
      removed: 0,
      mismatches: 0,
    };
    for (const id of ids) {
      const delta = loadDelta(ctx.paths, snapshot, id);
      if (!delta) continue;
      note('delta writer', delta.model);
      note(
        'delta verifier',
        loadOptional<{ model: string }>(
          ctx.paths.deltaVerify(snapshot, id),
          'delta-verify',
        )?.model,
      );
      for (const s of delta.scenarios) tally[s.relation]++;
      tally.removed += delta.removed.length;
      tally.mismatches += delta.mismatches.length;
    }
    lines.push(
      `Walk from ${ledger.from}: scenarios ${tally.unchanged} unchanged, ${tally.changed} changed, ${tally.added} added, ` +
        `${tally.removed} removed; ${tally.mismatches} ticket and code mismatches. The changelog is \`snapshots/${snapshot}/changelog.md\`.`,
      '',
    );
  }
  const human = rows.filter((r) => r?.status === 'needs_human');
  if (human.length) {
    lines.push(
      '**Need a person**',
      '',
      ...human.map((r) => `- ${r!.endpoint_id}: ${r!.last_error}`),
      '',
    );
  }
  lines.push(
    '**Review sample** (read each against the code through its links)',
    '',
  );
  const sample = sampleLines(ctx, snapshot, ids, seed);
  lines.push(
    ...(sample.length ? sample : ['No verified scenarios in this batch.']),
    '',
  );
  lines.push('**Models reported**', '');
  lines.push(
    ...(models.size
      ? [...models].map(([role, m]) => `- ${role}: ${[...m].sort().join(', ')}`)
      : ['- none recorded']),
  );
  const runConfig = loadOptional<{ paused: boolean }>(
    ctx.paths.runConfig(snapshot),
    'run-config',
  );
  if (runConfig?.paused)
    lines.push(
      '',
      'The snapshot is now **paused** for review (pilot finished or paused by a person).',
    );
  return lines.join('\n');
}

export const batchReportCommand: Command = {
  name: 'batch-report',
  summary:
    'Write the pull request description for a batch: counts, open items, sample, models',
  usage: '--snapshot <label> --ids EP-0001,... --seed <branch name>',
  options: {
    snapshot: { type: 'string' },
    ids: { type: 'string', multiple: true },
    seed: { type: 'string' },
  },
  run(ctx) {
    const ids = list(ctx, 'ids');
    if (!ids.length) throw new UserError('--ids is required');
    ctx.out(
      batchReport(
        ctx,
        required(ctx, 'snapshot'),
        ids,
        str(ctx, 'seed') ?? 'batch',
      ),
    );
    return 0;
  },
};
