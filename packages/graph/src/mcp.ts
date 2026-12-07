// The MCP server over the graph (Phase 4). Tools take no tenant, role or
// audience: those are fixed when the server is built, from the caller's token
// (HTTP) or the operator's command line (stdio), never from model input.

import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { type TriageJudgement, UserError } from '@graph-rag-kit/tools/lib';
import type { Principal } from './auth.js';
import type { Retriever } from './retrieve.js';
import { classify } from './triage.js';

export interface ClientReport {
  id: string;
  received_at: string;
  report: string;
  snapshot: string | null;
  tenant: string | null;
  subject: string | null;
  roles: string[];
}

/** Where client reports go for internal triage. They never touch the graph. */
export type ReportSink = (r: ClientReport) => Promise<void>;

export interface McpDeps {
  retriever: Retriever;
  principal: Principal | null;
  version: string;
  reportSink?: ReportSink;
}

type Result = { content: { type: 'text'; text: string }[]; isError?: boolean };

async function answer(fn: () => Promise<unknown>): Promise<Result> {
  try {
    return {
      content: [{ type: 'text', text: JSON.stringify(await fn(), null, 2) }],
    };
  } catch (err) {
    if (err instanceof UserError)
      return { content: [{ type: 'text', text: err.message }], isError: true };
    throw err;
  }
}

const snapshot = z
  .string()
  .optional()
  .describe('Snapshot (release) label; the latest loaded one when left out');

const judgementShape = z.object({
  report_kind: z.enum(['problem', 'request', 'question']),
  kind_quote: z.string(),
  relations: z.array(
    z.object({
      version: z.string(),
      observed: z.enum(['agrees', 'contradicts', 'none']),
      expected: z.enum(['agrees', 'contradicts', 'none']),
      report_quote: z.string(),
      scenario_quote: z.string(),
    }),
  ),
  question: z.string().nullable(),
  model: z.string(),
});

export function createMcpServer(deps: McpDeps): McpServer {
  const r = deps.retriever;
  const internal = r.audience === 'internal';
  const server = new McpServer(
    { name: 'graph-rag-kit', version: deps.version },
    {
      instructions: internal
        ? 'Capability graph of the product: capabilities, evidence-backed behaviour scenarios per release, tickets, changes and code. For a problem report or request, call triage_context, judge it with the triage-judge skill, then triage_classify.'
        : 'What the product does: capabilities and their behaviour scenarios. For a problem report, call triage_context, judge it with the triage-judge skill, then triage_classify; submit_report passes it to the support team.',
    },
  );

  server.registerTool(
    'list_capabilities',
    {
      description:
        'Every capability in a snapshot, grouped by area, with scenario counts.',
      inputSchema: { snapshot },
    },
    ({ snapshot: s }) => answer(() => r.listCapabilities(s)),
  );

  server.registerTool(
    'get_capability',
    {
      description: internal
        ? 'One capability: its scenarios, and its endpoints with screens, handler and file, and once the contracts exist (Phase 8) what each takes and returns and the database objects it uses.'
        : 'One capability and its behaviour scenarios.',
      inputSchema: {
        capability: z
          .string()
          .describe('Capability key, "<area>.<capability>"'),
        snapshot,
      },
    },
    ({ capability, snapshot: s }) =>
      answer(() => r.getCapability(capability, s)),
  );

  server.registerTool(
    'search_scenarios',
    {
      description:
        'Behaviour scenarios closest to a text (hybrid vector and full-text search), in one snapshot.',
      inputSchema: {
        query: z.string().min(1),
        snapshot,
        limit: z.number().int().min(1).max(50).optional(),
      },
    },
    ({ query, snapshot: s, limit }) =>
      answer(async () => {
        const res = await r.searchScenarios(query, { snapshot: s, limit });
        return {
          snapshot: res.snapshot,
          hits: res.hits.map(({ node: _node, ...h }) => h),
        };
      }),
  );

  server.registerTool(
    'triage_context',
    {
      description:
        'Step 1 of triage: the scenario versions closest to a report, with earlier versions of any that changed. Judge them with the triage-judge skill.',
      inputSchema: { report: z.string().min(1), snapshot },
    },
    ({ report, snapshot: s }) =>
      answer(() => r.triageContext(report, { snapshot: s })),
  );

  server.registerTool(
    'triage_classify',
    {
      description:
        "Step 2 of triage: checks the judgement's quotes against the report and the scenarios, and decides bug, regression, feature request, works as designed or unclear, with the evidence.",
      inputSchema: {
        report: z.string().min(1),
        snapshot,
        judgement: judgementShape,
      },
    },
    ({ report, snapshot: s, judgement }) =>
      answer(async () => {
        // The context is rebuilt here, never taken from the caller.
        const context = await r.triageContext(report, { snapshot: s });
        const result = classify(context, judgement as TriageJudgement);
        return {
          ...result,
          evidence: await r.evidenceFor(result.scenarios.map((x) => x.version)),
        };
      }),
  );

  if (internal) {
    server.registerTool(
      'scenario_history',
      {
        description:
          'Every version of a scenario across snapshots, and the tickets or untracked changes that introduced, changed or removed it.',
        inputSchema: { scenario_id: z.string() },
      },
      ({ scenario_id }) => answer(() => r.scenarioHistory(scenario_id)),
    );
    server.registerTool(
      'trace_ticket',
      {
        description:
          'A ticket and everything linked to it: pull requests, commits, scenarios it added, changed or removed, endpoints, ticket and code mismatches.',
        inputSchema: { ticket: z.string() },
      },
      ({ ticket }) => answer(() => r.traceTicket(ticket)),
    );
    server.registerTool(
      'find_similar_tickets',
      {
        description:
          'Past tickets closest to a text, with how they were resolved.',
        inputSchema: {
          text: z.string().min(1),
          limit: z.number().int().min(1).max(25).optional(),
        },
      },
      ({ text, limit }) => answer(() => r.findSimilarTickets(text, { limit })),
    );
    server.registerTool(
      'untracked_changes',
      {
        description:
          'Code changes no ticket explains, per snapshot, with their commits and the scenarios they changed.',
        inputSchema: { snapshot },
      },
      ({ snapshot: s }) => answer(() => r.untrackedChanges(s)),
    );
  } else if (deps.reportSink) {
    const sink = deps.reportSink;
    server.registerTool(
      'submit_report',
      {
        description:
          'Send a problem report or request to the support team for triage. Returns a reference.',
        inputSchema: { report: z.string().min(1), snapshot },
      },
      ({ report, snapshot: s }) =>
        answer(async () => {
          const entry: ClientReport = {
            id: randomUUID(),
            received_at: new Date().toISOString(),
            report,
            snapshot: s ?? null,
            tenant: deps.principal?.tenant ?? null,
            subject: deps.principal?.subject ?? null,
            roles: deps.principal?.roles ?? [],
          };
          await sink(entry);
          return { received: true, reference: entry.id };
        }),
    );
  }
  return server;
}
