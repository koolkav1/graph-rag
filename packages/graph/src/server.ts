// Serving: stdio for local use (an IDE agent starts kit-graph serve --stdio),
// and HTTP when hosted, where every request carries an OIDC bearer token. One
// container image serves both the MCP endpoint and the triage service (D26).
//
//   POST /mcp      MCP over streamable HTTP (stateless)
//   POST /triage   {"report": "...", "snapshot": "1.1"?} -> triage result
//   GET  /screen   ?route=/invoices/42/credit[&snapshot=1.1] -> what the screen does
//   GET  /healthz  liveness, no sign-in
//
// Browsers (the Phase 6 chat panel) may call /triage and /screen from the
// origins in CHAT_ALLOWED_ORIGINS; every other origin gets no CORS headers.

import { randomUUID } from 'node:crypto';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { type ClientProjection, UserError } from '@graph-rag-kit/tools/lib';
import { AuthError, type Principal, type Verifier } from './auth.js';
import { triageReport } from './judge.js';
import { type ClientReport, createMcpServer, type ReportSink } from './mcp.js';
import { ProjectedStore } from './projection.js';
import type { ChatModel, EmbeddingProvider } from './providers.js';
import { type Audience, Retriever } from './retrieve.js';
import type { GraphStore } from './store.js';

export interface ServeDeps {
  audience: Audience;
  store: GraphStore;
  embedder: EmbeddingProvider;
  /** Required for the client audience. */
  projection: ClientProjection | null;
  chat: ChatModel | null;
  skill: string | null;
  reportSink: ReportSink;
  version: string;
  minScore?: number;
  /** Origins a browser may call /triage and /screen from (CHAT_ALLOWED_ORIGINS). */
  allowedOrigins?: string[];
}

export const originsFromEnv = (env: NodeJS.ProcessEnv): string[] =>
  (env.CHAT_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

/** The retriever one caller gets: the client audience only ever sees its tenant's projection. */
export function retrieverFor(
  deps: ServeDeps,
  principal: Principal | null,
): Retriever {
  if (deps.audience === 'client') {
    if (!deps.projection)
      throw new Error('the client audience needs client-projection.yaml');
    return new Retriever({
      store: new ProjectedStore(
        deps.store,
        deps.projection,
        principal?.tenant ?? null,
      ),
      embedder: deps.embedder,
      audience: 'client',
      minScore: deps.minScore,
    });
  }
  return new Retriever({
    store: deps.store,
    embedder: deps.embedder,
    audience: 'internal',
    minScore: deps.minScore,
  });
}

/** Where client reports go: a JSON line on stderr, or a webhook (REPORT_WEBHOOK_URL). */
export function reportSinkFromEnv(
  env: NodeJS.ProcessEnv,
  fetchImpl: typeof fetch = fetch,
  log: (line: string) => void = (l) => process.stderr.write(`${l}\n`),
): ReportSink {
  const url = env.REPORT_WEBHOOK_URL?.trim();
  if (!url)
    return async (r: ClientReport) => log(JSON.stringify({ client_report: r }));
  return async (r) => {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(r),
    });
    if (!res.ok) throw new Error(`report webhook answered ${res.status}`);
  };
}

export async function serveStdio(
  deps: ServeDeps,
  principal: Principal | null,
): Promise<void> {
  const server = createMcpServer({
    retriever: retrieverFor(deps, principal),
    principal,
    version: deps.version,
    reportSink: deps.reportSink,
  });
  await server.connect(new StdioServerTransport());
}

const MAX_BODY = 1_000_000;

async function readBody(req: IncomingMessage): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new UserError('request body is too large');
    chunks.push(chunk as Buffer);
  }
  if (!chunks.length) return undefined;
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new UserError('request body is not JSON');
  }
}

function send(res: ServerResponse, status: number, body: unknown) {
  if (res.headersSent) return;
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

export function createHttpServer(
  deps: ServeDeps,
  verify: Verifier,
  log: (line: string) => void = (l) => process.stderr.write(`${l}\n`),
): Server {
  const origins = new Set(deps.allowedOrigins ?? []);
  return createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://local');
    const path = url.pathname;
    const origin = req.headers.origin;
    const browser = path === '/triage' || path === '/screen';
    if (browser && origin && origins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    try {
      if (path === '/healthz' && req.method === 'GET')
        return send(res, 200, { ok: true, audience: deps.audience });
      if (path !== '/mcp' && path !== '/triage' && path !== '/screen')
        return send(res, 404, { error: 'not found' });
      if (req.method === 'OPTIONS') {
        if (!browser || !origin || !origins.has(origin))
          return send(res, 403, { error: 'origin not allowed' });
        res.writeHead(204, {
          'Access-Control-Allow-Methods': 'GET, POST',
          'Access-Control-Allow-Headers': 'authorization, content-type',
          'Access-Control-Max-Age': '600',
        });
        return res.end();
      }

      const principal = await verify(req.headers.authorization);
      const retriever = retrieverFor(deps, principal);

      if (path === '/screen') {
        if (req.method !== 'GET') return send(res, 405, { error: 'use GET' });
        const route = url.searchParams.get('route');
        if (!route?.trim())
          throw new UserError('"route" must name the path the user is on');
        return send(
          res,
          200,
          await retriever.screen(
            route,
            url.searchParams.get('snapshot') ?? undefined,
          ),
        );
      }

      if (path === '/triage') {
        if (req.method !== 'POST') return send(res, 405, { error: 'use POST' });
        if (!deps.chat || !deps.skill)
          return send(res, 503, {
            error: 'the triage service needs LLM_PROVIDER and LLM_MODEL',
          });
        const body = (await readBody(req)) as
          { report?: unknown; snapshot?: unknown } | undefined;
        if (typeof body?.report !== 'string' || !body.report.trim())
          throw new UserError('"report" must be a non-empty string');
        const snapshot =
          typeof body.snapshot === 'string' ? body.snapshot : undefined;
        const result = await triageReport(
          retriever,
          deps.chat,
          deps.skill,
          body.report,
          snapshot,
        );
        if (deps.audience === 'client')
          await deps.reportSink({
            id: randomUUID(),
            received_at: new Date().toISOString(),
            report: body.report,
            snapshot: snapshot ?? null,
            tenant: principal.tenant,
            subject: principal.subject,
            roles: principal.roles,
          });
        return send(res, 200, result);
      }

      // /mcp: a fresh stateless server per request, bound to this caller.
      const server = createMcpServer({
        retriever,
        principal,
        version: deps.version,
        reportSink: deps.reportSink,
      });
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      res.on('close', () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      const body = req.method === 'POST' ? await readBody(req) : undefined;
      await transport.handleRequest(req, res, body);
    } catch (err) {
      if (err instanceof AuthError) {
        res.setHeader(
          'WWW-Authenticate',
          `Bearer error="${err.status === 401 ? 'invalid_token' : 'insufficient_scope'}"`,
        );
        return send(res, err.status, { error: err.message });
      }
      if (err instanceof UserError)
        return send(res, 400, { error: err.message });
      log(`error: ${(err as Error).stack ?? String(err)}`);
      return send(res, 500, { error: 'internal error' });
    }
  });
}
