// kit-tools: the deterministic half of the pipeline. Agents call these
// commands; the commands decide what passes. None of them calls a model.

import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  checkCoverageCommand,
  checkEvidenceCommand,
  checkLedgerCommand,
  checkPrCommand,
  checkVerdictsCommand,
  validateCommand,
} from './commands/checks.js';
import {
  checkDeltasCommand,
  checkMatchesCommand,
} from './commands/delta-checks.js';
import {
  changesReportCommand,
  diffCommand,
  extendTaxonomyCommand,
  markChangesCommand,
  planDeltasCommand,
} from './commands/walk.js';
import {
  ciCommand,
  cloneSourcesCommand,
  statusCommand,
} from './commands/flow.js';
import {
  gitHistoryCommand,
  linkTicketsCommand,
  pullRequestsCommand,
} from './commands/history.js';
import {
  assignEndpointIdsCommand,
  extractDataCommand,
  extractTypesCommand,
  initSnapshotCommand,
  joinCommand,
  runExtractorsCommand,
} from './commands/inventory.js';
import { jiraFetchCommand, jiraImportCommand } from './commands/jira.js';
import {
  applyTaxonomyCommand,
  compareSecondCommand,
  nextBatchCommand,
  registerIdsCommand,
  updateLedgerCommand,
} from './commands/ledger.js';
import { checkSkillsCommand, preflightCommand } from './commands/preflight.js';
import {
  checkRoadmapCommand,
  roadmapCommand,
  roadmapReportCommand,
} from './commands/roadmap.js';
import {
  chatPrCommand,
  chatScaffoldCommand,
  checkBriefCommand,
  checkChatCommand,
  checkJobsCommand,
  checkScreensBriefCommand,
  checkScreensCommand,
  designThemeCommand,
  detectConventionsCommand,
  jobInputsCommand,
  normalizeDesignCommand,
  screenInputsCommand,
  screensReportCommand,
} from './commands/redesign.js';
import {
  apiClientCommand,
  checkAcceptanceCommand,
  checkApiClientCommand,
  chatPreviewCommand,
  checkChatPreviewCommand,
  checkConversionCommand,
  checkRedesignWebCommand,
  hashFileCommand,
  redesignEnvCommand,
} from './commands/app.js';
import {
  checkContractsCommand,
  contractsCommand,
} from './commands/contracts.js';
import {
  batchReportCommand,
  checkRenderCommand,
  renderCommand,
  sampleCommand,
} from './commands/render.js';
import {
  configFromEnvCommand,
  pinSourcesCommand,
  proposePairingCommand,
} from './commands/setup.js';
import type { Command, Ctx } from './lib/command.js';
import { UserError } from './lib/io.js';
import { Paths } from './lib/paths.js';

export const COMMANDS: { group: string; commands: Command[] }[] = [
  {
    group: 'Setup',
    commands: [
      statusCommand,
      preflightCommand,
      configFromEnvCommand,
      cloneSourcesCommand,
      proposePairingCommand,
      pinSourcesCommand,
      checkSkillsCommand,
    ],
  },
  {
    group: 'Inventory (Phase 0)',
    commands: [
      runExtractorsCommand,
      assignEndpointIdsCommand,
      joinCommand,
      initSnapshotCommand,
      extractTypesCommand,
      extractDataCommand,
    ],
  },
  {
    group: 'History (Phase 0)',
    commands: [
      pullRequestsCommand,
      gitHistoryCommand,
      jiraFetchCommand,
      jiraImportCommand,
      linkTicketsCommand,
    ],
  },
  {
    group: 'Batches (Phase 1 and 2)',
    commands: [
      applyTaxonomyCommand,
      nextBatchCommand,
      compareSecondCommand,
      updateLedgerCommand,
      registerIdsCommand,
      renderCommand,
      sampleCommand,
      batchReportCommand,
    ],
  },
  {
    group: 'Phase 2 (snapshot walk)',
    commands: [
      diffCommand,
      extendTaxonomyCommand,
      planDeltasCommand,
      markChangesCommand,
      changesReportCommand,
    ],
  },
  {
    group: 'Phase 5 (roadmap)',
    commands: [roadmapCommand, roadmapReportCommand],
  },
  {
    group: 'Phases 5.5 and 6 (chat design, chat panel, user jobs)',
    commands: [
      designThemeCommand,
      normalizeDesignCommand,
      detectConventionsCommand,
      chatScaffoldCommand,
      chatPrCommand,
      jobInputsCommand,
    ],
  },
  {
    group: 'Phase 7 (the first screens of the redesign, the sample app)',
    commands: [
      screenInputsCommand,
      screensReportCommand,
      redesignEnvCommand,
      apiClientCommand,
      chatPreviewCommand,
      hashFileCommand,
    ],
  },
  {
    group: 'Phase 8 (the API contract per snapshot)',
    commands: [contractsCommand],
  },
  {
    group: 'Checks',
    commands: [
      validateCommand,
      checkEvidenceCommand,
      checkVerdictsCommand,
      checkLedgerCommand,
      checkRenderCommand,
      checkCoverageCommand,
      checkMatchesCommand,
      checkDeltasCommand,
      checkRoadmapCommand,
      checkBriefCommand,
      checkRedesignWebCommand,
      checkApiClientCommand,
      checkChatPreviewCommand,
      checkConversionCommand,
      checkAcceptanceCommand,
      checkContractsCommand,
      checkChatCommand,
      checkJobsCommand,
      checkScreensCommand,
      checkScreensBriefCommand,
      checkPrCommand,
      ciCommand,
    ],
  },
];

const byName = new Map(
  COMMANDS.flatMap((g) => g.commands).map((c) => [c.name, c]),
);

function help(): string {
  const lines = [
    'kit-tools <command> [options]   (run from the capabilities repo, or pass --root <path>)',
    '',
  ];
  for (const g of COMMANDS) {
    lines.push(`${g.group}:`);
    for (const c of g.commands)
      lines.push(`  ${c.name.padEnd(20)} ${c.summary}`);
    lines.push('');
  }
  lines.push("kit-tools <command> --help shows that command's options.");
  return lines.join('\n');
}

export async function main(
  argv: string[],
  env = process.env,
  io = { out: console.log, err: console.error },
): Promise<number> {
  const [name, ...rest] = argv;
  if (!name || name === 'help' || name === '--help') {
    io.out(help());
    return name ? 0 : 2;
  }
  const command = byName.get(name);
  if (!command) {
    io.err(`unknown command "${name}"\n\n${help()}`);
    return 2;
  }
  if (rest.includes('--help')) {
    io.out(`kit-tools ${command.name} ${command.usage}\n\n${command.summary}`);
    return 0;
  }
  try {
    const { values } = parseArgs({
      args: rest,
      options: { root: { type: 'string' }, ...(command.options ?? {}) },
      allowPositionals: false,
      strict: true,
    });
    const ctx: Ctx = {
      paths: new Paths(
        resolve(typeof values.root === 'string' ? values.root : '.'),
      ),
      opts: values,
      env,
      out: io.out,
      err: io.err,
    };
    return await command.run(ctx);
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
    (code) => process.exit(code),
    (err) => {
      console.error(err);
      process.exit(1);
    },
  );
}
