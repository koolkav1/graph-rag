// status: where the pipeline is and which prompt runs next.
// ci: every gate a pull request must pass, in one command.

import { checkoutPath, loadConfig, repoById } from '../lib/config.js';
import { type Command, type Ctx, flag, report } from '../lib/command.js';
import { git } from '../lib/git.js';
import { exists } from '../lib/io.js';
import {
  dataIds,
  loadEvidence,
  loadOptional,
  loadScenarios,
  loadVerify,
} from '../lib/snapshot.js';
import type { Config, Ledger, Manifest, RunConfig } from '../lib/types.js';
import {
  checkEvidenceFiles,
  checkLedger,
  checkPr,
  checkVerdicts,
  gitReader,
  validateRepo,
} from './checks.js';
import { checkSkills } from './preflight.js';
import { renderDiff } from './render.js';

export interface Status {
  stage: string;
  next: string;
  who: 'agent' | 'person';
  pending: string[];
}

export function status(ctx: Ctx): Status {
  if (!exists(ctx.paths.config)) {
    return {
      stage: 'not set up',
      next: 'Follow prompts/0.1-bootstrap.md',
      who: 'agent',
      pending: [],
    };
  }
  const config = loadConfig(ctx.paths);
  const pending: string[] = [];
  const historyDone =
    config.repos.every((r) => exists(ctx.paths.commits(r.id))) &&
    exists(ctx.paths.ticketLinks);
  if (!historyDone)
    pending.push(
      'Follow prompts/phase0-history.md (git and Jira history; needed before Phase 2)',
    );

  const noExtractor = config.repos.find((r) => !r.extractor);
  if (noExtractor) {
    return {
      stage: 'Phase 0: extractors',
      next: `Follow prompts/0.2-build-extractor.md for repo ${noExtractor.id}`,
      who: 'agent',
      pending,
    };
  }
  const base = config.baseline;
  if (!exists(ctx.paths.ledger(base))) {
    return {
      stage: 'Phase 0: inventory',
      next: `Follow prompts/phase0-extract.md for snapshot ${base}`,
      who: 'agent',
      pending,
    };
  }
  if (!exists(ctx.paths.taxonomy(base))) {
    return {
      stage: 'Phase 1: taxonomy',
      next: `Follow prompts/phase1-taxonomy.md for snapshot ${base}`,
      who: 'agent',
      pending,
    };
  }
  const ledger = loadOptional<Ledger>(ctx.paths.ledger(base), 'ledger')!;
  if (ledger.rows.some((r) => r.status === 'queued' && !r.capability)) {
    return {
      stage: 'Phase 1: taxonomy',
      next: `Run: node tools/kit/kit-tools.mjs apply-taxonomy --snapshot ${base}, then open a pull request`,
      who: 'agent',
      pending,
    };
  }
  const queued = ledger.rows.filter((r) => r.status === 'queued').length;
  if (queued) {
    const runConfig = loadOptional<RunConfig>(
      ctx.paths.runConfig(base),
      'run-config',
    )!;
    const started = ledger.rows.some((r) => r.status === 'verified');
    if (runConfig.paused) {
      return {
        stage: `Phase 1: ${queued} endpoints queued, paused`,
        next: started
          ? `Review the pilot pull requests, fix prompts if the samples showed problems, then set "paused": false in snapshots/${base}/run-config.json`
          : `Choose a pilot capability from snapshots/${base}/capabilities.yaml, set "pilot_capability" to "<area>.<capability>" and "paused": false in snapshots/${base}/run-config.json, and merge that change`,
        who: 'person',
        pending,
      };
    }
    return {
      stage: `Phase 1: ${queued} endpoints queued`,
      next: 'Follow prompts/phase1-batch.md',
      who: 'agent',
      pending,
    };
  }
  return {
    stage: `Phase 1 complete for ${base}`,
    next: `Run: node tools/kit/kit-tools.mjs check-coverage --snapshot ${base}. Phase 2 prompts arrive in a later kit release`,
    who: 'agent',
    pending,
  };
}

export const statusCommand: Command = {
  name: 'status',
  summary: 'Say where the pipeline is and which prompt to follow next',
  usage: '[--json]',
  options: { json: { type: 'boolean' } },
  run(ctx) {
    const s = status(ctx);
    if (flag(ctx, 'json')) ctx.out(JSON.stringify(s, null, 2));
    else {
      ctx.out(`stage: ${s.stage}`);
      ctx.out(`next (${s.who}): ${s.next}`);
      for (const p of s.pending) ctx.out(`also pending: ${p}`);
    }
    return 0;
  },
};

// ---------------------------------------------------------------------------
// ci
// ---------------------------------------------------------------------------

/** Clone URL with a token for GitHub HTTPS remotes; other remotes are used as configured. */
function authenticatedUrl(url: string, token: string | undefined): string {
  if (!token) return url;
  const m = url.match(/^https:\/\/github\.com\/(.+?)(\.git)?$/);
  return m ? `https://x-access-token:${token}@github.com/${m[1]}.git` : url;
}

/** Make sure every repo of a manifest is cloned and has its pinned commit. */
export function ensureSources(ctx: Ctx, config: Config, manifest: Manifest) {
  const token = ctx.env.APP_REPOS_TOKEN || ctx.env.GITHUB_TOKEN;
  for (const [id, pinned] of Object.entries(manifest.repos)) {
    const dir = checkoutPath(ctx.paths, repoById(config, id));
    if (!exists(dir)) {
      ctx.out(`cloning ${id}`);
      git(ctx.paths.root, [
        'clone',
        '--quiet',
        '--filter=blob:none',
        '--no-checkout',
        authenticatedUrl(pinned.url, token),
        dir,
      ]);
    }
    try {
      git(dir, ['cat-file', '-e', `${pinned.commit}^{commit}`]);
    } catch {
      git(dir, ['fetch', '--quiet', 'origin', pinned.commit]);
    }
  }
}

export const cloneSourcesCommand: Command = {
  name: 'clone-sources',
  summary:
    'Clone every source repo that is not cloned yet, beside the capabilities repo',
  usage: '   env: APP_REPOS_TOKEN for private GitHub repos',
  run(ctx) {
    const config = loadConfig(ctx.paths);
    const token = ctx.env.APP_REPOS_TOKEN || ctx.env.GITHUB_TOKEN;
    for (const repo of config.repos) {
      const dir = checkoutPath(ctx.paths, repo);
      if (exists(dir)) {
        ctx.out(`${repo.id}: already at ${dir}`);
        continue;
      }
      git(ctx.paths.root, [
        'clone',
        '--quiet',
        authenticatedUrl(repo.url, token),
        dir,
      ]);
      ctx.out(`${repo.id}: cloned to ${dir}`);
    }
    return 0;
  },
};

function touchedSnapshots(
  ctx: Ctx,
  base: string | undefined,
  config: Config,
): string[] {
  const all = config.snapshots
    .map((s) => s.label)
    .filter((l) => exists(ctx.paths.manifest(l)));
  if (!base) return all;
  const changed = git(ctx.paths.root, [
    'diff',
    '--name-only',
    `${base}...HEAD`,
  ]).split('\n');
  if (
    changed.some(
      (f) =>
        f.startsWith('ids/') ||
        f === 'capabilities.config.yaml' ||
        f.startsWith('tools/'),
    )
  )
    return all;
  return all.filter((l) =>
    changed.some((f) => f.startsWith(`snapshots/${l}/`)),
  );
}

export const ciCommand: Command = {
  name: 'ci',
  summary:
    'Run every pull request gate; clones source repos at manifest commits when needed',
  usage:
    '[--base <ref>]   env: APP_REPOS_TOKEN (read access to the source repos)',
  options: { base: { type: 'string' } },
  run(ctx) {
    const base = typeof ctx.opts.base === 'string' ? ctx.opts.base : undefined;
    const problems: string[] = [];
    const step = (name: string, found: string[]) => {
      ctx.out(`${found.length ? 'FAIL' : 'ok  '}  ${name}`);
      problems.push(...found.map((p) => `${name}: ${p}`));
    };
    step('validate', validateRepo(ctx.paths.root));
    if (exists(`${ctx.paths.root}/skills-lock.json`))
      step('check-skills', checkSkills(ctx.paths.root));
    if (base) step('check-pr', checkPr(ctx.paths.root, base));
    if (!exists(ctx.paths.config)) return report(ctx, 'ci', problems);

    const config = loadConfig(ctx.paths);
    for (const label of touchedSnapshots(ctx, base, config)) {
      const manifest = loadOptional<Manifest>(
        ctx.paths.manifest(label),
        'manifest',
      )!;
      const evidenceIds = dataIds(ctx.paths, label, 'evidence');
      if (evidenceIds.length) {
        ensureSources(ctx, config, manifest);
        const files = evidenceIds.flatMap((id) =>
          loadEvidence(ctx.paths, label, id),
        );
        step(
          `check-evidence ${label}`,
          checkEvidenceFiles(files, manifest, gitReader(ctx)),
        );
      }
      const verdicts: string[] = [];
      for (const id of dataIds(ctx.paths, label, 'verify')) {
        const s = loadScenarios(ctx.paths, label, id);
        const v = loadVerify(ctx.paths, label, id);
        if (s && v)
          verdicts.push(
            ...checkVerdicts(s, v, loadEvidence(ctx.paths, label, id)),
          );
        else verdicts.push(`${id}: verify file without a scenario file`);
      }
      step(`check-verdicts ${label}`, verdicts);
      if (exists(ctx.paths.ledger(label)))
        step(`check-ledger ${label}`, checkLedger(ctx, label));
      if (exists(ctx.paths.taxonomy(label)) && exists(ctx.paths.ledger(label)))
        step(`check-render ${label}`, renderDiff(ctx.paths, label));
    }
    return report(ctx, 'ci', problems, 'all gates passed');
  },
};
