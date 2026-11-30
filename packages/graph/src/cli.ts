// kit-graph: Phase 3 (load the graph), Phase 4 (serve it over MCP, triage,
// and evaluate triage against Jira history), Phase 5 (gap signals) and the
// Phase 5.5 Stitch runner. Bundled into one file with no dependencies to
// install; it ships as the kit-graph command of @graph-rag-kit/nx.

import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs, parseEnv, type ParseArgsOptionsConfig } from 'node:util';
import {
  type Changelog,
  companyTokensPath,
  exists,
  loadableSnapshots,
  loadConfig,
  loadOptional,
  loadTaxonomy,
  Paths,
  toYaml,
  UserError,
  writeText,
} from '@graph-rag-kit/tools/lib';
import {
  authFromEnv,
  createVerifier,
  discoverKeys,
  type Principal,
} from './auth.js';
import type { EmbedText } from './build.js';
import { evalContexts, evalJudge, evalPlan, evalScore } from './eval.js';
import { writeGaps } from './gaps.js';
import { loadJudgeSkill } from './judge.js';
import { loadGraph } from './load.js';
import { Neo4jStore, neo4jSettingsFromEnv } from './neo4j-store.js';
import { loadProjection, projectionPath } from './projection.js';
import {
  type ChatModel,
  chatFromEnv,
  type EmbeddingProvider,
  embeddingFromEnv,
} from './providers.js';
import { type Audience, Retriever } from './retrieve.js';
import {
  createHttpServer,
  originsFromEnv,
  reportSinkFromEnv,
  type ServeDeps,
  serveStdio,
} from './server.js';
import type { GraphStore } from './store.js';
import { runStitch, type StitchApi, stitchFromEnv } from './stitch.js';

export const KIT_GRAPH_VERSION = '0.0.1';

/** What tests inject instead of real services. */
export interface Deps {
  store?: GraphStore;
  embedder?: EmbeddingProvider;
  chat?: ChatModel | null;
  fetch?: typeof fetch;
  stitch?: StitchApi;
  sleep?: (ms: number) => Promise<void>;
}

interface Ctx {
  paths: Paths;
  opts: Record<string, string | boolean | undefined>;
  env: NodeJS.ProcessEnv;
  out: (line: string) => void;
  err: (line: string) => void;
  deps: Deps;
}

interface Command {
  name: string;
  summary: string;
  usage: string;
  options?: ParseArgsOptionsConfig;
  run(ctx: Ctx): Promise<number>;
}

const str = (ctx: Ctx, k: string) =>
  typeof ctx.opts[k] === 'string' ? (ctx.opts[k] as string) : undefined;

export function storeFromEnv(env: NodeJS.ProcessEnv): GraphStore {
  const kind = env.GRAPH_STORE?.trim() || 'neo4j';
  if (kind !== 'neo4j')
    throw new UserError(
      `GRAPH_STORE "${kind}" is not supported; neo4j is the only adapter (see the README roadmap)`,
    );
  return new Neo4jStore(neo4jSettingsFromEnv(env));
}

const store = (ctx: Ctx) => ctx.deps.store ?? storeFromEnv(ctx.env);
const embedder = (ctx: Ctx) =>
  ctx.deps.embedder ?? embeddingFromEnv(ctx.env, ctx.deps.fetch);
const chat = (ctx: Ctx) =>
  ctx.deps.chat !== undefined
    ? ctx.deps.chat
    : chatFromEnv(ctx.env, ctx.deps.fetch);

function audienceOf(ctx: Ctx): Audience {
  const a = str(ctx, 'audience') ?? ctx.env.CHAT_AUDIENCE ?? 'internal';
  if (a !== 'internal' && a !== 'client')
    throw new UserError(
      '--audience (or CHAT_AUDIENCE) must be internal or client',
    );
  return a;
}

function embedTextOf(ctx: Ctx): EmbedText {
  const t = str(ctx, 'embed-text') ?? ctx.env.EMBEDDING_TEXT ?? 'summary';
  if (t !== 'summary' && t !== 'gherkin')
    throw new UserError(
      '--embed-text (or EMBEDDING_TEXT) must be summary or gherkin',
    );
  return t;
}

async function withStore<T>(ctx: Ctx, fn: (s: GraphStore) => Promise<T>) {
  const s = store(ctx);
  try {
    return await fn(s);
  } finally {
    if (!ctx.deps.store) await s.close();
  }
}

const minScore = (ctx: Ctx) =>
  ctx.env.TRIAGE_MIN_SCORE ? Number(ctx.env.TRIAGE_MIN_SCORE) : undefined;

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

const ping: Command = {
  name: 'ping',
  summary:
    'Check the graph store, the embedding model and the triage model are configured and reachable',
  usage:
    '[--json] [--embed]   --embed also sends one text to the embedding model',
  options: { json: { type: 'boolean' }, embed: { type: 'boolean' } },
  async run(ctx) {
    const findings: {
      level: 'ok' | 'warn' | 'fail';
      check: string;
      detail: string;
    }[] = [];
    try {
      const s = store(ctx);
      try {
        const detail =
          s instanceof Neo4jStore ? await s.ping() : `${s.name} (injected)`;
        findings.push({ level: 'ok', check: 'graph store', detail });
      } finally {
        if (!ctx.deps.store) await s.close();
      }
    } catch (err) {
      findings.push({
        level: 'fail',
        check: 'graph store',
        detail: (err as Error).message,
      });
    }
    try {
      const e = embedder(ctx);
      if (ctx.opts.embed) {
        const [v] = await e.embed(['ping']);
        findings.push({
          level: 'ok',
          check: 'embedding model',
          detail: `${e.id}, ${v.length} dimensions`,
        });
      } else
        findings.push({ level: 'ok', check: 'embedding model', detail: e.id });
    } catch (err) {
      findings.push({
        level: 'fail',
        check: 'embedding model',
        detail: (err as Error).message,
      });
    }
    try {
      const c = chat(ctx);
      findings.push(
        c
          ? { level: 'ok', check: 'triage model', detail: c.id }
          : {
              level: 'warn',
              check: 'triage model',
              detail:
                'LLM_PROVIDER not set: the triage service and eval-judge are off; agents can still judge through MCP',
            },
      );
    } catch (err) {
      findings.push({
        level: 'fail',
        check: 'triage model',
        detail: (err as Error).message,
      });
    }
    if (ctx.opts.json) ctx.out(JSON.stringify(findings, null, 2));
    else
      for (const f of findings)
        ctx.out(
          `${{ ok: 'ok  ', warn: 'warn', fail: 'FAIL' }[f.level]}  ${f.check}: ${f.detail}`,
        );
    return findings.some((f) => f.level === 'fail') ? 1 : 0;
  },
};

const load: Command = {
  name: 'load',
  summary:
    'Load the capabilities repo into the graph store: changed units only, then embed new text; writes graph/loaded.json',
  usage:
    '[--force] [--embed-text summary|gherkin] [--projection client]   env: GRAPH_STORE, NEO4J_*, EMBEDDING_*',
  options: {
    force: { type: 'boolean' },
    'embed-text': { type: 'string' },
    projection: { type: 'string' },
  },
  async run(ctx) {
    const config = loadConfig(ctx.paths);
    const projection = str(ctx, 'projection');
    if (projection && projection !== 'client')
      throw new UserError('--projection takes only "client"');
    if (!loadableSnapshots(ctx.paths, config).length)
      throw new UserError(
        'no snapshot has a manifest, taxonomy and ledger yet; finish Phase 1 first',
      );
    const e = embedder(ctx);
    const result = await withStore(ctx, (s) =>
      loadGraph(ctx.paths, config, {
        store: s,
        embedder: e,
        embedText: embedTextOf(ctx),
        projection: projection ? loadProjection(ctx.paths) : null,
        force: !!ctx.opts.force,
        log: ctx.out,
      }),
    );
    for (const w of result.warnings) ctx.err(`warning: ${w}`);
    ctx.out(
      `load: ${result.replaced.length} units loaded, ${result.skipped.length} unchanged, ` +
        `${result.removed.length} removed, ${result.embedded} texts embedded; ` +
        Object.entries(result.loaded.counts)
          .map(([k, v]) => `${v} ${k}`)
          .join(', '),
    );
    return 0;
  },
};

const serve: Command = {
  name: 'serve',
  summary:
    'Serve the MCP tools: --stdio for a local agent, --http (OIDC) when hosted; HTTP also serves POST /triage and GET /screen for the chat panel',
  usage:
    '--stdio | --http [--port 8080] [--audience internal|client] [--tenant <id> (stdio client only)]   env: CHAT_AUDIENCE, CHAT_ALLOWED_ORIGINS, OIDC_*, LLM_*',
  options: {
    stdio: { type: 'boolean' },
    http: { type: 'boolean' },
    port: { type: 'string' },
    audience: { type: 'string' },
    tenant: { type: 'string' },
  },
  async run(ctx) {
    if (!!ctx.opts.stdio === !!ctx.opts.http)
      throw new UserError('give exactly one of --stdio and --http');
    const audience = audienceOf(ctx);
    const c = chat(ctx);
    const deps: ServeDeps = {
      audience,
      store: store(ctx),
      embedder: embedder(ctx),
      projection: audience === 'client' ? loadProjectionFor(ctx) : null,
      chat: c,
      skill: c ? loadJudgeSkill(ctx.env) : null,
      reportSink: reportSinkFromEnv(ctx.env, ctx.deps.fetch),
      version: KIT_GRAPH_VERSION,
      minScore: minScore(ctx),
      allowedOrigins: originsFromEnv(ctx.env),
    };
    if (ctx.opts.stdio) {
      // Local and single-user: the operator, not a model, names the tenant.
      const principal: Principal | null =
        audience === 'client'
          ? { subject: 'stdio', tenant: str(ctx, 'tenant') ?? null, roles: [] }
          : null;
      await serveStdio(deps, principal);
      ctx.err(`kit-graph: MCP on stdio, audience ${audience}`);
      return new Promise<number>(() => undefined);
    }
    if (ctx.opts.tenant)
      throw new UserError(
        '--tenant is for stdio only; over HTTP the token names the tenant',
      );
    const settings = authFromEnv(ctx.env, audience);
    const verify = createVerifier(
      settings,
      audience,
      await discoverKeys(settings.issuer, ctx.deps.fetch),
    );
    const port = Number(str(ctx, 'port') ?? ctx.env.PORT ?? 8080);
    const server = createHttpServer(deps, verify);
    await new Promise<void>((r) => server.listen(port, r));
    ctx.err(`kit-graph: listening on :${port}, audience ${audience}`);
    return new Promise<number>(() => undefined);
  },
};

/** The projection file: from the capabilities repo, or CLIENT_PROJECTION_PATH in a container. */
function loadProjectionFor(ctx: Ctx) {
  const path = ctx.env.CLIENT_PROJECTION_PATH;
  if (path)
    return loadProjection(new Paths(resolve(path, '..')), resolve(path));
  return loadProjection(ctx.paths);
}

const proposeProjection: Command = {
  name: 'propose-projection',
  summary:
    'Write client-projection.yaml for a person to decide: every capability, hidden where only one client asked for it',
  usage: '',
  async run(ctx) {
    const path = projectionPath(ctx.paths);
    if (exists(path))
      throw new UserError(
        'client-projection.yaml exists; edit it in a pull request instead',
      );
    const config = loadConfig(ctx.paths);
    const labels = loadableSnapshots(ctx.paths, config);
    const latest = labels.at(-1);
    if (!latest) throw new UserError('no snapshot is loadable yet');
    const clients = new Map<string, Set<string>>();
    for (const l of labels) {
      const c = loadOptional<Changelog>(
        ctx.paths.changelogData(l),
        'changelog',
      );
      for (const t of c?.tickets ?? [])
        for (const cap of t.capabilities)
          if (t.client)
            clients.set(cap, (clients.get(cap) ?? new Set()).add(t.client));
    }
    const caps = loadTaxonomy(ctx.paths, latest).areas.flatMap((a) =>
      a.capabilities.map((c) => `${a.slug}.${c.slug}`),
    );
    const projection = {
      statuses: ['intended', 'observed'],
      capabilities: caps.map((capability) => {
        const who = [...(clients.get(capability) ?? [])].sort();
        return who.length === 1
          ? {
              capability,
              tenants: [] as string[],
              note: `Only one client asked for this (${who[0]}): list that tenant's id, or set "all" if it is for everyone`,
            }
          : {
              capability,
              tenants: 'all' as const,
              note: who.length
                ? `Asked for by ${who.length} clients`
                : 'No ticket names a client',
            };
      }),
    };
    writeText(
      path,
      `# What clients may see in client mode (D29). Default deny: a capability not\n` +
        `# listed is invisible. tenants: "all", or the tenant ids (the token's\n` +
        `# ${ctx.env.OIDC_TENANT_CLAIM || 'tenant'} claim) that may see it; [] hides it.\n` +
        `# statuses: drop "observed" to show only behaviour a ticket stated.\n` +
        `# Proposed by kit-graph propose-projection; a person decides every line.\n` +
        toYaml(projection),
    );
    ctx.out(
      `propose-projection: ${caps.length} capabilities, ${projection.capabilities.filter((c) => c.tenants !== 'all').length} hidden until a person decides`,
    );
    return 0;
  },
};

const evalPlanCmd: Command = {
  name: 'eval-plan',
  summary:
    'Choose the tickets to evaluate triage on, with the snapshot and expected outcome of each: triage/eval/plan.json',
  usage: '',
  async run(ctx) {
    const plan = evalPlan(ctx.paths, loadConfig(ctx.paths));
    ctx.out(
      `eval-plan: ${plan.cases.length} cases (${plan.cases.filter((c) => c.label_source === 'hand').length} hand-labelled), ${plan.skipped.length} tickets skipped`,
    );
    return 0;
  },
};

const evalContextCmd: Command = {
  name: 'eval-context',
  summary:
    'Retrieve the triage context of every case, as of its snapshot and without its own scenarios: triage/eval/context/',
  usage: '   env: GRAPH_STORE, NEO4J_*, EMBEDDING_*',
  async run(ctx) {
    const e = embedder(ctx);
    const n = await withStore(ctx, (s) =>
      evalContexts(
        ctx.paths,
        new Retriever({
          store: s,
          embedder: e,
          audience: 'internal',
          minScore: minScore(ctx),
        }),
      ),
    );
    ctx.out(`eval-context: ${n} contexts written`);
    return 0;
  },
};

const evalJudgeCmd: Command = {
  name: 'eval-judge',
  summary:
    'Judge every case that has no judgement yet with the configured model (LLM_*): triage/eval/judgements/',
  usage: '[--force]',
  options: { force: { type: 'boolean' } },
  async run(ctx) {
    const c = chat(ctx);
    if (!c)
      throw new UserError(
        'LLM_PROVIDER is not set; set it, or have the triage-judge role write the judgements (prompts/phase4-triage-eval.md)',
      );
    const n = await evalJudge(
      ctx.paths,
      c,
      loadJudgeSkill(ctx.env, ctx.paths.root),
      {
        force: !!ctx.opts.force,
        log: ctx.out,
      },
    );
    ctx.out(`eval-judge: ${n} judgements written by ${c.id}`);
    return 0;
  },
};

const evalScoreCmd: Command = {
  name: 'eval-score',
  summary:
    'Decide each case from its context and judgement, and score against the labels: triage/eval/report.json and report.md',
  usage: '',
  async run(ctx) {
    const r = evalScore(ctx.paths);
    const pct = r.accuracy == null ? 'n/a' : `${Math.round(r.accuracy * 100)}%`;
    ctx.out(
      `eval-score: ${r.scored} of ${r.cases} scored, accuracy ${pct}, ${r.results.filter((x) => !x.agree).length} disagreements, ${r.missing.length} missing`,
    );
    return 0;
  },
};

function score(ctx: Ctx, opt: string, env: string): number | undefined {
  const raw = str(ctx, opt) ?? ctx.env[env];
  if (raw == null || raw === '') return undefined;
  const n = Number(raw);
  if (!(n >= 0 && n <= 1))
    throw new UserError(`--${opt} (or ${env}) must be a number from 0 to 1`);
  return n;
}

const gaps: Command = {
  name: 'gaps',
  summary:
    'Phase 5: compute the gap signals from the graph (repeated asks, declined and parked tickets, asymmetry, single-client capabilities, orphans, duplicates): roadmap/signals.json',
  usage:
    '[--snapshot <label>] [--match-score 0.75] [--duplicate-score 0.92]   env: GRAPH_STORE, NEO4J_*, GAP_MATCH_SCORE, GAP_DUPLICATE_SCORE',
  options: {
    snapshot: { type: 'string' },
    'match-score': { type: 'string' },
    'duplicate-score': { type: 'string' },
  },
  async run(ctx) {
    const signals = await withStore(ctx, (s) =>
      writeGaps(s, ctx.paths, {
        snapshot: str(ctx, 'snapshot'),
        matchScore: score(ctx, 'match-score', 'GAP_MATCH_SCORE'),
        duplicateScore: score(ctx, 'duplicate-score', 'GAP_DUPLICATE_SCORE'),
      }),
    );
    const counts = new Map<string, number>();
    for (const x of signals.signals)
      counts.set(x.kind, (counts.get(x.kind) ?? 0) + 1);
    ctx.out(
      `gaps: ${signals.signals.length} signals at ${signals.snapshot}` +
        (counts.size
          ? ` (${[...counts].map(([k, n]) => `${n} ${k.replace('_', ' ')}`).join(', ')})`
          : '') +
        `; ${signals.kept.length} endpoints kept off the retire list`,
    );
    if (!signals.settings.traffic)
      ctx.err(
        'warning: no inputs/traffic.json; orphans say their traffic was not checked',
      );
    return 0;
  },
};

const seconds = (ctx: Ctx, opt: string, env: string, fallback: number) => {
  const raw = str(ctx, opt) ?? ctx.env[env];
  if (raw === undefined || raw === '') return fallback * 1000;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0)
    throw new UserError(`--${opt} (or ${env}) must be a number of seconds`);
  return n * 1000;
};

const stitchCmd: Command = {
  name: 'stitch',
  summary:
    'Phases 5.5 and 7: generate each screen of a design brief in Google Stitch, with polling and retries; resumes from redesign/<subject>/stitch.json',
  usage:
    '[--subject chat|screens] [--screens a,b] [--model GEMINI_3_PRO] [--max-wait 1200] [--call-timeout 300] [--poll 30] (seconds)   env: STITCH_API_KEY (or STITCH_ACCESS_TOKEN and GOOGLE_CLOUD_PROJECT), STITCH_MODEL, STITCH_MAX_WAIT',
  options: {
    subject: { type: 'string' },
    screens: { type: 'string' },
    model: { type: 'string' },
    'max-wait': { type: 'string' },
    'call-timeout': { type: 'string' },
    poll: { type: 'string' },
  },
  async run(ctx) {
    const api =
      ctx.deps.stitch ?? (await stitchFromEnv(ctx.env, ctx.deps.fetch));
    try {
      const r = await runStitch(ctx.paths, api, {
        subject: str(ctx, 'subject') ?? 'chat',
        companyTokens: companyTokensPath(ctx.paths, ctx.env),
        only: str(ctx, 'screens')
          ?.split(',')
          .map((x) => x.trim())
          .filter(Boolean),
        model: str(ctx, 'model') ?? (ctx.env.STITCH_MODEL?.trim() || undefined),
        maxWaitMs: seconds(ctx, 'max-wait', 'STITCH_MAX_WAIT', 1200),
        callTimeoutMs: seconds(ctx, 'call-timeout', 'STITCH_CALL_TIMEOUT', 300),
        pollMs: seconds(ctx, 'poll', 'STITCH_POLL', 30),
        retries: 3,
        backoffMs: 30_000,
        sleep: ctx.deps.sleep,
        log: ctx.err,
      });
      ctx.out(
        `stitch: ${r.done.length} generated, ${r.skipped.length} already done or exported, ${r.failed.length} failed${r.failed.length ? ` (${r.failed.join(', ')})` : ''}${r.stopped ? `; stopped: ${r.stopped}` : ''}`,
      );
      return r.failed.length || r.stopped ? 1 : 0;
    } finally {
      if (!ctx.deps.stitch) await api.close();
    }
  },
};

export const COMMANDS: Command[] = [
  ping,
  load,
  serve,
  proposeProjection,
  evalPlanCmd,
  evalContextCmd,
  evalJudgeCmd,
  evalScoreCmd,
  gaps,
  stitchCmd,
];

function help(): string {
  return [
    'kit-graph <command> [options]   (run from the capabilities repo, or pass --root <path>; --env-file .env reads settings)',
    '',
    ...COMMANDS.map((c) => `  ${c.name.padEnd(20)} ${c.summary}`),
    '',
    "kit-graph <command> --help shows that command's options.",
  ].join('\n');
}

export async function main(
  argv: string[],
  env: NodeJS.ProcessEnv = process.env,
  io = { out: console.log, err: console.error },
  deps: Deps = {},
): Promise<number> {
  const [name, ...rest] = argv;
  if (!name || name === 'help' || name === '--help') {
    io.out(help());
    return name ? 0 : 2;
  }
  const command = COMMANDS.find((c) => c.name === name);
  if (!command) {
    io.err(`unknown command "${name}"\n\n${help()}`);
    return 2;
  }
  if (rest.includes('--help')) {
    io.out(`kit-graph ${command.name} ${command.usage}\n\n${command.summary}`);
    return 0;
  }
  try {
    const { values } = parseArgs({
      args: rest,
      options: {
        root: { type: 'string' },
        'env-file': { type: 'string' },
        ...(command.options ?? {}),
      },
      allowPositionals: false,
      strict: true,
    });
    const root = resolve(typeof values.root === 'string' ? values.root : '.');
    // --env-file: settings from a .env file; the process environment wins.
    const envFile = values['env-file'];
    if (typeof envFile === 'string') {
      let text: string;
      try {
        text = readFileSync(resolve(root, envFile), 'utf8');
      } catch {
        throw new UserError(`--env-file ${envFile} cannot be read`);
      }
      env = { ...parseEnv(text), ...env };
    }
    return await command.run({
      paths: new Paths(root),
      opts: values as Ctx['opts'],
      env,
      out: io.out,
      err: io.err,
      deps,
    });
  } catch (err) {
    if (
      err instanceof UserError ||
      (err as { code?: string }).code?.startsWith('ERR_PARSE_ARGS')
    ) {
      io.err(`${command.name}: ${(err as Error).message}`);
      return 1;
    }
    throw err;
  }
}

// npm links a package's bin as a symlink; Node runs the real file, so compare
// real paths.
const invokedDirectly =
  !!process.argv[1] &&
  (() => {
    try {
      return (
        import.meta.url ===
        pathToFileURL(realpathSync(resolve(process.argv[1]))).href
      );
    } catch {
      return false;
    }
  })();
if (invokedDirectly) {
  main(process.argv.slice(2)).then(
    (code) => {
      // serve never resolves; every other command exits with its code.
      process.exit(code);
    },
    (err) => {
      console.error(err);
      process.exit(1);
    },
  );
}
