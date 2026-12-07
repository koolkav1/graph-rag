import {
  BUF_VERSION,
  OASDIFF_VERSION,
  toolProblem,
} from '../lib/contract-changes.js';
import { contractShapeGaps, contractSnapshots } from '../lib/contracts.js';
import { API_DIR, apiClientDrift } from '../lib/api-client.js';
import { conversionState } from '../lib/conversion.js';
import {
  redesignWebInstalled,
  redesignWebRecord,
} from '../lib/redesign-web.js';
import { screenShapeGaps } from '../lib/shapes.js';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  checkoutPath,
  loadConfig,
  previousSnapshot,
  snapshotRefs,
} from '../lib/config.js';
import { type Command, type Ctx, report, required } from '../lib/command.js';
import { graphState, loadableSnapshots } from '../lib/graph-inputs.js';
import { historyGaps } from '../lib/phase2.js';
import { git, resolveRef } from '../lib/git.js';
import { exists, listFiles, readJson } from '../lib/io.js';
import { KIT_INSTALL, kitBin, kitVersion } from '../lib/kit.js';
import {
  briefKeys,
  designSources,
  loadTokens,
  normalizedScreens,
} from '../lib/design.js';
import { checkJobs } from '../lib/jobs.js';
import { roadmapState } from '../lib/roadmap.js';
import { screensState } from '../lib/screens.js';
import { dataIds } from '../lib/snapshot.js';
import type { Config } from '../lib/types.js';

/**
 * Models recommended for the judgement roles (reader, verifier), as of the
 * date below. Matching ignores case and punctuation, so "claude-opus-5-5"
 * matches "Opus 5.5". Keep in step with "Choosing models" in the kit README.
 */
export const RECOMMENDED_MODELS = {
  asOf: '2026-11',
  names: [
    'Fable 5.2',
    'Opus 5.5',
    'Gemini Argon',
    'Gemini Neo',
    'Gemini Carbon',
    'Astra',
    'Sol',
    'Muse Wonder Full',
    'Kimi K3.1 Pro',
    'Qwen 4 Max',
  ],
};

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export function isRecommended(model: string): boolean {
  const m = squash(model);
  return RECOMMENDED_MODELS.names.some(
    (n) =>
      m.includes(squash(n)) || m.includes(squash(n.replace(/^Gemini /, ''))),
  );
}

type Level = 'ok' | 'warn' | 'fail';
interface Finding {
  level: Level;
  check: string;
  detail: string;
}

const PHASES = [
  'bootstrap',
  'extract',
  'history',
  'taxonomy',
  'phase1',
  'phase2-changes',
  'phase2',
  'graph',
  'triage-eval',
  'serve',
  'roadmap',
  'design',
  'chat',
  'jobs',
  'redesign',
  'types',
  'convert',
  'contracts',
] as const;
type Phase = (typeof PHASES)[number];

function checkModels(env: NodeJS.ProcessEnv, findings: Finding[]) {
  for (const tier of ['BUILDER', 'READER', 'VERIFIER']) {
    const value = env[`MODEL_${tier}`];
    if (!value) {
      findings.push({
        level: 'warn',
        check: `MODEL_${tier}`,
        detail: 'not set; the harness default will run and be recorded',
      });
    } else if (tier !== 'BUILDER' && !isRecommended(value)) {
      findings.push({
        level: 'warn',
        check: `MODEL_${tier}`,
        detail: `"${value}" is not on the recommended list (as of ${RECOMMENDED_MODELS.asOf}); judgement roles need a strong model`,
      });
    } else
      findings.push({ level: 'ok', check: `MODEL_${tier}`, detail: value });
  }
  if (env.MODEL_READER && env.MODEL_READER === env.MODEL_VERIFIER) {
    findings.push({
      level: 'warn',
      check: 'verifier',
      detail:
        'same model as the reader; a different model family gives an independent read',
    });
  }
}

async function checkJira(config: Config, ctx: Ctx, findings: Finding[]) {
  const access = config.jira.access;
  const exportDir = join(ctx.paths.root, config.jira.exportPath);
  const hasExport = listFiles(exportDir).some((f) => /\.(csv|json)$/.test(f));
  const hasToken =
    !!ctx.env.JIRA_API_TOKEN &&
    (config.jira.deployment === 'datacenter' || !!ctx.env.JIRA_EMAIL);

  if ((access === 'rest' || access === 'auto') && hasToken) {
    const base = config.jira.baseUrl.replace(/\/$/, '');
    const api = config.jira.deployment === 'cloud' ? '3' : '2';
    const auth =
      config.jira.deployment === 'cloud'
        ? `Basic ${Buffer.from(`${ctx.env.JIRA_EMAIL}:${ctx.env.JIRA_API_TOKEN}`).toString('base64')}`
        : `Bearer ${ctx.env.JIRA_API_TOKEN}`;
    try {
      const res = await fetch(`${base}/rest/api/${api}/myself`, {
        headers: { authorization: auth, accept: 'application/json' },
      });
      findings.push(
        res.ok
          ? { level: 'ok', check: 'jira', detail: `REST reachable at ${base}` }
          : {
              level: access === 'rest' ? 'fail' : 'warn',
              check: 'jira',
              detail: `REST answered ${res.status} at ${base}`,
            },
      );
      if (res.ok) return;
    } catch (err) {
      findings.push({
        level: access === 'rest' ? 'fail' : 'warn',
        check: 'jira',
        detail: `REST unreachable: ${(err as Error).message}`,
      });
    }
    if (access === 'rest') return;
  } else if (access === 'rest') {
    findings.push({
      level: 'fail',
      check: 'jira',
      detail:
        'access is rest but JIRA_API_TOKEN (and JIRA_EMAIL for Cloud) is not set',
    });
    return;
  }
  if (hasExport) {
    findings.push({
      level: 'ok',
      check: 'jira',
      detail: `export files found in ${config.jira.exportPath}`,
    });
  } else if (access === 'export') {
    findings.push({
      level: 'fail',
      check: 'jira',
      detail: `access is export but ${config.jira.exportPath} has no .csv or .json files`,
    });
  } else {
    findings.push({
      level: 'warn',
      check: 'jira',
      detail:
        'no API token and no export: only the Atlassian MCP server is left, which this script cannot test. ' +
        'The jira-fetch skill tests it first; unattended runs should use an API token',
    });
  }
}

export async function preflight(
  ctx: Ctx,
  phase: Phase,
  snapshot?: string,
): Promise<Finding[]> {
  const findings: Finding[] = [];
  const major = Number(process.versions.node.split('.')[0]);
  findings.push({
    level: major >= 24 ? 'ok' : 'fail',
    check: 'node',
    detail: `v${process.versions.node} (needs 24 or newer)`,
  });

  try {
    const remote = git(ctx.paths.root, ['remote', 'get-url', 'origin']).trim();
    findings.push({
      level: 'ok',
      check: 'capabilities repo',
      detail: `origin ${remote.replace(/\/\/[^@/]+@/, '//')}`,
    });
  } catch {
    findings.push({
      level: 'fail',
      check: 'capabilities repo',
      detail: 'not a git repository with an origin remote',
    });
  }
  if (phase === 'bootstrap') {
    kitInstallPreflight(ctx, findings);
    checkModels(ctx.env, findings);
    return findings;
  }

  let config: Config;
  try {
    config = loadConfig(ctx.paths);
    findings.push({
      level: 'ok',
      check: 'config',
      detail: `${config.repos.length} repos, ${config.snapshots.length} snapshots`,
    });
  } catch (err) {
    findings.push({
      level: 'fail',
      check: 'config',
      detail: (err as Error).message,
    });
    return findings;
  }

  if (
    phase === 'graph' ||
    phase === 'triage-eval' ||
    phase === 'serve' ||
    phase === 'roadmap'
  ) {
    graphPreflight(ctx, config, phase, findings);
    if (phase === 'triage-eval' || phase === 'roadmap')
      checkModels(ctx.env, findings);
    return findings;
  }

  if (
    phase === 'design' ||
    phase === 'chat' ||
    phase === 'jobs' ||
    phase === 'redesign'
  ) {
    redesignPreflight(ctx, config, phase, findings);
    checkModels(ctx.env, findings);
    return findings;
  }

  if (phase === 'convert') {
    convertPreflight(ctx, findings);
    checkModels(ctx.env, findings);
    return findings;
  }

  if (phase === 'contracts') {
    contractsPreflight(ctx, config, findings);
    checkModels(ctx.env, findings);
    return findings;
  }

  if (phase === 'types') {
    typesPreflight(ctx, config, findings);
    checkModels(ctx.env, findings);
    return findings;
  }

  const label = snapshot ?? config.baseline;
  for (const repo of config.repos) {
    const dir = checkoutPath(ctx.paths, repo);
    if (!exists(join(dir, '.git'))) {
      findings.push({
        level: 'fail',
        check: `repo ${repo.id}`,
        detail: `no clone at ${dir}`,
      });
      continue;
    }
    findings.push({ level: 'ok', check: `repo ${repo.id}`, detail: dir });
    if (phase === 'extract' || phase === 'history') {
      const labels =
        phase === 'history' ? config.snapshots.map((s) => s.label) : [label];
      for (const l of labels) {
        const ref = snapshotRefs(config, l)[repo.id];
        try {
          resolveRef(dir, ref);
        } catch {
          findings.push({
            level: 'fail',
            check: `ref ${repo.id}@${l}`,
            detail: `"${ref}" not found; git fetch, or fix the snapshot ref`,
          });
        }
      }
    }
    if (phase === 'extract' && !repo.extractor) {
      findings.push({
        level: 'fail',
        check: `extractor ${repo.id}`,
        detail: 'no extractor configured; run prompt 0.2 for this repo first',
      });
    }
  }

  if (phase === 'history') await checkJira(config, ctx, findings);
  if (phase === 'phase1' || phase === 'taxonomy') {
    const needed: [string, string][] = [
      ['manifest', ctx.paths.manifest(label)],
      ['ledger', ctx.paths.ledger(label)],
    ];
    if (phase === 'phase1')
      needed.push(['taxonomy', ctx.paths.taxonomy(label)]);
    for (const [what, path] of needed) {
      findings.push(
        exists(path)
          ? {
              level: 'ok',
              check: what,
              detail: path.slice(ctx.paths.root.length + 1),
            }
          : {
              level: 'fail',
              check: what,
              detail: `${path.slice(ctx.paths.root.length + 1)} missing`,
            },
      );
    }
  }
  if (phase === 'phase2-changes' || phase === 'phase2') {
    const from = previousSnapshot(config, label);
    const needed: [string, string][] = [];
    if (!from || !snapshot)
      findings.push({
        level: 'fail',
        check: 'snapshot',
        detail: '--snapshot must name a snapshot after the first one',
      });
    else if (phase === 'phase2-changes') {
      needed.push(
        [`ledger ${from}`, ctx.paths.ledger(from)],
        [`taxonomy ${from}`, ctx.paths.taxonomy(from)],
        [`manifest ${from}`, ctx.paths.manifest(from)],
        [`manifest ${label}`, ctx.paths.manifest(label)],
        [`join ${label}`, ctx.paths.join(label)],
        ['jira issues', ctx.paths.issues],
        ...config.repos.map(
          (r) =>
            [`history ${r.id}`, ctx.paths.commits(r.id)] as [string, string],
        ),
      );
    } else {
      needed.push(
        ['changes', ctx.paths.changes(label)],
        ['ledger', ctx.paths.ledger(label)],
        ['taxonomy', ctx.paths.taxonomy(label)],
      );
    }
    for (const [what, path] of needed)
      findings.push({
        level: exists(path) ? 'ok' : 'fail',
        check: what,
        detail: `${path.slice(ctx.paths.root.length + 1)}${exists(path) ? '' : ' missing'}`,
      });
    const gaps =
      phase === 'phase2-changes' ? historyGaps(ctx.paths, config, label) : [];
    if (gaps.length)
      findings.push({
        level: 'fail',
        check: 'history',
        detail: `history of ${gaps.join(', ')} does not reach ${label}; follow prompts/phase0-history.md again`,
      });
  }
  if (phase !== 'history') checkModels(ctx.env, findings);
  return findings;
}

/** Phases 3 to 5 read the capabilities repo and the graph store; the source repos are not needed. */
function graphPreflight(
  ctx: Ctx,
  config: Config,
  phase: 'graph' | 'triage-eval' | 'serve' | 'roadmap',
  findings: Finding[],
) {
  const env = ctx.env;
  const snapshots = loadableSnapshots(ctx.paths, config);
  findings.push(
    snapshots.length
      ? { level: 'ok', check: 'snapshots', detail: snapshots.join(', ') }
      : {
          level: 'fail',
          check: 'snapshots',
          detail:
            'no snapshot has a manifest, taxonomy and ledger; finish Phase 1 first',
        },
  );
  const store = env.GRAPH_STORE?.trim() || 'neo4j';
  if (store !== 'neo4j')
    findings.push({
      level: 'fail',
      check: 'GRAPH_STORE',
      detail: `"${store}" is not supported; neo4j is the only adapter`,
    });
  for (const name of ['NEO4J_URI', 'NEO4J_USER', 'NEO4J_PASSWORD'])
    if (!env[name])
      findings.push({ level: 'fail', check: name, detail: 'not set' });
  if (!env.EMBEDDING_PROVIDER)
    findings.push({
      level: 'fail',
      check: 'EMBEDDING_PROVIDER',
      detail:
        'not set, and there is no default: choose bedrock, azure-foundry, vertex, openai-compatible or local, and EMBEDDING_MODEL',
    });
  if (phase !== 'graph') {
    const { loaded, missing, stale } = graphState(ctx.paths, config);
    findings.push(
      loaded && !missing.length && !stale.length
        ? {
            level: 'ok',
            check: 'graph',
            detail: 'graph/loaded.json is current',
          }
        : {
            level: 'fail',
            check: 'graph',
            detail: loaded
              ? `behind the files: ${[...missing, ...stale].join(', ')}; follow prompts/phase3-graph.md`
              : 'not loaded; follow prompts/phase3-graph.md',
          },
    );
    if (phase === 'roadmap') {
      const report = join(ctx.paths.root, 'triage', 'eval', 'report.json');
      findings.push(
        exists(report)
          ? {
              level: 'ok',
              check: 'triage evaluation',
              detail: 'triage/eval/report.json',
            }
          : {
              level: 'fail',
              check: 'triage evaluation',
              detail:
                'triage/eval/report.json missing; follow prompts/phase4-triage-eval.md first (Phase 5 places asks by their triage)',
            },
        exists(ctx.paths.traffic)
          ? { level: 'ok', check: 'traffic', detail: 'inputs/traffic.json' }
          : {
              level: 'warn',
              check: 'traffic',
              detail:
                'inputs/traffic.json not found: orphan endpoints will say their traffic was not checked',
            },
      );
    }
    if (phase === 'triage-eval' || phase === 'roadmap')
      findings.push(
        exists(ctx.paths.issues)
          ? { level: 'ok', check: 'jira issues', detail: 'jira/issues.json' }
          : {
              level: 'fail',
              check: 'jira issues',
              detail: 'jira/issues.json missing',
            },
      );
    if (phase === 'serve' && env.CHAT_AUDIENCE === 'client')
      findings.push(
        exists(join(ctx.paths.root, 'client-projection.yaml'))
          ? {
              level: 'ok',
              check: 'client projection',
              detail: 'client-projection.yaml',
            }
          : {
              level: 'fail',
              check: 'client projection',
              detail:
                'CHAT_AUDIENCE is client but client-projection.yaml is missing; run kit-graph propose-projection and have a person decide it',
            },
      );
  }
  if (findings.some((f) => f.level === 'fail')) return;
  // Reachability needs the Neo4j driver and the providers: ask kit-graph.
  const kitGraph = kitBin('kit-graph', ctx.env);
  if (!kitGraph) {
    findings.push({
      level: 'fail',
      check: 'kit-graph',
      detail:
        'kit-graph not found: install the dependencies (npm ci or pnpm install); if that does not help, a person runs npx nx add @graph-rag-kit/nx',
    });
    return;
  }
  let output: string;
  try {
    output = execFileSync(
      process.execPath,
      [kitGraph, 'ping', '--json', '--embed', '--root', ctx.paths.root],
      { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
  } catch (err) {
    output = String((err as { stdout?: string }).stdout ?? '');
  }
  try {
    findings.push(...(JSON.parse(output) as Finding[]));
  } catch {
    findings.push({
      level: 'fail',
      check: 'kit-graph',
      detail: `ping gave no report: ${output.slice(0, 200)}`,
    });
  }
}

/** Which installed skills the lock lists, or null without a lock. */
function installedSkills(root: string): Set<string> | null {
  const lock = join(root, 'skills-lock.json');
  if (!exists(lock)) return null;
  return new Set(
    Object.keys(readJson<{ skills: Record<string, unknown> }>(lock).skills),
  );
}

/**
 * One skill of each framework set (D20, D21) that preflight looks for when
 * the existing frontend uses that framework; null where the kit has no set.
 */
export const FRAMEWORK_SKILL: Record<string, string | null> = {
  angular: 'angular-developer',
  react: 'vercel-react-best-practices',
  next: 'next-dev-loop',
  vue: 'vue-best-practices',
  svelte: 'svelte-code-writer',
  astro: null,
};

/**
 * The init command that adds a framework's set. `--frameworks` replaces the
 * recorded list, so it names every framework set already installed too.
 */
export function addFrameworkCommand(recordedSets: string[], fw: string) {
  const keep = recordedSets
    .filter((s) => s.startsWith('framework-'))
    .map((s) => s.slice('framework-'.length));
  const all = [...new Set([...keep, fw])].sort();
  return `npx nx g @graph-rag-kit/nx:init --frameworks ${all.join(',')}`;
}

/** Phases 5.5 and 6 read the records, the roadmap and (for the chat) the frontend. */
function redesignPreflight(
  ctx: Ctx,
  config: Config,
  phase: 'design' | 'chat' | 'jobs' | 'redesign',
  findings: Finding[],
) {
  const { signals, gated } = roadmapState(ctx.paths);
  findings.push(
    !signals
      ? {
          level: 'fail',
          check: 'roadmap',
          detail:
            'roadmap/signals.json missing; Phase 5 comes first (prompts/phase5-roadmap.md)',
        }
      : gated.length
        ? {
            level: 'fail',
            check: 'roadmap',
            detail: `retire or merge items ${gated.map((i) => i.id).join(', ')} wait for a person; nothing is designed until they are decided`,
          }
        : {
            level: 'ok',
            check: 'roadmap',
            detail: 'every retire and merge item decided',
          },
  );
  const skills = installedSkills(ctx.paths.root);
  const needSkill = (name: string, how: string) => {
    if (skills && !skills.has(name))
      findings.push({
        level: 'warn',
        check: `skill ${name}`,
        detail: `not installed; ${how}`,
      });
  };
  if (phase === 'design') {
    findings.push(loadTokensSafe(ctx));
    designToolPreflight(ctx, 'chat', findings);
    needSkill(
      'design-brief',
      'a person runs npx nx g @graph-rag-kit/nx:init --design',
    );
    needSkill(
      'design-md',
      'a person runs npx nx g @graph-rag-kit/nx:init --design',
    );
  }
  if (phase === 'redesign') {
    // Phase 7 starts from the Phase 5.5 theme and the Phase 6 jobs.
    findings.push(
      exists(ctx.paths.theme)
        ? { level: 'ok', check: 'theme', detail: 'redesign/theme.css exists' }
        : {
            level: 'fail',
            check: 'theme',
            detail:
              'redesign/theme.css missing; Phase 5.5 comes first (prompts/phase55-design.md)',
          },
    );
    if (!exists(ctx.paths.jobs))
      findings.push({
        level: 'fail',
        check: 'jobs',
        detail:
          'redesign/jobs/jobs.json missing; Phase 6 comes first (prompts/phase6-jobs.md)',
      });
    else {
      let failing: string[];
      try {
        failing = checkJobs(ctx.paths);
      } catch (err) {
        failing = [(err as Error).message];
      }
      findings.push(
        failing.length
          ? {
              level: 'fail',
              check: 'jobs',
              detail: `redesign/jobs/jobs.json fails check-jobs; follow prompts/phase6-jobs.md first: ${failing[0]}`,
            }
          : { level: 'ok', check: 'jobs', detail: 'user jobs pass check-jobs' },
      );
    }
    const state = screensState(ctx.paths);
    findings.push(
      state.approved
        ? {
            level: 'ok',
            check: 'screens',
            detail: `approved by a person: ${state.approved.join(', ')}`,
          }
        : {
            level: 'warn',
            check: 'screens',
            detail: `no approval counts yet (${state.why}): prompts/phase7-screens.md ranks the jobs; prompts/phase7-design.md waits for a person's approval`,
          },
    );
    findings.push(loadTokensSafe(ctx));
    // Stitch matters only once the screens can be designed: ranking them
    // never waits for a design tool.
    if (state.approved) designToolPreflight(ctx, 'screens', findings);
    for (const skill of ['screen-ranker', 'design-brief', 'design-md'])
      needSkill(
        skill,
        'a person runs npx nx g @graph-rag-kit/nx:init --design',
      );
  }
  if (phase === 'jobs') {
    if (signals) {
      const scenarios = dataIds(ctx.paths, signals.snapshot, 'scenarios');
      findings.push(
        scenarios.length
          ? {
              level: 'ok',
              check: 'scenarios',
              detail: `${scenarios.length} scenario files in ${signals.snapshot}`,
            }
          : {
              level: 'fail',
              check: 'scenarios',
              detail: `no scenario files in ${signals.snapshot}`,
            },
      );
    }
    needSkill(
      'job-analyst',
      'a person runs npx nx g @graph-rag-kit/nx:init --design',
    );
  }
  if (phase === 'chat') {
    if (!config.chat) {
      findings.push({
        level: 'fail',
        check: 'chat',
        detail:
          'capabilities.config.yaml has no chat section: set chat.repo and chat.targetBranch (CHAT_TARGET_BRANCH)',
      });
      return;
    }
    const repo = config.repos.find((r) => r.id === config.chat!.repo);
    if (!repo) {
      findings.push({
        level: 'fail',
        check: 'chat',
        detail: `chat.repo "${config.chat.repo}" is not a repo id`,
      });
      return;
    }
    const dir = checkoutPath(ctx.paths, repo);
    if (!exists(join(dir, '.git'))) {
      findings.push({
        level: 'fail',
        check: `repo ${repo.id}`,
        detail: `no clone at ${dir}`,
      });
      return;
    }
    try {
      const sha = resolveRef(dir, config.chat.targetBranch);
      findings.push({
        level: 'ok',
        check: 'target branch',
        detail: `${config.chat.targetBranch} at ${sha.slice(0, 12)}`,
      });
    } catch (err) {
      findings.push({
        level: 'fail',
        check: 'target branch',
        detail: (err as Error).message,
      });
    }
    const screens = normalizedScreens(ctx.paths, 'chat');
    findings.push(
      screens.length
        ? {
            level: 'ok',
            check: 'chat designs',
            detail: `${screens.length} normalized`,
          }
        : {
            level: 'fail',
            check: 'chat designs',
            detail:
              'no normalized chat designs; follow prompts/phase55-design.md first',
          },
    );
    if (/github\.com[/:]/.test(repo.url)) {
      const gh = ctx.env.KIT_GH?.trim() || 'gh';
      try {
        execFileSync(gh, ['auth', 'status'], {
          env: ctx.env,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        findings.push({ level: 'ok', check: 'gh', detail: 'signed in' });
      } catch {
        findings.push({
          level: 'fail',
          check: 'gh',
          detail: `${gh} is missing or not signed in; it opens the draft pull request`,
        });
      }
    } else
      findings.push({
        level: 'warn',
        check: 'pull request',
        detail:
          'not a GitHub repo: chat-pr pushes the branch and a person opens the draft pull request',
      });
    findings.push({
      level: 'warn',
      check: 'write access',
      detail: `chat-pr pushes one branch to ${repo.id}; the token needs write access to that repo only (D5.9)`,
    });
    const fw = repo.frameworks.find((f) => f in FRAMEWORK_SKILL);
    // D21: the existing frontend's framework set. Astro has none (D30).
    const skill = fw ? FRAMEWORK_SKILL[fw] : undefined;
    if (fw && !skill)
      findings.push({
        level: 'warn',
        check: 'framework skills',
        detail: `the kit has no ${fw} skills (deferred, D30); the chat panel builder follows the detected conventions only`,
      });
    else if (fw && skill) {
      let recorded: string[] = [];
      try {
        const sets = readJson<{ sets?: unknown }>(
          join(ctx.paths.root, KIT_INSTALL),
        ).sets;
        if (Array.isArray(sets)) recorded = sets.map(String);
      } catch {
        // No record, or one that does not parse: kitInstallPreflight reports it.
      }
      needSkill(
        skill,
        `a person runs ${addFrameworkCommand(recorded, fw)} (D21)`,
      );
    }
    needSkill(
      'chat-panel-builder',
      'a person runs npx nx g @graph-rag-kit/nx:init --design',
    );
  }
}

/** Stitch credentials, or a Claude Design export of every screen, and kit-graph to run Stitch. */
function designToolPreflight(
  ctx: Ctx,
  subject: 'chat' | 'screens',
  findings: Finding[],
) {
  const stitchAuth =
    !!ctx.env.STITCH_API_KEY?.trim() ||
    (!!ctx.env.STITCH_ACCESS_TOKEN?.trim() &&
      !!ctx.env.GOOGLE_CLOUD_PROJECT?.trim());
  // Without credentials, every screen needs a design already: a Claude
  // Design export, or one Stitch made in an earlier run.
  let allDesigned = false;
  const briefExists = exists(ctx.paths.brief(subject));
  if (briefExists)
    try {
      allDesigned =
        designSources(ctx.paths, subject, briefKeys(ctx.paths, subject)).missing
          .length === 0;
    } catch {
      allDesigned = false;
    }
  findings.push(
    stitchAuth
      ? { level: 'ok', check: 'stitch', detail: 'credentials set' }
      : allDesigned
        ? {
            level: 'ok',
            check: 'stitch',
            detail:
              'not configured; every screen already has a design (a Claude Design export or an earlier Stitch run)',
          }
        : !briefExists
          ? {
              level: 'warn',
              check: 'stitch',
              detail:
                'not configured: once the brief is written, a person exports every screen from Claude Design into redesign/inputs/claude-design/<screen key>/index.html, or STITCH_API_KEY is set',
            }
          : {
              level: 'fail',
              check: 'stitch',
              detail:
                'set STITCH_API_KEY (or STITCH_ACCESS_TOKEN and GOOGLE_CLOUD_PROJECT), or have a person export every screen from Claude Design into redesign/inputs/claude-design/<screen key>/index.html',
            },
  );
  if (!kitBin('kit-graph', ctx.env))
    findings.push({
      level: 'fail',
      check: 'kit-graph',
      detail:
        'kit-graph not found (it runs Stitch): install the dependencies (npm ci or pnpm install); if that does not help, a person runs npx nx add @graph-rag-kit/nx',
    });
}

function loadTokensSafe(ctx: Ctx): Finding {
  try {
    const t = loadTokens(ctx.paths, ctx.env);
    if (!t)
      return {
        level: 'warn',
        check: 'tokens',
        detail:
          'no inputs/design/tokens.json: the design tool palette is used and marked provisional',
      };
    return {
      level: t.provisional ? 'warn' : 'ok',
      check: 'tokens',
      detail: `${t.path}: ${t.set.tokens.length} tokens${t.provisional ? ' (PROVISIONAL)' : ''}`,
    };
  } catch (err) {
    return { level: 'fail', check: 'tokens', detail: (err as Error).message };
  }
}

export const preflightCommand: Command = {
  name: 'preflight',
  summary:
    'Check everything a phase needs before it starts; fails with a named reason',
  usage:
    '--phase bootstrap|extract|history|taxonomy|phase1|phase2-changes|phase2|graph|triage-eval|serve|roadmap|design|chat|jobs|redesign|types|convert [--snapshot <label>]',
  options: { phase: { type: 'string' }, snapshot: { type: 'string' } },
  async run(ctx) {
    const phase = required(ctx, 'phase') as Phase;
    if (!PHASES.includes(phase))
      throw new Error(`--phase must be one of ${PHASES.join(', ')}`);
    const findings = await preflight(
      ctx,
      phase,
      typeof ctx.opts.snapshot === 'string' ? ctx.opts.snapshot : undefined,
    );
    const mark = { ok: 'ok  ', warn: 'warn', fail: 'FAIL' };
    for (const f of findings)
      ctx.out(`${mark[f.level]}  ${f.check}: ${f.detail}`);
    const failed = findings.filter((f) => f.level === 'fail');
    if (failed.length) {
      ctx.err(
        `preflight: ${failed.length} check${failed.length === 1 ? '' : 's'} failed; fix them before starting the phase`,
      );
      return 1;
    }
    ctx.out('preflight: ready');
    return 0;
  },
};

// ---------------------------------------------------------------------------
// check-skills
// ---------------------------------------------------------------------------

const HARNESS_DIRS: Record<string, string> = {
  agents: '.agents/skills',
  claude: '.claude/skills',
  cursor: '.cursor/skills',
  github: '.github/skills',
};

/** Same algorithm as the kit's installer: path and bytes of every file, sorted. */
export function hashDir(dir: string): string {
  const hash = createHash('sha256');
  for (const file of listFiles(dir)) {
    hash.update(file);
    hash.update('\0');
    hash.update(readFileSync(join(dir, file)));
    hash.update('\0');
  }
  return `sha256-${hash.digest('hex')}`;
}

/** The capabilities repo is an Nx workspace with the kit installed through its plugin (D1). */
function kitInstallPreflight(ctx: Ctx, findings: Finding[]) {
  findings.push(
    exists(join(ctx.paths.root, 'nx.json'))
      ? { level: 'ok', check: 'nx workspace', detail: 'nx.json found' }
      : {
          level: 'fail',
          check: 'nx workspace',
          detail:
            'no nx.json: this is not the Nx workspace the kit needs. A person creates it (README: npx create-nx-workspace@24 ... then npx nx add @graph-rag-kit/nx); never create it yourself',
        },
  );
  if (!exists(join(ctx.paths.root, KIT_INSTALL))) {
    findings.push({
      level: 'fail',
      check: 'kit',
      detail: `no ${KIT_INSTALL}: a person runs npx nx add @graph-rag-kit/nx`,
    });
    return;
  }
  const record = readJson<{ version?: string }>(
    join(ctx.paths.root, KIT_INSTALL),
  );
  const installed = kitVersion(ctx.env);
  findings.push(
    installed && record.version !== installed
      ? {
          level: 'fail',
          check: 'kit',
          detail: `${KIT_INSTALL} records ${record.version}, but ${installed} is installed: a person runs npx nx migrate --run-migrations, or npx nx g @graph-rag-kit/nx:init`,
        }
      : {
          level: 'ok',
          check: 'kit',
          detail: `@graph-rag-kit/nx ${record.version ?? '(version unknown)'}`,
        },
  );
}

export function checkSkills(root: string): string[] {
  const lockPath = join(root, 'skills-lock.json');
  if (!exists(lockPath))
    return ['skills-lock.json not found; install skills with the kit'];
  const lock = readJson<{
    harnesses: string[];
    skills: Record<string, { hash: string }>;
  }>(lockPath);
  const problems: string[] = [];
  for (const [name, entry] of Object.entries(lock.skills)) {
    for (const h of lock.harnesses) {
      const dir = join(root, HARNESS_DIRS[h], name);
      if (!exists(dir)) problems.push(`${HARNESS_DIRS[h]}/${name}: missing`);
      else if (hashDir(dir) !== entry.hash)
        problems.push(`${HARNESS_DIRS[h]}/${name}: changed since install`);
    }
  }
  return problems;
}

export const checkSkillsCommand: Command = {
  name: 'check-skills',
  summary: 'Fail if an installed skill differs from skills-lock.json',
  usage: '',
  run: (ctx) => report(ctx, 'check-skills', checkSkills(ctx.paths.root)),
};

/** Phase 7's conversion (D36): the app, its current API client, the skills, and the next screen. */
function convertPreflight(ctx: Ctx, findings: Finding[]) {
  const root = ctx.paths.root;
  const record = redesignWebRecord(root);
  if (!redesignWebInstalled(root) || !record) {
    findings.push({
      level: 'fail',
      check: 'redesign app',
      detail:
        'apps/redesign-web is not installed, or kit-install.json does not record it; a person runs npx nx g @graph-rag-kit/nx:redesign-web',
    });
    return;
  }
  findings.push({
    level: 'ok',
    check: 'redesign app',
    detail: `apps/redesign-web (${record.framework}, state ${record.state})`,
  });
  let drift: string[];
  try {
    drift = existsSync(join(root, API_DIR))
      ? apiClientDrift(ctx.paths)
      : [`${API_DIR} is missing; run npx --no kit-tools api-client`];
  } catch (err) {
    drift = [(err as Error).message];
  }
  findings.push(
    drift.length
      ? { level: 'fail', check: 'api client', detail: drift.join('; ') }
      : { level: 'ok', check: 'api client', detail: API_DIR },
  );
  const state = conversionState(ctx.paths);
  const left = (state?.screens ?? []).filter(
    (s) => !state!.converted.includes(s.key),
  );
  findings.push(
    left.length
      ? {
          level: 'ok',
          check: 'next screen',
          detail: `${left[0]!.key} (${left[0]!.title}); ${state!.converted.length} of ${state!.screens.length} converted`,
        }
      : {
          level: 'warn',
          check: 'next screen',
          detail: 'every approved screen is converted',
        },
  );
  const skills = installedSkills(root);
  for (const [skill, how] of [
    [
      'screen-builder',
      'a person runs npx nx g @graph-rag-kit/nx:init --design',
    ],
    [
      `frontend-rules-${record.framework}`,
      'a person runs npx nx g @graph-rag-kit/nx:redesign-web, which adds the framework set',
    ],
  ] as const)
    if (skills && !skills.has(skill))
      findings.push({
        level: 'warn',
        check: `skill ${skill}`,
        detail: `not installed; ${how}`,
      });
}

/**
 * Phase 7, type shapes (prompts/phase7-types.md): the screens brief names the
 * endpoints, and each repo whose inventory lacks their shapes has a clone,
 * an extractor and the snapshot's manifest.
 */
function typesPreflight(ctx: Ctx, config: Config, findings: Finding[]) {
  let shapes: ReturnType<typeof screenShapeGaps>;
  try {
    shapes = screenShapeGaps(ctx.paths);
  } catch (err) {
    findings.push({
      level: 'fail',
      check: 'screens brief',
      detail: (err as Error).message,
    });
    return;
  }
  if (!shapes) {
    findings.push({
      level: 'fail',
      check: 'screens brief',
      detail:
        'no redesign/screens/brief.json: the screens are designed first (prompts/phase7-design.md)',
    });
    return;
  }
  findings.push(
    redesignWebInstalled(ctx.paths.root)
      ? { level: 'ok', check: 'redesign app', detail: 'apps/redesign-web' }
      : {
          level: 'warn',
          check: 'redesign app',
          detail:
            'apps/redesign-web is not installed yet; a person runs npx nx g @graph-rag-kit/nx:redesign-web',
        },
  );
  findings.push(
    exists(ctx.paths.manifest(shapes.snapshot))
      ? {
          level: 'ok',
          check: `manifest ${shapes.snapshot}`,
          detail: "the brief's snapshot",
        }
      : {
          level: 'fail',
          check: `manifest ${shapes.snapshot}`,
          detail: `snapshots/${shapes.snapshot}/manifest.json is missing`,
        },
  );
  const repos = [
    ...new Set(
      shapes.gaps
        .filter((g) => g.extractor && g.repo !== '?')
        .map((g) => g.repo),
    ),
  ].sort();
  for (const g of shapes.gaps.filter((x) => x.repo === '?'))
    findings.push({
      level: 'fail',
      check: `shape ${g.endpoint}`,
      detail: `${g.reason}: the screens brief names an endpoint the inventory of ${shapes.snapshot} does not have; follow prompts/phase7-design.md to fix the brief`,
    });
  if (!shapes.gaps.length)
    findings.push({
      level: 'ok',
      check: 'shapes',
      detail: 'every endpoint of the screens brief has its shapes',
    });
  for (const id of repos) {
    const repo = config.repos.find((r) => r.id === id);
    if (!repo) {
      findings.push({
        level: 'fail',
        check: `repo ${id}`,
        detail: 'not in capabilities.config.yaml',
      });
      continue;
    }
    const dir = checkoutPath(ctx.paths, repo);
    findings.push(
      exists(join(dir, '.git'))
        ? { level: 'ok', check: `repo ${id}`, detail: dir }
        : {
            level: 'fail',
            check: `repo ${id}`,
            detail: `no clone at ${dir}; run npx --no kit-tools clone-sources`,
          },
    );
    findings.push(
      repo.extractor
        ? { level: 'ok', check: `extractor ${id}`, detail: repo.extractor }
        : {
            level: 'fail',
            check: `extractor ${id}`,
            detail: 'no extractor configured; prompt 0.2 builds one first',
          },
    );
  }
  for (const g of shapes.gaps.filter((x) => !x.extractor))
    findings.push({
      level: 'warn',
      check: `shape ${g.endpoint}`,
      detail: `${g.reason}; the mock API cannot serve it`,
    });
}

/**
 * Phase 8 (D40, D41): every snapshot from the baseline on that has a
 * ledger, its sources cloned, an extractor for each repo whose inventory
 * lacks shapes or its database and runtime sections, and the pinned
 * oasdiff and buf.
 */
function contractsPreflight(ctx: Ctx, config: Config, findings: Finding[]) {
  const labels = contractSnapshots(ctx.paths, config);
  findings.push(
    labels.length
      ? { level: 'ok', check: 'snapshots', detail: labels.join(', ') }
      : {
          level: 'fail',
          check: 'snapshots',
          detail: 'no snapshot has a ledger yet; Phases 0 to 2 come first',
        },
  );
  for (const repo of config.repos) {
    const dir = checkoutPath(ctx.paths, repo);
    findings.push(
      exists(join(dir, '.git'))
        ? { level: 'ok', check: `repo ${repo.id}`, detail: dir }
        : {
            level: 'fail',
            check: `repo ${repo.id}`,
            detail: `no clone at ${dir}; run npx --no kit-tools clone-sources`,
          },
    );
  }
  for (const label of labels)
    for (const gap of contractShapeGaps(ctx.paths, label)) {
      const repo = config.repos.find((r) => r.id === gap.repo);
      findings.push({
        level: repo?.extractor ? 'warn' : 'fail',
        check: `${gap.command === 'extract-data' ? 'data' : 'shapes'} ${gap.repo}@${label}`,
        detail: repo?.extractor
          ? `${gap.reason}; npx --no kit-tools ${gap.command} --snapshot ${label} --repo ${gap.repo} adds ${gap.command === 'extract-data' ? 'it' : 'them'} (extractor: ${repo.extractor})`
          : `${gap.reason}, and the repo has no extractor configured`,
      });
    }
  for (const tool of ['oasdiff', 'buf'] as const) {
    const problem = toolProblem(tool, ctx.env);
    findings.push(
      problem
        ? { level: 'fail', check: tool, detail: problem }
        : {
            level: 'ok',
            check: tool,
            detail: tool === 'oasdiff' ? OASDIFF_VERSION : BUF_VERSION,
          },
    );
  }
}
