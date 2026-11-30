// Phase 5 commands: check the gap-analyst role's proposals, write them into
// the roadmap with permanent ids, and print the roadmap for a pull request.
// The signals themselves come from the graph (kit-graph gaps).

import { type Command, report } from '../lib/command.js';
import {
  applyRoadmap,
  checkProposals,
  roadmapMarkdown,
} from '../lib/roadmap.js';

export const checkRoadmapCommand: Command = {
  name: 'check-roadmap',
  summary:
    'Check roadmap/proposals.json against the signals: cited evidence, quotes in Jira and scenarios, type rules, every signal accounted for',
  usage: '',
  run: (ctx) => report(ctx, 'check-roadmap', checkProposals(ctx.paths)),
};

export const roadmapCommand: Command = {
  name: 'roadmap',
  summary:
    'Write roadmap/roadmap.json from checked proposals: permanent ids, decisions kept, a decision on changed evidence back to pending',
  usage: '',
  run(ctx) {
    const { roadmap, added, reset, withdrawn } = applyRoadmap(ctx.paths);
    const current = roadmap.items.filter((i) => i.status === 'proposed');
    ctx.out(
      `roadmap: ${current.length} items (${added.length} new${added.length ? `: ${added.join(', ')}` : ''}), ` +
        `${reset.length} decisions reset by changed evidence${reset.length ? ` (${reset.join(', ')})` : ''}, ` +
        `${withdrawn.length} withdrawn`,
    );
    return 0;
  },
};

export const roadmapReportCommand: Command = {
  name: 'roadmap-report',
  summary: 'Print the roadmap as Markdown, for the pull request description',
  usage: '',
  run(ctx) {
    ctx.out(roadmapMarkdown(ctx.paths));
    return 0;
  },
};
