import { basename } from 'node:path';
import {
  checkoutPath,
  loadConfig,
  repoById,
  repoPath,
  snapshotRefs,
} from '../lib/config.js';
import {
  type Command,
  type Ctx,
  flag,
  list,
  required,
  str,
} from '../lib/command.js';
import { commitDate, git, resolveRef } from '../lib/git.js';
import {
  exists,
  readJson,
  UserError,
  writeJson,
  writeYaml,
} from '../lib/io.js';
import { validate } from '../lib/schemas.js';
import { loadOptional } from '../lib/snapshot.js';
import type { Config, Manifest, RepoConfig, Role } from '../lib/types.js';

const ROLES: Role[] = ['backend', 'frontend', 'database', 'shared'];

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function csv(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
}

/** Build a config from environment variables named as in the kit's .env.example. */
export function configFromEnv(env: NodeJS.ProcessEnv): Config {
  const repos: RepoConfig[] = [];
  const used = new Set<string>();
  for (let n = 1; env[`SOURCE_REPO_${n}_URL`]; n++) {
    const url = env[`SOURCE_REPO_${n}_URL`]!.trim();
    const role = (env[`SOURCE_REPO_${n}_ROLE`] ?? '').trim() as Role;
    if (!ROLES.includes(role)) {
      throw new UserError(
        `SOURCE_REPO_${n}_ROLE must be one of ${ROLES.join(', ')} (got "${role}")`,
      );
    }
    const permalink =
      env[`SOURCE_REPO_${n}_PERMALINK`]?.trim() ||
      'https://github.com/{repo}/blob/{commit}/{path}#L{start}-L{end}';
    for (const part of ['{commit}', '{path}', '{start}']) {
      if (!permalink.includes(part)) {
        throw new UserError(
          `SOURCE_REPO_${n}_PERMALINK has no ${part}: "${permalink}". In .env files an unquoted # starts a comment, ` +
            'so put the template in double quotes',
        );
      }
    }
    let id = slugify(basename(repoPath(url)));
    for (let i = 2; used.has(id); i++)
      id = `${slugify(basename(repoPath(url)))}-${i}`;
    used.add(id);
    repos.push({
      id,
      url,
      role,
      languages: csv(env[`SOURCE_REPO_${n}_LANGUAGES`]),
      frameworks: csv(env[`SOURCE_REPO_${n}_FRAMEWORKS`]),
      permalink,
      extractor: null,
    });
  }
  if (!repos.length)
    throw new UserError(
      'no source repos: set SOURCE_REPO_1_URL and SOURCE_REPO_1_ROLE',
    );

  const snapshots = csv(env.SNAPSHOTS).map((pair) => {
    const eq = pair.indexOf('=');
    const label = eq < 0 ? pair : pair.slice(0, eq);
    const ref = eq < 0 ? pair : pair.slice(eq + 1);
    if (!label || !ref)
      throw new UserError(`SNAPSHOTS entry "${pair}" is not label=ref`);
    return { label, refs: Object.fromEntries(repos.map((r) => [r.id, ref])) };
  });
  if (!snapshots.length)
    throw new UserError(
      'SNAPSHOTS is empty: list label=ref pairs, oldest first',
    );

  const chatBranch = env.CHAT_TARGET_BRANCH?.trim();
  const chatRepo = env.CHAT_FRONTEND_REPO?.trim()
    ? env.CHAT_FRONTEND_REPO.trim()
    : repos.find((r) => r.role === 'frontend')?.id;
  if (chatRepo && !repos.some((r) => r.id === chatRepo))
    throw new UserError(
      `CHAT_FRONTEND_REPO "${chatRepo}" is not a repo id; known: ${repos.map((r) => r.id).join(', ')}`,
    );

  return {
    version: 1,
    repos,
    snapshots,
    baseline: env.BASELINE_SNAPSHOT?.trim() || snapshots[0].label,
    ticketKeyPattern: env.TICKET_KEY_PATTERN?.trim() || '[A-Z][A-Z0-9]+-[0-9]+',
    jira: {
      access: (env.JIRA_ACCESS?.trim() || 'auto') as Config['jira']['access'],
      deployment: (env.JIRA_DEPLOYMENT?.trim() ||
        'cloud') as Config['jira']['deployment'],
      baseUrl: env.JIRA_BASE_URL?.trim() ?? '',
      jql: env.JIRA_JQL?.trim() ?? '',
      exportPath: env.JIRA_EXPORT_PATH?.trim() || 'inputs/jira/',
      fields: {
        acceptanceCriteria: env.JIRA_ACCEPTANCE_CRITERIA_FIELD?.trim() || null,
        client: env.JIRA_CLIENT_FIELD?.trim() || null,
      },
    },
    batchSize: Number(env.BATCH_SIZE ?? 10),
    ...(chatBranch && chatRepo
      ? { chat: { repo: chatRepo, targetBranch: chatBranch } }
      : {}),
  };
}

const CONFIG_HEADER = `# Capabilities repo configuration. Generated from .env by config-from-env;
# edit freely afterwards. Schema: schemas/config.schema.json
#
# snapshots: oldest first. refs names the branch, tag or commit per repo id.
# A repo left out of a snapshot keeps its ref from the previous snapshot.
`;

export const configFromEnvCommand: Command = {
  name: 'config-from-env',
  summary: 'Write capabilities.config.yaml from environment variables (.env)',
  usage: '[--env-file .env] [--force]',
  options: { 'env-file': { type: 'string' }, force: { type: 'boolean' } },
  run(ctx) {
    const envFile = str(ctx, 'env-file');
    if (envFile) process.loadEnvFile(envFile);
    if (exists(ctx.paths.config) && !flag(ctx, 'force')) {
      throw new UserError(
        `${ctx.paths.config} exists; pass --force to replace it`,
      );
    }
    const config = configFromEnv(envFile ? process.env : ctx.env);
    const problems = validate('config', config);
    if (problems.length)
      throw new UserError(
        `config from environment is invalid:\n  ${problems.join('\n  ')}`,
      );
    writeYaml(ctx.paths.config, config, CONFIG_HEADER);
    ctx.out(
      `wrote capabilities.config.yaml: ${config.repos.length} repos, ${config.snapshots.length} snapshots`,
    );
    return 0;
  },
};

function assertClean(dir: string, id: string) {
  const status = git(dir, ['status', '--porcelain']).trim();
  if (status)
    throw new UserError(
      `${id} checkout at ${dir} has local changes; it must stay untouched`,
    );
}

/**
 * Check out every repo of a snapshot at its pinned commit. Without a manifest,
 * resolve the refs and write one; with a manifest, use its commits exactly.
 */
export function pinSources(
  ctx: Ctx,
  snapshot: string,
  opts: { fetch: boolean },
): Manifest {
  const config = loadConfig(ctx.paths);
  const existing = loadOptional<Manifest>(
    ctx.paths.manifest(snapshot),
    'manifest',
  );
  const refs = snapshotRefs(config, snapshot);
  const manifest: Manifest = existing ?? {
    snapshot,
    repos: {},
    kit: { commit: null, tag: null },
  };

  for (const [id, ref] of Object.entries(refs)) {
    const repo = repoById(config, id);
    const dir = checkoutPath(ctx.paths, repo);
    if (!exists(dir))
      throw new UserError(
        `${id}: no clone at ${dir}; clone ${repo.url} there or set "checkout"`,
      );
    assertClean(dir, id);
    if (opts.fetch) git(dir, ['fetch', '--quiet', '--tags', 'origin']);
    const commit = existing?.repos[id]?.commit ?? resolveRef(dir, ref);
    git(dir, ['checkout', '--quiet', '--detach', commit]);
    const head = git(dir, ['rev-parse', 'HEAD']).trim();
    if (head !== commit)
      throw new UserError(`${id}: HEAD is ${head}, expected ${commit}`);
    manifest.repos[id] = {
      ...manifest.repos[id],
      url: repo.url,
      role: repo.role,
      ref,
      commit,
    };
    ctx.out(`${id}: ${ref} at ${commit}${existing ? ' (from manifest)' : ''}`);
  }
  if (!existing) {
    const kitLock = `${ctx.paths.root}/kit.lock`;
    if (exists(kitLock)) {
      const lock = readJson<{ commit?: string | null; tag?: string | null }>(
        kitLock,
      );
      manifest.kit = { commit: lock.commit ?? null, tag: lock.tag ?? null };
    }
    writeJson(ctx.paths.manifest(snapshot), manifest);
    ctx.out(`wrote snapshots/${snapshot}/manifest.json`);
  }
  return manifest;
}

export const pinSourcesCommand: Command = {
  name: 'pin-sources',
  summary:
    'Check out every source repo at the snapshot commit (writes manifest.json the first time)',
  usage: '--snapshot <label> [--no-fetch]',
  options: { snapshot: { type: 'string' }, 'no-fetch': { type: 'boolean' } },
  run(ctx) {
    pinSources(ctx, required(ctx, 'snapshot'), {
      fetch: !flag(ctx, 'no-fetch'),
    });
    return 0;
  },
};

interface Candidate {
  ref: string;
  commit: string;
  date: string;
}

function candidates(dir: string, patterns: string[]): Candidate[] {
  const out = git(dir, [
    'for-each-ref',
    '--format=%(refname:short)%09%(objectname)%09%(*objectname)%09%(creatordate:iso-strict)',
    ...patterns,
  ]);
  return out
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [ref, obj, peeled, date] = line.split('\t');
      return { ref: ref.replace(/^origin\//, ''), commit: peeled || obj, date };
    });
}

/** For each snapshot of the lead repo, the latest candidate ref of each other repo dated on or before it. */
export function proposePairing(ctx: Ctx, lead: string, patterns: string[]) {
  const config = loadConfig(ctx.paths);
  const leadRepo = repoById(config, lead);
  const leadDir = checkoutPath(ctx.paths, leadRepo);
  const proposal = config.snapshots.map((s) => ({
    label: s.label,
    refs: { ...s.refs },
  }));
  const notes: string[] = [];
  for (const repo of config.repos) {
    if (repo.id === lead) continue;
    const dir = checkoutPath(ctx.paths, repo);
    const cands = candidates(dir, patterns).sort((a, b) =>
      a.date.localeCompare(b.date),
    );
    for (const snap of proposal) {
      const leadRef = snapshotRefs(config, snap.label)[lead];
      const leadDate = commitDate(leadDir, resolveRef(leadDir, leadRef));
      const pick = cands.filter((c) => c.date <= leadDate).at(-1);
      if (pick) {
        snap.refs[repo.id] = pick.ref;
        notes.push(
          `${snap.label}: ${repo.id} -> ${pick.ref} (${pick.date}; ${lead} ${leadRef} is ${leadDate})`,
        );
      } else {
        notes.push(
          `${snap.label}: ${repo.id} has no candidate ref dated on or before ${leadDate}`,
        );
      }
    }
  }
  return { proposal, notes };
}

export const proposePairingCommand: Command = {
  name: 'propose-pairing',
  summary:
    'Pair refs of repos that release independently, by date; writes a proposal for review',
  usage:
    '--lead <repo-id> [--refs "refs/tags/*,refs/remotes/origin/release/*"]',
  options: {
    lead: { type: 'string' },
    refs: { type: 'string', multiple: true },
  },
  run(ctx) {
    const patterns = list(ctx, 'refs');
    const { proposal, notes } = proposePairing(
      ctx,
      required(ctx, 'lead'),
      patterns.length ? patterns : ['refs/tags', 'refs/remotes/origin'],
    );
    const out = `${ctx.paths.root}/snapshots.proposed.yaml`;
    writeYaml(
      out,
      { snapshots: proposal },
      '# Proposed snapshot pairing. Check each line, then copy "snapshots" into\n# capabilities.config.yaml and delete this file.\n' +
        notes.map((n) => `#   ${n}`).join('\n'),
    );
    notes.forEach((n) => ctx.out(n));
    ctx.out('wrote snapshots.proposed.yaml');
    return 0;
  },
};
