// Phases 5.5 and 6: the theme, the design brief's check, normalize-design,
// the frontend's conventions, the chat panel's checks and draft pull
// request, and the user jobs' inputs and checks.

import { readFileSync } from 'node:fs';
import {
  type Command,
  type Ctx,
  flag,
  report,
  required,
  str,
} from '../lib/command.js';
import {
  checkChat,
  chatPr,
  chatScaffold,
  chatTarget,
  targetCommit,
} from '../lib/chat.js';
import { checkoutPath, loadConfig, repoById } from '../lib/config.js';
import { detectConventions } from '../lib/conventions.js';
import {
  briefKeys,
  checkBrief,
  chatRepo,
  designSubject,
  latestSnapshot,
  loadTokens,
  normalizeDrift,
  normalizeSubject,
  subjectsWithBriefs,
  themeDrift,
  themeFiles,
} from '../lib/design.js';
import { git } from '../lib/git.js';
import { exists, toJson, UserError, writeJson, writeText } from '../lib/io.js';
import { checkJobs, jobInputs } from '../lib/jobs.js';
import {
  checkScreens,
  checkScreensBrief,
  screenInputs,
  screensMarkdown,
  screensState,
} from '../lib/screens.js';
import { loadOptional } from '../lib/snapshot.js';
import type { Conventions } from '../lib/types.js';

export const designThemeCommand: Command = {
  name: 'design-theme',
  summary:
    'Write redesign/theme.css (Tailwind v4 @theme, light and dark) and redesign/DESIGN.md from the tokens',
  usage:
    '[--check]   env: DESIGN_TOKENS_PATH (default inputs/design/tokens.json)',
  options: { check: { type: 'boolean' } },
  run(ctx) {
    if (flag(ctx, 'check'))
      return report(ctx, 'design-theme', themeDrift(ctx.paths, ctx.env));
    const tokens = loadTokens(ctx.paths, ctx.env);
    if (!tokens)
      throw new UserError(
        'no tokens: add inputs/design/tokens.json (DTCG), or run kit-tools normalize-design on the first designs to take provisional tokens from them',
      );
    const files = themeFiles(tokens);
    writeText(ctx.paths.theme, files.theme);
    writeText(ctx.paths.designMd, files.md);
    ctx.out(
      `wrote redesign/theme.css and redesign/DESIGN.md from ${tokens.path}: ${tokens.set.tokens.length} tokens${tokens.provisional ? ' (PROVISIONAL)' : ''}${tokens.set.skipped.length ? `; not converted: ${tokens.set.skipped.join(', ')}` : ''}`,
    );
    return 0;
  },
};

export const checkBriefCommand: Command = {
  name: 'check-brief',
  summary:
    'Check the design brief: every chat state and triage outcome covered, real answer fields, quotes found, nothing internal shown to clients',
  usage: '',
  run: (ctx) => report(ctx, 'check-brief', checkBrief(ctx.paths)),
};

/** The subjects to normalize: --subject, else every subject with a brief. */
const subjectsOf = (ctx: Ctx) => {
  const one = str(ctx, 'subject');
  if (one) return [designSubject(one)];
  const all = subjectsWithBriefs(ctx.paths);
  if (!all.length)
    throw new UserError(
      'no design brief yet (redesign/chat/brief.json or redesign/screens/brief.json)',
    );
  return all;
};

export const normalizeDesignCommand: Command = {
  name: 'normalize-design',
  summary:
    "Turn each design's HTML into the v4 theme: values mapped onto tokens (failing on any that are not), CDN and config scripts removed",
  usage:
    '[--subject chat|screens] [--check]   default: every subject with a brief',
  options: { subject: { type: 'string' }, check: { type: 'boolean' } },
  run(ctx) {
    const subjects = subjectsOf(ctx);
    if (flag(ctx, 'check'))
      return report(
        ctx,
        'normalize-design',
        subjects.flatMap((subject) =>
          normalizeDrift(
            ctx.paths,
            ctx.env,
            subject,
            briefKeys(ctx.paths, subject),
          ),
        ),
      );
    const problems: string[] = [];
    let count = 0;
    for (const subject of subjects) {
      const { results, missing, provisionalWritten } = normalizeSubject(
        ctx.paths,
        ctx.env,
        subject,
        briefKeys(ctx.paths, subject),
        { write: true },
      );
      if (provisionalWritten)
        ctx.out(
          'no inputs/design/tokens.json: wrote PROVISIONAL tokens from the designs to redesign/tokens.provisional.json; run kit-tools design-theme next',
        );
      for (const r of results) {
        const n = r.record;
        ctx.out(
          `${subject}/${n.screen} (${n.source}): ${n.classes.length} classes renamed, ${n.dropped.length} dropped, ${n.arbitrary.length} arbitrary values left for the conversion`,
        );
        for (const u of n.unmapped)
          problems.push(
            `${subject}/${n.screen}: ${u.what} (${u.value}) maps onto no token`,
          );
      }
      count += results.length;
      for (const m of missing)
        problems.push(
          `${subject}/${m}: no design yet (run kit-graph stitch${subject === 'chat' ? '' : ` --subject ${subject}`}, or export it from Claude Design into redesign/inputs/claude-design/${m}/)`,
        );
    }
    return report(
      ctx,
      'normalize-design',
      problems,
      `${count} screens normalized`,
    );
  },
};

/** Make sure a commit is in the local clone (CI clones without history). */
function ensureCommit(dir: string, commit: string) {
  try {
    git(dir, ['cat-file', '-e', `${commit}^{commit}`]);
  } catch {
    git(dir, ['fetch', '--quiet', 'origin', commit]);
  }
}

/** Problems with redesign/conventions/<repo>.json: not what detection gives at its commit. */
export function conventionsDrift(ctx: Ctx, repo: string): string[] {
  const path = ctx.paths.conventions(repo);
  const recorded = loadOptional<Conventions>(path, 'conventions');
  if (!recorded) return [];
  const config = loadConfig(ctx.paths);
  ensureCommit(
    checkoutPath(ctx.paths, repoById(config, repo)),
    recorded.commit,
  );
  const now = detectConventions(
    ctx.paths,
    repo,
    recorded.snapshot,
    recorded.commit,
  );
  return readFileSync(path, 'utf8') === toJson(now)
    ? []
    : [
        `redesign/conventions/${repo}.json differs from what detect-conventions gives at ${recorded.commit.slice(0, 12)}; never edit it by hand`,
      ];
}

export const detectConventionsCommand: Command = {
  name: 'detect-conventions',
  summary:
    "Record the existing frontend's conventions (version, state, styling, component patterns) before any chat code is written",
  usage:
    '[--repo <id>] [--ref <ref>] [--check]   default: the chat repo at chat.targetBranch',
  options: {
    repo: { type: 'string' },
    ref: { type: 'string' },
    check: { type: 'boolean' },
  },
  run(ctx) {
    const repo = str(ctx, 'repo') ?? chatRepo(ctx.paths);
    if (flag(ctx, 'check'))
      return report(ctx, 'detect-conventions', conventionsDrift(ctx, repo));
    const config = loadConfig(ctx.paths);
    const snapshot = latestSnapshot(ctx.paths);
    const ref = str(ctx, 'ref');
    let commit: string | undefined;
    if (ref)
      commit = git(checkoutPath(ctx.paths, repoById(config, repo)), [
        'rev-parse',
        '--verify',
        `${ref}^{commit}`,
      ]).trim();
    else if (config.chat?.repo === repo) commit = targetCommit(ctx.paths);
    const c = detectConventions(ctx.paths, repo, snapshot, commit);
    writeJson(ctx.paths.conventions(repo), c);
    ctx.out(
      `${repo} at ${c.commit.slice(0, 12)}: ${c.framework.name} ${c.framework.version ?? '?'}, styling ${c.styling.language ?? '?'}${c.styling.tailwind ? ` + Tailwind ${c.styling.tailwind}` : ''}, state ${c.packages.state.join(', ') || 'none'}`,
    );
    for (const r of c.rules)
      ctx.out(`  ${r.rule}: ${r.value} (${r.yes}/${r.no})`);
    for (const n of c.notes) ctx.out(`  note: ${n}`);
    return 0;
  },
};

export const chatScaffoldCommand: Command = {
  name: 'chat-scaffold',
  summary:
    "Clone the frontend at the chat target branch onto a new branch, with the kit's chat client copied in",
  usage: '[--work <new dir>]   prints the clone path',
  options: { work: { type: 'string' } },
  run(ctx) {
    const { repo } = chatTarget(ctx.paths);
    if (!exists(ctx.paths.conventions(repo)))
      throw new UserError(
        `redesign/conventions/${repo}.json not found; run kit-tools detect-conventions first`,
      );
    ctx.out(chatScaffold(ctx.paths, str(ctx, 'work')));
    return 0;
  },
};

export const checkChatCommand: Command = {
  name: 'check-chat',
  summary:
    "Check the chat panel in a scaffolded clone: only allowed files, the kit's client unchanged, no new dependencies, the app's conventions followed",
  usage: '--work <dir>',
  options: { work: { type: 'string' } },
  run: (ctx) =>
    report(ctx, 'check-chat', checkChat(ctx.paths, required(ctx, 'work'))),
};

export const chatPrCommand: Command = {
  name: 'chat-pr',
  summary:
    'Commit the checked panel, push one branch and open a draft pull request against chat.targetBranch; records redesign/chat/pull-request.json',
  usage:
    '--work <dir> --model <model the builder ran on>   env: KIT_GH (gh by default)',
  options: { work: { type: 'string' }, model: { type: 'string' } },
  run(ctx) {
    const pr = chatPr(
      ctx.paths,
      ctx.env,
      required(ctx, 'work'),
      required(ctx, 'model'),
    );
    ctx.out(
      pr.url
        ? `draft pull request: ${pr.url}`
        : `pushed ${pr.branch}; not a GitHub repo, so open the draft pull request by hand from redesign/chat/pull-request.md`,
    );
    return 0;
  },
};

export const jobInputsCommand: Command = {
  name: 'job-inputs',
  summary:
    'Write redesign/jobs/inputs.json: each capability with its roles, endpoints, screens, scenarios, tickets and clients, shaped by accepted roadmap items only',
  usage: '',
  run(ctx) {
    const inputs = jobInputs(ctx.paths);
    writeJson(ctx.paths.jobInputs, inputs);
    ctx.out(
      `${inputs.capabilities.length} capabilities for the job-analyst; ${inputs.excluded.length} left out by accepted retire items; ${inputs.roadmap.merges.length} accepted merges`,
    );
    return 0;
  },
};

export const checkJobsCommand: Command = {
  name: 'check-jobs',
  summary:
    'Check redesign/jobs/jobs.json: real capabilities and roles, scenarios in their jobs, quotes found, every capability placed or set aside',
  usage: '',
  run: (ctx) => report(ctx, 'check-jobs', checkJobs(ctx.paths)),
};

export const screenInputsCommand: Command = {
  name: 'screen-inputs',
  summary:
    'Phase 7: write redesign/screens/inputs.json: each user job with its Jira ticket volume, the clients asking and the entry points it covers, and the evidence hash a person approves',
  usage: '',
  run(ctx) {
    const inputs = screenInputs(ctx.paths);
    writeJson(ctx.paths.screenInputs, inputs);
    ctx.out(
      `${inputs.jobs.length} jobs for the screen-ranker; ${inputs.count} screens to propose; evidence ${inputs.evidence_hash}`,
    );
    return 0;
  },
};

export const checkScreensCommand: Command = {
  name: 'check-screens',
  summary:
    "Phase 7: check the screens' inputs are current, the ranking covers every job and explains going against the numbers, and a decision names real jobs",
  usage:
    "[--approved]   --approved also fails until a person's approval counts on the current evidence",
  options: { approved: { type: 'boolean' } },
  run(ctx) {
    if (!exists(ctx.paths.screenInputs))
      throw new UserError(
        'redesign/screens/inputs.json not found; run kit-tools screen-inputs',
      );
    const problems = checkScreens(ctx.paths, { current: true });
    const state = screensState(ctx.paths);
    if (flag(ctx, 'approved') && !state.approved)
      problems.push(
        `no approval of the screens counts (${state.why}); nothing is designed until a person approves them in redesign/screens/decision.json`,
      );
    return report(
      ctx,
      'check-screens',
      problems,
      state.approved ? `ok; approved: ${state.approved.join(', ')}` : undefined,
    );
  },
};

export const screensReportCommand: Command = {
  name: 'screens-report',
  summary:
    'Phase 7: print the ranking as Markdown, with the evidence hash and a decision to copy, for the pull request and the person approving',
  usage: '',
  run(ctx) {
    ctx.out(screensMarkdown(ctx.paths));
    return 0;
  },
};

export const checkScreensBriefCommand: Command = {
  name: 'check-screens-brief',
  summary:
    "Phase 7: check the screens' design brief: only screens a person approved, each calling its job's endpoints, every quote found",
  usage: '',
  run: (ctx) =>
    report(ctx, 'check-screens-brief', checkScreensBrief(ctx.paths)),
};

export const REDESIGN_COMMANDS = [
  designThemeCommand,
  checkBriefCommand,
  normalizeDesignCommand,
  detectConventionsCommand,
  chatScaffoldCommand,
  checkChatCommand,
  chatPrCommand,
  jobInputsCommand,
  checkJobsCommand,
  screenInputsCommand,
  checkScreensCommand,
  screensReportCommand,
  checkScreensBriefCommand,
];
