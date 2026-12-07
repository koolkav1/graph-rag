// status: where the pipeline is and which prompt runs next.
// ci: every gate a pull request must pass, in one command.

import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { API_DIR, apiClientDrift, apiModel } from '../lib/api-client.js';
import { chatPreviewDrift } from '../lib/chat-preview.js';
import { conversionProblems, conversionState } from '../lib/conversion.js';
import { checkoutPath, loadConfig, repoById } from '../lib/config.js';
import { type Command, type Ctx, flag, report } from '../lib/command.js';
import { git, showFile } from '../lib/git.js';
import type { Paths } from '../lib/paths.js';
import { graphState } from '../lib/graph-inputs.js';
import { exists, listFiles, UserError } from '../lib/io.js';
import {
  redesignWebDrift,
  redesignWebInstalled,
  redesignWebRecord,
} from '../lib/redesign-web.js';
import { screenShapeGaps, typeSourceProblems } from '../lib/shapes.js';
import { KIT_INSTALL, kitFileDrift, kitVersion } from '../lib/kit.js';
import {
  checkProposals,
  loadSignals,
  roadmapDrift,
  roadmapState,
  signalsBehind,
} from '../lib/roadmap.js';
import {
  dataIds,
  loadEvidence,
  loadInventories,
  loadOptional,
  loadScenarios,
  loadVerify,
} from '../lib/snapshot.js';
import { historyGaps, loadMatches } from '../lib/phase2.js';
import type {
  ChatPullRequest,
  Config,
  Ledger,
  Manifest,
  RunConfig,
  ScreenInputs,
  ScreenRanking,
} from '../lib/types.js';
import {
  briefKeys,
  checkBrief,
  companyTokensPath,
  latestSnapshot,
  loadBrief,
  normalizeDrift,
  normalizedScreens,
  themeDrift,
} from '../lib/design.js';
import { checkJobs } from '../lib/jobs.js';
import {
  checkScreens,
  checkScreensBrief,
  rankingProblems,
  screensState,
} from '../lib/screens.js';
import { conventionsDrift } from './redesign.js';
import { checkMatchesStep, checkDeltasStep } from './delta-checks.js';
import {
  checkEvidenceFiles,
  checkLedger,
  checkPr,
  deciderRules,
  checkVerdicts,
  gitReader,
  validateRepo,
} from './checks.js';
import { checkSkills } from './preflight.js';
import { checkContracts, gitSources } from './contracts.js';
import {
  contractEvidenceProblems,
  contractShapeGaps,
  contractSnapshots,
} from '../lib/contracts.js';
import { contractBase, toolProblem } from '../lib/contract-changes.js';
import { dataFactSourceProblems } from '../lib/data-contract.js';
import { renderDiff, rootChangelogDiff } from './render.js';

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
      next: `Run: npx --no kit-tools apply-taxonomy --snapshot ${base}, then open a pull request`,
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
  return walkStatus(ctx, config, base, historyDone, pending);
}

/** Phase 2: the first snapshot after the baseline that is not walked to yet, and its next step. */
function walkStatus(
  ctx: Ctx,
  config: Config,
  base: string,
  historyDone: boolean,
  pending: string[],
): Status {
  const labels = config.snapshots.map((s) => s.label);
  const later = labels.slice(labels.indexOf(base) + 1);
  for (const to of later) {
    const stage = (what: string) =>
      `Phase 2 ${labels[labels.indexOf(to) - 1]} to ${to}: ${what}`;
    if (!exists(ctx.paths.manifest(to)) || !exists(ctx.paths.join(to)))
      return {
        stage: stage('inventory'),
        next: `Follow prompts/phase0-extract.md for snapshot ${to}`,
        who: 'agent',
        pending,
      };
    if (!historyDone || historyGaps(ctx.paths, config, to).length)
      return {
        stage: stage('history'),
        next: 'Follow prompts/phase0-history.md',
        who: 'agent',
        pending: pending.filter((p) => !p.includes('phase0-history')),
      };
    const matches = exists(ctx.paths.changes(to))
      ? loadMatches(ctx.paths, to)
      : null;
    const waiting =
      matches?.matches.filter((m) => m.decision === 'pending').length ?? 0;
    if (!exists(ctx.paths.ledger(to))) {
      if (waiting)
        return {
          stage: stage(`${waiting} ticket matches wait for a person`),
          next: `For each match with "decision": "pending" in snapshots/${to}/diff/matches.json, check its quotes and set "accepted" or "rejected", then merge that change`,
          who: 'person',
          pending,
        };
      return {
        stage: stage('changes'),
        next: `Follow prompts/phase2-changes.md for snapshot ${to}`,
        who: 'agent',
        pending,
      };
    }
    const ledger = loadOptional<Ledger>(ctx.paths.ledger(to), 'ledger')!;
    const queued = ledger.rows.filter((r) => r.status === 'queued').length;
    if (!queued) continue;
    const runConfig = loadOptional<RunConfig>(
      ctx.paths.runConfig(to),
      'run-config',
    );
    if (runConfig?.paused)
      return {
        stage: stage(`${queued} endpoints queued, paused`),
        next: `Set "paused": false in snapshots/${to}/run-config.json and merge that change`,
        who: 'person',
        pending,
      };
    return {
      stage: stage(`${queued} endpoints queued`),
      next: 'Follow prompts/phase2-batch.md',
      who: 'agent',
      pending,
    };
  }
  const last = later.at(-1) ?? base;
  if (!later.length)
    pending.push(
      'Add later snapshots to SNAPSHOTS to walk forward (Phase 2); the graph then grows with them',
    );
  return graphStatus(
    ctx,
    config,
    later.length
      ? `Phase 2 complete: walked from ${base} to ${last}`
      : `Phase 1 complete for ${base}`,
    pending,
  );
}

/** Phases 3 and 4: the graph is loaded and current, then triage is evaluated. */
function graphStatus(
  ctx: Ctx,
  config: Config,
  done: string,
  pending: string[],
): Status {
  const { loaded, missing, stale } = graphState(ctx.paths, config);
  if (!loaded || missing.length || stale.length)
    return {
      stage: !loaded
        ? `${done}; Phase 3: knowledge graph`
        : `Phase 3: the graph is behind the files (${[...missing, ...stale].join(', ')})`,
      next: 'Follow prompts/phase3-graph.md',
      who: 'agent',
      pending,
    };
  const ev = join(ctx.paths.root, 'triage', 'eval');
  if (!exists(join(ctx.paths.root, 'triage', 'labels.json')))
    pending.push(
      'Hand-label tickets in triage/labels.json: regression and unclear have no Jira equivalent (about a hundred, per the plan)',
    );
  if (!exists(join(ev, 'report.json')))
    return {
      stage: 'Phase 4: triage evaluation',
      next: 'Follow prompts/phase4-triage-eval.md',
      who: 'agent',
      pending,
    };
  if (
    ctx.env.CHAT_AUDIENCE === 'client' &&
    !exists(join(ctx.paths.root, 'client-projection.yaml'))
  )
    return {
      stage: 'Phase 4: client projection',
      next: 'Follow prompts/phase4-serve.md (client mode needs client-projection.yaml, decided by a person)',
      who: 'agent',
      pending,
    };
  return roadmapStatus(
    ctx,
    'Phase 4 complete: graph loaded, triage evaluated',
    pending,
  );
}

/** Phase 5: gap signals, roadmap proposals, then a person decides every retire and merge item. */
function roadmapStatus(ctx: Ctx, done: string, pending: string[]): Status {
  const { signals, roadmap, gated, open } = roadmapState(ctx.paths);
  if (!signals || !roadmap) {
    // Until Phase 5 starts, the Phase 4 review is the person's next job too.
    pending.push(
      'Read every disagreement in triage/eval/report.md and set the accuracy target; to use the graph, follow prompts/phase4-serve.md',
    );
    return {
      stage: `${done}; Phase 5: gap analysis`,
      next: 'Follow prompts/phase5-roadmap.md',
      who: 'agent',
      pending,
    };
  }
  const behind = signalsBehind(ctx.paths, signals);
  if (behind.length)
    return {
      stage: `Phase 5: the gap analysis is behind its inputs (${behind.map((b) => b.split(' ')[0]).join(', ')})`,
      next: 'Follow prompts/phase5-roadmap.md',
      who: 'agent',
      pending,
    };
  if (open.length)
    pending.push(
      `Decide the build and generalise items ${open.map((i) => i.id).join(', ')} in roadmap/roadmap.json`,
    );
  if (gated.length)
    return {
      stage: `Phase 5: ${gated.length} retire or merge items wait for a person`,
      next: `Decide ${gated.map((i) => i.id).join(', ')} in roadmap/roadmap.json: set decision.verdict to accept, reject or defer, with by and date, in a pull request that changes nothing else under roadmap/. Nothing downstream retires or merges anything until then`,
      who: 'person',
      pending,
    };
  return redesignStatus(
    ctx,
    'Phase 5 complete: roadmap proposed, every retire and merge item decided',
    pending,
  );
}

/** Phases 5.5 and 6: the chat designs, then the chat panel's draft pull request and the user jobs. */
function redesignStatus(ctx: Ctx, done: string, pending: string[]): Status {
  const p = ctx.paths;
  if (!exists(p.brief('chat')))
    return {
      stage: `${done}; Phase 5.5: chat design`,
      next: 'Follow prompts/phase55-design.md',
      who: 'agent',
      pending,
    };
  const screens = loadBrief(p).screens.map((s) => s.key);
  const ready = normalizedScreens(p, 'chat');
  if (ready.length < screens.length)
    return {
      stage: `Phase 5.5: ${screens.length - ready.length} of ${screens.length} chat designs not normalized yet`,
      next: 'Follow prompts/phase55-design.md',
      who: 'agent',
      pending,
    };
  if (!exists(companyTokensPath(p, ctx.env)) && exists(p.provisionalTokens))
    pending.push(
      'The design theme is PROVISIONAL (taken from the design tool): add the company theme as inputs/design/tokens.json and follow prompts/phase55-design.md again',
    );
  let jobsBehind = false;
  if (exists(p.jobs))
    try {
      jobsBehind = checkJobs(p).some((x) =>
        x.includes('differs from what job-inputs gives'),
      );
    } catch {
      jobsBehind = true;
    }
  const jobsNext = !exists(p.jobs) || jobsBehind;
  if (!exists(p.chatPullRequest)) {
    if (jobsNext)
      pending.push(
        'prompts/phase6-jobs.md (use cases and user jobs) can run alongside the chat panel',
      );
    return {
      stage: 'Phase 5.5 complete: chat designs normalized; Phase 6: chat panel',
      next: 'Follow prompts/phase6-chat.md',
      who: 'agent',
      pending,
    };
  }
  if (jobsNext)
    return {
      stage: jobsBehind
        ? 'Phase 6: the user jobs are behind the roadmap or the signals'
        : 'Phase 6: use cases and user jobs',
      next: 'Follow prompts/phase6-jobs.md',
      who: 'agent',
      pending,
    };
  const pr = loadOptional<ChatPullRequest>(
    p.chatPullRequest,
    'chat-pull-request',
  )!;
  pending.push(
    `Review the chat panel draft pull request${pr.url ? ` ${pr.url}` : ` (branch ${pr.branch})`} in ${pr.repo} and merge it when it is right`,
  );
  return screensStatus(ctx, pending);
}

/**
 * The approved screens have a brief that passes its checks, and every one of
 * them a normalized design. False when anything cannot be read.
 */
function screensDesigned(p: Ctx['paths']): boolean {
  try {
    const approved = screensState(p).approved;
    if (!approved || checkScreensBrief(p).length) return false;
    const ready = new Set(normalizedScreens(p, 'screens'));
    return approved.every((k) => ready.has(k));
  } catch {
    return false;
  }
}

/** Phase 7: rank the jobs, a person approves the screens, then the screens are designed. */
function screensStatus(ctx: Ctx, pending: string[]): Status {
  const p = ctx.paths;
  const done =
    'Phase 6 complete: chat panel draft pull request opened, use cases and user jobs proposed';
  const state = screensState(p);
  if (!state.inputs && exists(p.screenInputs))
    // The jobs themselves fail their checks, so nothing can be ranked.
    return {
      stage: 'Phase 6: the user jobs fail check-jobs',
      next: 'Follow prompts/phase6-jobs.md',
      who: 'agent',
      pending,
    };
  // A ranking that cannot be read counts as no ranking; ci reports why.
  let committed: ScreenInputs | null = null;
  let ranked = false;
  try {
    committed = loadOptional<ScreenInputs>(p.screenInputs, 'screen-inputs');
    const ranking = loadOptional<ScreenRanking>(
      p.screenRanking,
      'screen-ranking',
    );
    ranked =
      !!committed &&
      !!ranking &&
      committed.evidence_hash === state.inputs?.evidence_hash &&
      !rankingProblems(committed, ranking).length;
  } catch {
    ranked = false;
  }
  if (!ranked || !committed)
    return {
      stage: committed
        ? 'Phase 7: the screen ranking is behind the user jobs, or fails check-screens'
        : `${done}; Phase 7: rank the user jobs and propose the first screens`,
      next: 'Follow prompts/phase7-screens.md',
      who: 'agent',
      pending: [
        ...pending,
        'Check redesign/jobs/jobs.json with two or three users or support staff before approving the screens',
      ],
    };
  if (!state.approved)
    return {
      stage: `Phase 7: the first ${committed.count} screens wait for a person (${state.why})`,
      next: `Read the ranking (npx --no kit-tools screens-report), then approve the proposed screens or swap other jobs in: in a pull request of your own that changes only redesign/screens/decision.json, list ${committed.count} job keys in navigation order, sign with your login and date, and copy evidence_hash ${committed.evidence_hash}. Nothing is designed until then. Once per repository: set the repository variable SCREEN_DECIDERS (or ROADMAP_DECIDERS) to the logins who approve, and add redesign/screens/decision.json to CODEOWNERS with code-owner review required`,
      who: 'person',
      pending,
    };
  const approved = state.approved;
  const designed = screensDesigned(p);
  if (!designed)
    return {
      stage: exists(p.brief('screens'))
        ? `Phase 7: the screens brief or designs do not match the approved screens (${approved.join(', ')}) yet`
        : `Phase 7: screens approved (${approved.join(', ')}); designs`,
      next: 'Follow prompts/phase7-design.md',
      who: 'agent',
      pending,
    };
  return appStatus(ctx, approved, pending);
}

/**
 * Phase 7, the sample app: a person installs apps/redesign-web (agents never
 * run generators), then the screens' endpoints need their request and
 * response shapes for the mock API (D36).
 */
function appStatus(ctx: Ctx, approved: string[], pending: string[]): Status {
  const p = ctx.paths;
  const designed = `Phase 7: the ${approved.length} approved screens are designed and normalized`;
  if (!redesignWebInstalled(p.root))
    return {
      stage: designed,
      next: 'A person installs the sample app, once the screen designs are merged: set REDESIGN_FRAMEWORK in .env (angular, react, next or vue; REDESIGN_STATE overrides the state management), run npx nx g @graph-rag-kit/nx:redesign-web, check it with npx nx run-many -t build lint test -p redesign-web and npx nx run redesign-web-e2e:e2e, and commit it in a pull request of its own. Agents never run generators',
      who: 'person',
      pending: [
        ...pending,
        'Review the screen designs in their pull request (the screenshots, against the jobs) and merge it when it is right',
      ],
    };
  let shapes: ReturnType<typeof screenShapeGaps> = null;
  try {
    shapes = screenShapeGaps(p);
  } catch {
    shapes = null; // the brief or an inventory cannot be read; ci reports it
  }
  const record = redesignWebRecord(p.root);
  const app = `apps/redesign-web (${record?.framework ?? 'framework not recorded'})`;
  const gaps = shapes?.gaps ?? [];
  const missing = gaps.filter((g) => g.extractor && g.repo !== '?');
  const unresolved = [
    ...gaps
      .filter((g) => g.repo === '?')
      .map(
        (g) =>
          `${g.endpoint}: the screens brief names it, but the inventory of ${shapes!.snapshot} does not have it; follow prompts/phase7-design.md to fix the brief`,
      ),
    ...gaps
      .filter((g) => !g.extractor)
      .map(
        (g) =>
          `${g.endpoint} (${g.repo}): ${g.reason}; the mock API cannot serve it until the extractor resolves it`,
      ),
  ];
  if (missing.length)
    return {
      stage: `Phase 7: ${app} is installed; the screens' endpoints lack request and response shapes (${[...new Set(missing.map((g) => `${g.endpoint}: ${g.reason}`))].join('; ')})`,
      next: 'Follow prompts/phase7-types.md',
      who: 'agent',
      pending: [...pending, ...unresolved],
    };
  const shaped = `Phase 7: ${app} is installed and the screens' endpoints have their shapes`;
  if (!record)
    return {
      stage: shaped,
      next: `A person runs npx nx g @graph-rag-kit/nx:redesign-web: kit-install.json does not record the app's framework, which the API client is written for`,
      who: 'person',
      pending: [...pending, ...unresolved],
    };
  // D36: the API client is generated from those shapes, and must be what
  // api-client writes now. When it cannot be written, say why rather than
  // ask for a run that fails.
  let model: ReturnType<typeof apiModel>;
  try {
    model = apiModel(p);
  } catch (err) {
    if (!(err instanceof UserError)) throw err;
    return {
      stage: `${shaped}; the API client cannot be written: ${err.message}`,
      next: 'A person decides how to make the endpoints servable: the extractor resolves their shapes (prompts/phase7-types.md), or the brief names other endpoints (prompts/phase7-design.md)',
      who: 'person',
      pending: [...pending, ...unresolved],
    };
  }
  for (const g of model.skipped)
    if (g.repo !== '?' && !gaps.some((x) => x.endpoint === g.endpoint))
      unresolved.push(
        `${g.endpoint} (${g.repo}): ${g.reason}; the API client leaves it out`,
      );
  const client = existsSync(join(p.root, API_DIR))
    ? apiClientState(p)
    : 'missing';
  if (client !== 'current')
    return {
      stage:
        client === 'missing'
          ? `${shaped}; the API client is not generated yet`
          : `${shaped}; the API client, or a file api-client writes for the acceptance tests, is not what api-client writes now`,
      next: `Run npx --no kit-tools api-client, check the app with npx nx run-many -t lint test build -p redesign-web, and commit everything it wrote (${API_DIR}/, apps/redesign-web-e2e/src/support/mock-api.ts${record.framework === 'next' ? ', apps/redesign-web/src/app/mock-api/' : ''}) in a pull request titled "Phase 7: API client"`,
      who: 'agent',
      pending: [...pending, ...unresolved],
    };
  // The chat designs preview never holds Phase 7 up (D36): when it is behind
  // the normalized chat designs, it is a pending item.
  let preview: string[];
  try {
    preview = chatPreviewDrift(p, ctx.env);
  } catch (err) {
    preview = [(err as Error).message];
  }
  if (preview.length)
    unresolved.push(
      `The chat designs preview (/preview/chat, D36): ${preview[0]}${preview.length > 1 ? ` (and ${preview.length - 1} more: npx --no kit-tools check-chat-preview lists them)` : ''}`,
    );
  // One screen per pull request, in the brief's order (D36).
  const conversion = conversionState(p);
  const left = (conversion?.screens ?? []).filter(
    (s) => !conversion!.converted.includes(s.key),
  );
  const generated = `${shaped}, and the API client is generated`;
  // A screen merged earlier that no longer passes (the jobs or scenarios
  // changed, or the kit's checks did) comes before the next one.
  let broken: string[] = [];
  try {
    broken = conversion?.converted.length
      ? conversionProblems(p, record.framework)
      : [];
  } catch (err) {
    broken = [(err as Error).message];
  }
  if (broken.length) {
    const key =
      conversion?.converted.find((k) =>
        broken.some((b) => b.startsWith(`${k}:`)),
      ) ?? null;
    return {
      stage: `${generated}; a converted screen does not pass check-conversion (${broken[0]})`,
      next: key
        ? `Follow prompts/phase7-convert.md for the screen ${key}, to fix it: npx --no kit-tools check-conversion lists what fails`
        : 'Fix what npx --no kit-tools check-conversion lists',
      who: 'agent',
      pending: [...pending, ...unresolved],
    };
  }
  if (left.length)
    return {
      stage: `${generated}; ${conversion!.converted.length} of ${conversion!.screens.length} screens are converted`,
      next: `Follow prompts/phase7-convert.md for the screen ${left[0]!.key} (${left[0]!.title})`,
      who: 'agent',
      pending: [...pending, ...unresolved],
    };
  // Phase 8 always follows Phase 7 (D40).
  return contractsStatus(
    ctx,
    'Phase 7 complete: every approved screen is converted',
    [
      ...pending,
      ...unresolved,
      'Review the screens in the app, and the chat designs at /preview/chat in a build with REDESIGN_PREVIEW_CHAT=true',
    ],
  );
}

/**
 * Phase 8 (D40 to D43): the contracts of every snapshot from the baseline
 * on, in config order, written and passing check-contracts. All snapshots
 * go in one pull request, so the graph reloads once after it.
 */
export function contractsStatus(
  ctx: Ctx,
  done: string,
  pending: string[],
): Status {
  const p = ctx.paths;
  const config = loadConfig(p);
  const next = 'Follow prompts/phase8-contracts.md';
  const labels = contractSnapshots(p, config);
  // What the checks need is set up first: it is not the contract's fault.
  const missingTools = labels.some((l) => contractBase(config, l))
    ? (['oasdiff', 'buf'] as const)
        .map((t) => toolProblem(t, ctx.env))
        .filter((x): x is string => !!x)
    : [];
  if (missingTools.length)
    return {
      stage: `${done}; Phase 8 needs the pinned contract tools`,
      next: `A person installs them where agents run: ${missingTools.join('; ')}`,
      who: 'person',
      pending,
    };
  const unclones = config.repos.filter((r) => !exists(checkoutPath(p, r)));
  if (unclones.length)
    return {
      stage: `${done}; Phase 8 reads the sources, which are not cloned (${unclones.map((r) => r.id).join(', ')})`,
      next: 'Run npx --no kit-tools clone-sources, then npx --no kit-tools status',
      who: 'agent',
      pending,
    };
  for (const label of labels) {
    let gaps: ReturnType<typeof contractShapeGaps>;
    try {
      gaps = contractShapeGaps(p, label);
    } catch (err) {
      gaps = [
        { repo: '?', reason: (err as Error).message, command: 'extract-types' },
      ];
    }
    if (gaps.length)
      return {
        stage: `${done}; Phase 8: the inventories of ${label} lack what the contracts need (${gaps.map((g) => `${g.repo}: ${g.reason}`).join('; ')})`,
        next,
        who: 'agent',
        pending,
      };
    if (!exists(p.openapi(label)))
      return {
        stage: `${done}; Phase 8: the contracts of ${label} are not written yet`,
        next,
        who: 'agent',
        pending,
      };
    let problems: string[];
    try {
      problems = checkContracts(p, label, gitSources(p), ctx.env);
    } catch (err) {
      problems = [(err as Error).message];
    }
    if (problems.length)
      return {
        stage: `${done}; Phase 8: the contracts of ${label} do not pass check-contracts (${problems[0]})`,
        next: `${next}, to write the contracts again from ${label} on`,
        who: 'agent',
        pending,
      };
  }
  return {
    stage: 'Phase 8 complete: the contracts of every snapshot are written',
    next: 'Nothing more for now: the contracts are in snapshots/<label>/contracts/, and the contract changes in CHANGELOG.md',
    who: 'person',
    pending,
  };
}

/** Whether the API client is what api-client writes now. */
function apiClientState(p: Paths): 'current' | 'stale' {
  try {
    return apiClientDrift(p).length ? 'stale' : 'current';
  } catch {
    return 'stale';
  }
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
  // --no-renames: a file renamed out of a snapshot still touches it.
  const changed = git(ctx.paths.root, [
    'diff',
    '--name-only',
    '--no-renames',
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
    '[--base <ref>] [--author <login>]   env: APP_REPOS_TOKEN (read access to the source repos), ROADMAP_DECIDERS, SCREEN_DECIDERS',
  options: { base: { type: 'string' }, author: { type: 'string' } },
  async run(ctx) {
    const base = typeof ctx.opts.base === 'string' ? ctx.opts.base : undefined;
    const problems: string[] = [];
    const step = (name: string, found: string[] | (() => string[])) => {
      // A gate that cannot read its inputs fails; it never stops the others.
      let list: string[];
      try {
        list = typeof found === 'function' ? found() : found;
      } catch (err) {
        if (!(err instanceof UserError)) throw err;
        list = [(err as Error).message];
      }
      ctx.out(`${list.length ? 'FAIL' : 'ok  '}  ${name}`);
      problems.push(...list.map((p) => `${name}: ${p}`));
    };
    step('validate', validateRepo(ctx.paths.root));
    if (exists(`${ctx.paths.root}/skills-lock.json`))
      step('check-skills', checkSkills(ctx.paths.root));
    // Installed with the Nx plugin: the kit-owned files are the installed
    // version's, unchanged. Running from the installed package, a missing
    // kit-install.json fails too, so deleting it cannot turn the check off.
    if (exists(join(ctx.paths.root, KIT_INSTALL)) || kitVersion(ctx.env)) {
      let drift: string[];
      try {
        drift = await kitFileDrift(ctx.paths.root, ctx.env);
      } catch (err) {
        drift = [(err as Error).message];
      }
      step('check-kit-files', drift);
      // Nx loads .env-style files into every task it runs, and a variable
      // such as NODE_OPTIONS there can make any gate report success.
      step('check-env-files', () => envFileProblems(ctx.paths.root));
    }
    // Phase 7: the redesign app's wiring is the installed kit's. Only a
    // change to the app, package.json, nx.json or .gitignore, or a kit
    // upgrade, can make it drift, so it is checked on every pull request,
    // wherever the kit-owned files are.
    if (
      (redesignWebInstalled(ctx.paths.root) ||
        redesignWebRecord(ctx.paths.root)) &&
      (exists(join(ctx.paths.root, KIT_INSTALL)) || kitVersion(ctx.env))
    ) {
      let drift: string[];
      try {
        drift = await redesignWebDrift(ctx.paths.root, ctx.env);
      } catch (err) {
        drift = [(err as Error).message];
      }
      step('check-redesign-web', drift);
      // D36: the API client is generated; nobody edits it by hand.
      let client: string[];
      try {
        client = apiClientDrift(ctx.paths);
      } catch (err) {
        client = [(err as Error).message];
      }
      step('check-api-client', client);
      // D36: the chat designs preview is chat-preview's, and the shell
      // takes its routes from the settings module.
      step('check-chat-preview', () => chatPreviewDrift(ctx.paths, ctx.env));
      // D36: the converted screens and their acceptance tests.
      const record = redesignWebRecord(ctx.paths.root);
      if (record && redesignWebInstalled(ctx.paths.root)) {
        let converted: string[];
        try {
          converted = conversionProblems(ctx.paths, record.framework);
        } catch (err) {
          converted = [(err as Error).message];
        }
        step('check-conversion', converted);
      }
    }
    if (base)
      step('check-pr', () => checkPr(ctx.paths.root, base, deciderRules(ctx)));
    if (!exists(ctx.paths.config)) return report(ctx, 'ci', problems);

    const config = loadConfig(ctx.paths);
    const touched = touchedSnapshots(ctx, base, config);
    // A manifest is written by pin-sources and never removed: without it a
    // snapshot's gates would not run (review of build step 6a, second
    // pull request).
    if (base) {
      const removed = git(ctx.paths.root, [
        'diff',
        '--name-only',
        '--no-renames',
        '--diff-filter=D',
        `${base}...HEAD`,
      ])
        .split('\n')
        .filter((f) => /^snapshots\/[^/]+\/manifest\.json$/.test(f));
      if (removed.length)
        step(
          'check-pr manifests',
          removed.map(
            (f) =>
              `${f} was removed; a snapshot's manifest is never removed, since its gates read it`,
          ),
        );
    }
    for (const label of touched) {
      const manifest = loadOptional<Manifest>(
        ctx.paths.manifest(label),
        'manifest',
      )!;
      if (exists(ctx.paths.changes(label))) {
        // Phase 2 gates read both ends of the step from git.
        const from =
          config.snapshots[
            config.snapshots.findIndex((s) => s.label === label) - 1
          ]?.label;
        ensureSources(ctx, config, manifest);
        if (from)
          ensureSources(
            ctx,
            config,
            loadOptional<Manifest>(ctx.paths.manifest(from), 'manifest')!,
          );
        step(`check-matches ${label}`, checkMatchesStep(ctx, config, label));
        if (exists(ctx.paths.ledger(label)))
          step(`check-deltas ${label}`, checkDeltasStep(ctx, config, label));
      }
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
      // Type shapes may change after the inventory is frozen (extract-types),
      // so each declaration is re-read from the source.
      const withTypes = loadInventories(ctx.paths, config, label).filter(
        (inv) => inv.types?.length,
      );
      if (withTypes.length) {
        ensureSources(ctx, config, manifest);
        const read = gitReader(ctx);
        step(`check-types ${label}`, () =>
          withTypes.flatMap((inv) =>
            typeSourceProblems(inv, (path) => read(inv.repo, inv.commit, path)),
          ),
        );
      }
      // So may the database and runtime sections (extract-data).
      const withData = loadInventories(ctx.paths, config, label).filter(
        (inv) => inv.database || inv.runtime,
      );
      if (withData.length) {
        ensureSources(ctx, config, manifest);
        const read = gitReader(ctx);
        step(`check-data ${label}`, () =>
          withData.flatMap((inv) =>
            dataFactSourceProblems(inv, (path) =>
              read(inv.repo, inv.commit, path),
            ),
          ),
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
    // Phase 8 (D40, D41): a contract is checked when its snapshot changes,
    // and when the snapshot it is compared with does, since its changelog
    // reads both.
    // A contract the base branch had and this pull request removed is a
    // failure too: contracts are written by contracts and never removed.
    const hadContract = (label: string) =>
      !!base &&
      showFile(
        ctx.paths.root,
        base,
        `snapshots/${label}/contracts/openapi.yaml`,
      ) !== null;
    // Every snapshot with contracts on disk or on the base branch, even one
    // the config no longer names, so dropping a label hides nothing.
    const snapshotDirs = exists(join(ctx.paths.root, 'snapshots'))
      ? readdirSync(join(ctx.paths.root, 'snapshots'))
      : [];
    const contractLabels = [
      ...new Set([
        ...config.snapshots.map((s) => s.label),
        ...snapshotDirs.filter(
          (l) => exists(ctx.paths.contractsDir(l)) || hadContract(l),
        ),
      ]),
    ];
    const changedFiles = base
      ? git(ctx.paths.root, [
          'diff',
          '--name-only',
          '--no-renames',
          `${base}...HEAD`,
        ]).split('\n')
      : null;
    const touches = (label: string) =>
      !changedFiles ||
      touched.includes(label) ||
      changedFiles.some((f) => f.startsWith(`snapshots/${label}/`));
    for (const label of contractLabels) {
      if (!exists(ctx.paths.contractsDir(label))) {
        if (hadContract(label))
          step(`check-contracts ${label}`, [
            `snapshots/${label}/contracts/ was removed; run npx --no kit-tools contracts --snapshot ${label}`,
          ]);
        continue;
      }
      const known = config.snapshots.some((s) => s.label === label);
      if (!known) {
        step(`check-contracts ${label}`, [
          `snapshots/${label}/contracts/ is for a snapshot capabilities.config.yaml does not name`,
        ]);
        continue;
      }
      const from = contractBase(config, label);
      if (!touches(label) && !(from && touches(from))) continue;
      for (const l of [label, ...(from ? [from] : [])])
        if (exists(ctx.paths.manifest(l)))
          ensureSources(
            ctx,
            config,
            loadOptional<Manifest>(ctx.paths.manifest(l), 'manifest')!,
          );
      step(`check-contracts ${label}`, () =>
        checkContracts(ctx.paths, label, gitSources(ctx.paths), ctx.env),
      );
      step(`check-evidence ${label} contract`, () =>
        contractEvidenceProblems(ctx.paths, label, gitSources(ctx.paths)),
      );
    }
    step('check-render CHANGELOG.md', rootChangelogDiff(ctx.paths));
    if (exists(ctx.paths.roadmapProposals))
      step('check-roadmap', () => checkProposals(ctx.paths));
    if (exists(ctx.paths.roadmapProposals) || exists(ctx.paths.roadmap))
      step('check-render roadmap', () => roadmapDrift(ctx.paths));
    const changed = base
      ? git(ctx.paths.root, [
          'diff',
          '--name-only',
          '--no-renames',
          `${base}...HEAD`,
        ])
          .split('\n')
          .filter(Boolean)
      : null;
    // Proposals must come from signals that describe the repo as it is now.
    if (
      changed?.some(
        (f) => f === 'roadmap/proposals.json' || f === 'roadmap/signals.json',
      )
    )
      step('check-roadmap inputs', () =>
        signalsBehind(ctx.paths, loadSignals(ctx.paths)),
      );
    // Phases 5.5 and 6: everything a tool wrote is what the tool gives now,
    // and every quote a role wrote is found.
    if (
      exists(companyTokensPath(ctx.paths, ctx.env)) ||
      exists(ctx.paths.provisionalTokens) ||
      exists(ctx.paths.theme) ||
      exists(ctx.paths.designMd)
    )
      step('check-render theme', () => themeDrift(ctx.paths, ctx.env));
    if (exists(ctx.paths.brief('chat'))) {
      step('check-brief', () => checkBrief(ctx.paths));
      step('check-render chat designs', () =>
        normalizeDrift(
          ctx.paths,
          ctx.env,
          'chat',
          loadBrief(ctx.paths).screens.map((s) => s.key),
        ),
      );
    }
    const conventions = listFiles(join(ctx.paths.redesignDir, 'conventions'))
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.slice(0, -5));
    if (conventions.length) {
      const latest = latestSnapshot(ctx.paths);
      ensureSources(
        ctx,
        config,
        loadOptional<Manifest>(ctx.paths.manifest(latest), 'manifest')!,
      );
      for (const repo of conventions)
        step(`detect-conventions ${repo}`, () => conventionsDrift(ctx, repo));
    }
    if (exists(ctx.paths.jobs) || exists(ctx.paths.jobInputs))
      // The jobs' inputs must follow the roadmap and signals only when a
      // pull request changes the jobs; a person's roadmap decision or a new
      // gap analysis leaves them behind, and status names Phase 6 again.
      step('check-jobs', () =>
        checkJobs(ctx.paths, {
          current: !!changed?.some((f) => f.startsWith('redesign/jobs/')),
        }),
      );
    // Phase 7. Each check is strict for the files it protects, so a lapsed
    // or changed approval never blocks unrelated work: the ranking must be
    // current when a pull request changes the ranking or the approval, and
    // the brief must match an approval that counts when a pull request
    // changes what is drawn (the brief, the Stitch record or a design's
    // source). A brief left behind by a new approval is status's matter:
    // it names prompts/phase7-design.md again. Theme pull requests that only
    // regenerate normalized files pass.
    const p = ctx.paths;
    const changes = (re: RegExp) => !!changed?.some((f) => re.test(f));
    if (
      exists(p.screenInputs) ||
      exists(p.screenRanking) ||
      exists(p.screenDecision)
    )
      step('check-screens', () =>
        checkScreens(p, {
          current: changes(
            /^redesign\/screens\/(inputs|ranking|decision)\.json$/,
          ),
        }),
      );
    if (exists(p.brief('screens'))) {
      step('check-screens-brief', () =>
        changes(
          /^redesign\/(screens\/(brief\.json|stitch\.json|designs\/[^/]+\/(source\.html|screenshot\.png))|inputs\/claude-design\/)/,
        ) ||
        (!changed && screensDesigned(p))
          ? checkScreensBrief(p)
          : [],
      );
      step('check-render screen designs', () =>
        normalizeDrift(p, ctx.env, 'screens', briefKeys(p, 'screens')),
      );
    }
    return report(ctx, 'ci', problems, 'all gates passed');
  },
};

/** Names of the files Nx reads into a task's environment (.env, .env.<x>, .<x>.env, .local.env). */
const ENV_FILE = /(^|\/)(\.env(\.[^/]+)?|\.[^/]+\.env)$/;

/** Committed files Nx would load into the gates' environment; .env.example aside. */
export function envFileProblems(root: string): string[] {
  let tracked: string[];
  try {
    tracked = git(root, ['ls-files']).split('\n').filter(Boolean);
  } catch {
    return [];
  }
  return tracked
    .filter((f) => ENV_FILE.test(f) && !f.endsWith('.env.example'))
    .map(
      (f) =>
        `${f} is committed; Nx reads it into every task, so it could change how the gates run. Settings go in .env, which is never committed; a person removes the file`,
    );
}
