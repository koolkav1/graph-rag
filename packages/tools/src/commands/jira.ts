import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from '../lib/config.js';
import { type Command, required, str } from '../lib/command.js';
import { listFiles, UserError, writeJson } from '../lib/io.js';
import { validate } from '../lib/schemas.js';
import type { Config, Issue } from '../lib/types.js';

// ---------------------------------------------------------------------------
// Normalising issues from REST or MCP JSON
// ---------------------------------------------------------------------------

/** Plain text from a string, an Atlassian Document Format node, or a select value. */
export function toText(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean')
    return String(value);
  if (Array.isArray(value)) return value.map(toText).filter(Boolean).join(', ');
  const node = value as {
    type?: string;
    text?: string;
    content?: unknown[];
    value?: unknown;
    name?: unknown;
    displayName?: unknown;
  };
  if (node.type === 'doc' || Array.isArray(node.content)) {
    const block = new Set([
      'paragraph',
      'heading',
      'listItem',
      'codeBlock',
      'blockquote',
      'tableRow',
      'rule',
    ]);
    const parts = (node.content ?? []).map((c) => {
      const t = toText(c);
      return block.has((c as { type?: string }).type ?? '') ? `${t}\n` : t;
    });
    return parts
      .join('')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  if (node.type === 'hardBreak') return '\n';
  if (typeof node.text === 'string') return node.text;
  if (node.value != null) return toText(node.value);
  if (node.name != null) return toText(node.name);
  if (node.displayName != null) return toText(node.displayName);
  return '';
}

interface RawIssue {
  key: string;
  fields: Record<string, unknown>;
}

const names = (v: unknown) =>
  Array.isArray(v)
    ? v.map((x) => toText((x as { name?: unknown }).name ?? x)).filter(Boolean)
    : [];

export function normaliseIssue(
  raw: RawIssue,
  fieldIds: { acceptanceCriteria: string | null; client: string | null },
): Issue {
  const f = raw.fields ?? {};
  const named = (k: string) =>
    toText((f[k] as { name?: unknown } | undefined)?.name) || null;
  const links = ((f.issuelinks as unknown[]) ?? []).flatMap((l) => {
    const link = l as {
      type?: { outward?: string; inward?: string };
      outwardIssue?: { key: string };
      inwardIssue?: { key: string };
    };
    if (link.outwardIssue)
      return [{ type: link.type?.outward ?? '', key: link.outwardIssue.key }];
    if (link.inwardIssue)
      return [{ type: link.type?.inward ?? '', key: link.inwardIssue.key }];
    return [];
  });
  const commentField = f.comment as { comments?: unknown[] } | undefined;
  const comments = (commentField?.comments ?? []).map((c) => {
    const comment = c as {
      author?: { displayName?: string };
      created?: string;
      body?: unknown;
    };
    return {
      author: comment.author?.displayName ?? '',
      created: comment.created ?? '',
      body: toText(comment.body),
    };
  });
  return {
    key: raw.key,
    type: named('issuetype') ?? '',
    status: named('status') ?? '',
    resolution: named('resolution'),
    fix_versions: names(f.fixVersions),
    affects_versions: names(f.versions),
    summary: toText(f.summary),
    description: toText(f.description),
    acceptance_criteria: fieldIds.acceptanceCriteria
      ? toText(f[fieldIds.acceptanceCriteria]) || null
      : null,
    client: fieldIds.client ? toText(f[fieldIds.client]) || null : null,
    assignee:
      toText((f.assignee as { displayName?: string } | null)?.displayName) ||
      null,
    created: (f.created as string) ?? null,
    resolved: (f.resolutiondate as string) ?? null,
    links,
    comments,
  };
}

const sortIssues = (issues: Issue[]) =>
  [...issues].sort((a, b) =>
    a.key.localeCompare(b.key, 'en', { numeric: true }),
  );

// ---------------------------------------------------------------------------
// jira-fetch (REST)
// ---------------------------------------------------------------------------

const BASE_FIELDS = [
  'summary',
  'issuetype',
  'status',
  'resolution',
  'fixVersions',
  'versions',
  'description',
  'assignee',
  'created',
  'resolutiondate',
  'issuelinks',
  'comment',
];

type Fetch = typeof fetch;

function authHeader(config: Config, env: NodeJS.ProcessEnv): string {
  const token = env.JIRA_API_TOKEN;
  if (!token) throw new UserError('JIRA_API_TOKEN is not set');
  if (config.jira.deployment === 'datacenter') return `Bearer ${token}`;
  if (!env.JIRA_EMAIL)
    throw new UserError(
      'JIRA_EMAIL is not set (Jira Cloud needs the account email with the API token)',
    );
  return `Basic ${Buffer.from(`${env.JIRA_EMAIL}:${token}`).toString('base64')}`;
}

async function getJson(
  doFetch: Fetch,
  url: URL,
  auth: string,
): Promise<unknown> {
  const res = await doFetch(url, {
    headers: { authorization: auth, accept: 'application/json' },
  });
  if (!res.ok)
    throw new UserError(
      `Jira ${res.status} for ${url.pathname}: ${(await res.text()).slice(0, 300)}`,
    );
  return res.json();
}

/** Turn a field name such as "Acceptance Criteria" into its id; ids pass through. */
async function resolveFieldIds(
  config: Config,
  base: string,
  api: string,
  auth: string,
  doFetch: Fetch,
) {
  const wanted = config.jira.fields;
  const needLookup = Object.values(wanted).some(
    (v) => v && !/^customfield_\d+$/.test(v) && !BASE_FIELDS.includes(v),
  );
  if (!needLookup) return { ...wanted };
  const fields = (await getJson(
    doFetch,
    new URL(`${base}/rest/api/${api}/field`),
    auth,
  )) as { id: string; name: string }[];
  const find = (v: string | null) => {
    if (!v || /^customfield_\d+$/.test(v)) return v;
    const hit = fields.find((x) => x.name.toLowerCase() === v.toLowerCase());
    if (!hit) throw new UserError(`Jira has no field named "${v}"`);
    return hit.id;
  };
  return {
    acceptanceCriteria: find(wanted.acceptanceCriteria),
    client: find(wanted.client),
  };
}

export async function fetchIssues(
  config: Config,
  env: NodeJS.ProcessEnv,
  doFetch: Fetch = fetch,
): Promise<Issue[]> {
  const base = config.jira.baseUrl.replace(/\/$/, '');
  if (!base)
    throw new UserError('jira.baseUrl is empty in capabilities.config.yaml');
  if (!config.jira.jql)
    throw new UserError('jira.jql is empty in capabilities.config.yaml');
  const cloud = config.jira.deployment === 'cloud';
  const api = cloud ? '3' : '2';
  const auth = authHeader(config, env);
  const fieldIds = await resolveFieldIds(config, base, api, auth, doFetch);
  const fields = [
    ...BASE_FIELDS,
    ...Object.values(fieldIds).filter((v): v is string => !!v),
  ].join(',');
  const issues: Issue[] = [];

  if (cloud) {
    let nextPageToken: string | undefined;
    do {
      const url = new URL(`${base}/rest/api/3/search/jql`);
      url.search = new URLSearchParams({
        jql: config.jira.jql,
        fields,
        maxResults: '100',
        ...(nextPageToken ? { nextPageToken } : {}),
      }).toString();
      const page = (await getJson(doFetch, url, auth)) as {
        issues: RawIssue[];
        nextPageToken?: string;
        isLast?: boolean;
      };
      issues.push(...page.issues.map((i) => normaliseIssue(i, fieldIds)));
      nextPageToken =
        page.isLast === false || (page.isLast == null && page.nextPageToken)
          ? page.nextPageToken
          : undefined;
    } while (nextPageToken);
  } else {
    for (let startAt = 0; ;) {
      const url = new URL(`${base}/rest/api/2/search`);
      url.search = new URLSearchParams({
        jql: config.jira.jql,
        fields,
        maxResults: '100',
        startAt: String(startAt),
      }).toString();
      const page = (await getJson(doFetch, url, auth)) as {
        issues: RawIssue[];
        total: number;
      };
      issues.push(...page.issues.map((i) => normaliseIssue(i, fieldIds)));
      startAt += page.issues.length;
      if (!page.issues.length || startAt >= page.total) break;
    }
  }
  return sortIssues(issues);
}

function writeIssues(
  path: string,
  source: 'mcp' | 'rest' | 'export',
  issues: Issue[],
) {
  const data = { source, issues };
  const problems = validate('issues', data);
  if (problems.length)
    throw new UserError(
      `normalised issues do not match the schema:\n  ${problems.slice(0, 10).join('\n  ')}`,
    );
  writeJson(path, data);
}

export const jiraFetchCommand: Command = {
  name: 'jira-fetch',
  summary:
    'Fetch every issue matching jira.jql over REST into jira/issues.json',
  usage: '   env: JIRA_API_TOKEN, and JIRA_EMAIL for Jira Cloud',
  async run(ctx) {
    const config = loadConfig(ctx.paths);
    const issues = await fetchIssues(config, ctx.env);
    writeIssues(ctx.paths.issues, 'rest', issues);
    ctx.out(`jira-fetch: ${issues.length} issues`);
    return 0;
  },
};

// ---------------------------------------------------------------------------
// jira-import (CSV export, or JSON saved from MCP or REST)
// ---------------------------------------------------------------------------

/** RFC 4180 CSV: quoted fields, doubled quotes, newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim()));
}

/** Issues from a Jira CSV export. Repeated columns (Fix Version/s, Comment...) are collected. */
export function issuesFromCsv(
  text: string,
  fields: Config['jira']['fields'],
): Issue[] {
  const [header, ...rows] = parseCsv(text.replace(/^﻿/, ''));
  if (!header) return [];
  const all = (row: string[], name: string) =>
    header.flatMap((h, i) =>
      h.trim().toLowerCase() === name.toLowerCase() && row[i]?.trim()
        ? [row[i].trim()]
        : [],
    );
  const one = (row: string[], name: string) => all(row, name)[0] ?? '';
  const custom = (row: string[], wanted: string | null) => {
    if (!wanted) return null;
    const i = header.findIndex(
      (h) =>
        h.toLowerCase() === `custom field (${wanted.toLowerCase()})` ||
        h.toLowerCase() === wanted.toLowerCase(),
    );
    return i >= 0 && row[i]?.trim() ? row[i].trim() : null;
  };
  return rows
    .filter((r) => one(r, 'Issue key'))
    .map((r) => ({
      key: one(r, 'Issue key'),
      type: one(r, 'Issue Type'),
      status: one(r, 'Status'),
      resolution: one(r, 'Resolution') || null,
      fix_versions: all(r, 'Fix Version/s').concat(all(r, 'Fix versions')),
      affects_versions: all(r, 'Affects Version/s').concat(
        all(r, 'Affects versions'),
      ),
      summary: one(r, 'Summary'),
      description: one(r, 'Description'),
      acceptance_criteria: custom(r, fields.acceptanceCriteria),
      client: custom(r, fields.client),
      assignee: one(r, 'Assignee') || null,
      created: one(r, 'Created') || null,
      resolved: one(r, 'Resolved') || null,
      links: header.flatMap((h, i) => {
        const m = h.match(/^(?:Inward|Outward) issue link \((.+)\)$/i);
        return m && r[i]?.trim() ? [{ type: m[1], key: r[i].trim() }] : [];
      }),
      comments: all(r, 'Comment').map((c) => {
        const [created = '', author = '', ...body] = c.split(';');
        return { author, created, body: body.join(';') };
      }),
    }));
}

export function issuesFromJson(
  data: unknown,
  fields: Config['jira']['fields'],
): Issue[] {
  const list = Array.isArray(data)
    ? data
    : ((data as { issues?: unknown[] }).issues ??
      ((data as RawIssue).key ? [data] : []));
  return (list as RawIssue[])
    .filter((i) => i?.key)
    .map((i) => normaliseIssue({ key: i.key, fields: i.fields ?? {} }, fields));
}

export const jiraImportCommand: Command = {
  name: 'jira-import',
  summary:
    'Normalise a Jira CSV export, or JSON pages saved from MCP or REST, into jira/issues.json',
  usage: '--input <file or folder> [--source export|mcp]',
  options: { input: { type: 'string' }, source: { type: 'string' } },
  run(ctx) {
    const config = loadConfig(ctx.paths);
    const input = join(ctx.paths.root, required(ctx, 'input'));
    const source = (str(ctx, 'source') ?? 'export') as 'export' | 'mcp';
    if (!['export', 'mcp'].includes(source))
      throw new UserError('--source must be export or mcp');
    const files = statSync(input).isDirectory()
      ? listFiles(input).map((f) => join(input, f))
      : [input];
    const byKey = new Map<string, Issue>();
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      let issues: Issue[] = [];
      if (file.endsWith('.csv'))
        issues = issuesFromCsv(text, config.jira.fields);
      else if (file.endsWith('.json'))
        issues = issuesFromJson(JSON.parse(text), config.jira.fields);
      else continue;
      for (const issue of issues) byKey.set(issue.key, issue);
      ctx.out(
        `${file.slice(ctx.paths.root.length + 1)}: ${issues.length} issues`,
      );
    }
    if (!byKey.size)
      throw new UserError(`no issues found in ${input} (.csv or .json files)`);
    writeIssues(ctx.paths.issues, source, sortIssues([...byKey.values()]));
    ctx.out(`jira-import: ${byKey.size} issues`);
    return 0;
  },
};
