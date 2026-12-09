// The changelog of a Phase 2 snapshot, built from data only: the diff, the
// matches, the deltas and the ledger. changelog.json is the record the graph
// loads; changelog.md and the root CHANGELOG.md are rendered from it.

import { loadConfig } from '../lib/config.js';
import { exists } from '../lib/io.js';
import type { Paths } from '../lib/paths.js';
import {
  fixVersionsOf,
  loadChanges,
  loadDelta,
  loadIssues,
  loadMatches,
  ticketsOf,
} from '../lib/phase2.js';
import {
  endpointsById,
  loadEvidence,
  loadInventories,
  loadOptional,
  loadScenarioIds,
  loadScenarios,
  loadTaxonomy,
  capabilityOf,
} from '../lib/snapshot.js';
import type { ContractChanges } from '../lib/contract-changes.js';
import { KIT_TOOL } from '../lib/data-changes.js';
import type { Ledger, Scenario } from '../lib/types.js';
import { scenarioIdOf } from './ledger.js';

interface ScenarioText {
  id: string | null;
  endpoint_id: string;
  title: string;
  status: 'observed' | 'intended';
  steps: string[];
  intent_quote: string | null;
}

interface Scenarios {
  added: ScenarioText[];
  changed: { before: ScenarioText; after: ScenarioText }[];
  removed: { id: string; endpoint_id: string; title: string; reason: string }[];
}

export interface Changelog {
  snapshot: string;
  from: string;
  tickets: ({
    key: string;
    type: string | null;
    summary: string | null;
    client: string | null;
    resolution: string | null;
    link: string;
    pull_requests: string[];
    commits: string[];
    endpoints: { endpoint_id: string; change: string }[];
    capabilities: string[];
    unattached: string[];
    mismatches: {
      endpoint_id: string;
      ticket_quote: string;
      difference: string;
      code_ev: string[];
    }[];
  } & Scenarios)[];
  untracked: ({
    change_ref: string;
    change: string;
    commits: { sha: string; subject: string }[];
    nearest_ticket: string | null;
    why_not: string | null;
  } & Scenarios)[];
  tickets_without_code: {
    key: string;
    type: string;
    summary: string;
    resolution: string | null;
  }[];
  removed_endpoints: {
    endpoint_id: string;
    call: string;
    rename_candidate: string | null;
  }[];
  unattached: {
    id: string;
    repo: string;
    commits: { sha: string; subject: string }[];
    files: string[];
  }[];
  open_items: { endpoint_id: string; reason: string }[];
  /** Phase 8: the contract's changes since the previous snapshot (D41), once its contract is written. */
  contract?: ContractChanges;
}

const DONE = /^(done|fixed|resolved|complete|completed)$/i;

const empty = (): Scenarios => ({ added: [], changed: [], removed: [] });

export function buildChangelog(paths: Paths, to: string): Changelog {
  const config = loadConfig(paths);
  const changes = loadChanges(paths, to);
  const from = changes.from;
  const matches = loadMatches(paths, to);
  const issues = loadIssues(paths);
  const ledger = loadOptional<Ledger>(paths.ledger(to), 'ledger');
  const scenarioIds = loadScenarioIds(paths);
  const commitMeta = new Map(changes.commits.map((c) => [c.sha, c]));
  const caps = exists(paths.taxonomy(to))
    ? capabilityOf(loadTaxonomy(paths, to))
    : new Map<string, string>();
  const fromEndpoints = endpointsById(loadInventories(paths, config, from));
  // Only beside the contract it compares: changes.json alone is not one.
  const contract = exists(paths.openapi(to))
    ? loadOptional<ContractChanges>(
        paths.contractChanges(to),
        'contract-changes',
      )
    : null;

  const tickets = new Map<string, Changelog['tickets'][number]>();
  const ticket = (key: string) => {
    if (!tickets.has(key)) {
      const issue = issues.get(key);
      const literal =
        changes.endpoints.some((e) => e.ticket_keys.includes(key)) ||
        changes.unattached.some((u) => u.ticket_keys.includes(key));
      const match = matches?.matches.find(
        (m) => m.ticket_key === key && m.decision === 'accepted',
      );
      tickets.set(key, {
        key,
        type: issue?.type ?? null,
        summary: issue?.summary ?? null,
        client: issue?.client ?? null,
        resolution: issue?.resolution ?? null,
        link: literal
          ? 'key in a branch, commit or pull request'
          : match
            ? `matched (${match.confidence} confidence)`
            : 'ticket key',
        pull_requests: [],
        commits: [],
        endpoints: [],
        capabilities: [],
        unattached: [],
        mismatches: [],
        ...empty(),
      });
    }
    return tickets.get(key)!;
  };
  const untracked = new Map<string, Changelog['untracked'][number]>();
  const noTicket = (ref: string, change: string, commits: string[]) => {
    if (!untracked.has(ref)) {
      const u = matches?.untracked.find((x) => x.change_ref === ref);
      untracked.set(ref, {
        change_ref: ref,
        change,
        commits: commits.map((sha) => ({
          sha,
          subject: commitMeta.get(sha)?.subject ?? '',
        })),
        nearest_ticket: u?.nearest_ticket ?? null,
        why_not: u?.why_not ?? null,
        ...empty(),
      });
    }
    return untracked.get(ref)!;
  };
  const noteCommits = (key: string, shas: string[]) => {
    const t = ticket(key);
    for (const sha of shas) {
      const c = commitMeta.get(sha);
      if (!c) continue;
      if (!t.commits.includes(sha)) t.commits.push(sha);
      const pr = c.pr != null ? `${c.repo}#${c.pr}` : null;
      if (pr && !t.pull_requests.includes(pr)) t.pull_requests.push(pr);
    }
  };
  const text = (endpointId: string, s: Scenario): ScenarioText => ({
    id: scenarioIdOf(scenarioIds, endpointId, s.title),
    endpoint_id: endpointId,
    title: s.title,
    status: s.status,
    steps: s.steps.map((st) => `${st.kw} ${st.text}`),
    intent_quote: s.intent?.quote ?? null,
  });

  const rows = new Map((ledger?.rows ?? []).map((r) => [r.endpoint_id, r]));
  const openItems: Changelog['open_items'] = [];
  for (const e of changes.endpoints) {
    if (e.change === 'carried') continue;
    const endpointTickets = ticketsOf(changes, matches, e.endpoint_id);
    for (const key of endpointTickets) {
      const t = ticket(key);
      t.endpoints.push({ endpoint_id: e.endpoint_id, change: e.change });
      const cap = caps.get(e.endpoint_id);
      if (cap && !t.capabilities.includes(cap)) t.capabilities.push(cap);
      noteCommits(
        key,
        e.commits.filter(
          (sha) =>
            commitMeta.get(sha)?.ticket_keys.includes(key) ||
            !e.ticket_keys.length,
        ),
      );
    }
    const fallback = (): Scenarios[] =>
      endpointTickets.length
        ? endpointTickets.map((k) => ticket(k))
        : [noTicket(e.endpoint_id, e.change, e.commits)];
    if (!endpointTickets.length) noTicket(e.endpoint_id, e.change, e.commits);

    const row = rows.get(e.endpoint_id);
    if (e.change !== 'removed' && row?.status !== 'verified') {
      openItems.push({
        endpoint_id: e.endpoint_id,
        reason:
          row?.status === 'needs_human'
            ? `needs a person: ${row.last_error ?? ''}`
            : 'not processed yet',
      });
      continue;
    }
    const delta = loadDelta(paths, to, e.endpoint_id);
    if (!delta) continue;
    const before = loadScenarios(paths, from, e.endpoint_id);
    const after = loadScenarios(paths, to, e.endpoint_id);
    const changedItems = new Map(
      loadEvidence(paths, to, e.endpoint_id).flatMap((p) =>
        (p.changed_items ?? []).map((c) => [c.ev, c.commits] as const),
      ),
    );
    for (const r of delta.scenarios) {
      if (r.relation === 'unchanged') continue;
      const s = after?.scenarios.find((x) => x.local_key === r.local_key);
      if (!s) continue;
      // Attribute by the commits behind the changed lines the scenario cites.
      const shas = [
        ...new Set(
          s.steps.flatMap((st) =>
            st.ev.flatMap((ev) => changedItems.get(ev) ?? []),
          ),
        ),
      ];
      const keys = new Set(
        shas.flatMap((sha) => commitMeta.get(sha)?.ticket_keys ?? []),
      );
      if (s.intent) keys.add(s.intent.ticket);
      for (const k of keys) {
        noteCommits(
          k,
          shas.filter((sha) => commitMeta.get(sha)?.ticket_keys.includes(k)),
        );
        const t = ticket(k);
        if (!t.endpoints.some((x) => x.endpoint_id === e.endpoint_id))
          t.endpoints.push({ endpoint_id: e.endpoint_id, change: e.change });
      }
      const targets = keys.size ? [...keys].map((k) => ticket(k)) : fallback();
      const now = text(e.endpoint_id, s);
      for (const t of targets) {
        if (r.relation === 'added') t.added.push(now);
        else {
          const was = before?.scenarios.find(
            (x) => scenarioIdOf(scenarioIds, e.endpoint_id, x.title) === r.was,
          );
          t.changed.push({
            before: was ? text(e.endpoint_id, was) : { ...now, steps: [] },
            after: { ...now, id: r.was },
          });
        }
      }
    }
    for (const r of delta.removed) {
      const was = before?.scenarios.find(
        (x) => scenarioIdOf(scenarioIds, e.endpoint_id, x.title) === r.id,
      );
      for (const t of fallback())
        t.removed.push({
          id: r.id,
          endpoint_id: e.endpoint_id,
          title: was?.title ?? r.id,
          reason: r.reason,
        });
    }
    for (const m of delta.mismatches)
      ticket(m.ticket).mismatches.push({
        endpoint_id: e.endpoint_id,
        ticket_quote: m.ticket_quote,
        difference: m.difference,
        code_ev: m.code_ev,
      });
  }

  const unattached: Changelog['unattached'] = [];
  for (const u of changes.unattached) {
    const keys = ticketsOf(changes, matches, u.id);
    for (const k of keys) {
      ticket(k).unattached.push(u.id);
      noteCommits(k, u.commits);
    }
    if (!keys.length)
      unattached.push({
        id: u.id,
        repo: u.repo,
        commits: u.commits.map((sha) => ({
          sha,
          subject: commitMeta.get(sha)?.subject ?? '',
        })),
        files: u.files,
      });
  }

  const fixVersions = new Set(fixVersionsOf(config, to));
  const withoutCode = [...issues.values()]
    .filter(
      (i) =>
        i.fix_versions.some((v) => fixVersions.has(v)) &&
        DONE.test(i.resolution ?? '') &&
        !tickets.has(i.key),
    )
    .map((i) => ({
      key: i.key,
      type: i.type,
      summary: i.summary,
      resolution: i.resolution,
    }));

  const byKey = (a: string, b: string) =>
    a.localeCompare(b, 'en', { numeric: true });
  const sortScenarios = (s: Scenarios) => {
    s.added.sort((a, b) =>
      byKey(a.endpoint_id + a.title, b.endpoint_id + b.title),
    );
    s.changed.sort((a, b) =>
      byKey(
        a.after.endpoint_id + a.after.title,
        b.after.endpoint_id + b.after.title,
      ),
    );
    s.removed.sort((a, b) => byKey(a.id, b.id));
  };
  const ticketList = [...tickets.values()].sort((a, b) => byKey(a.key, b.key));
  for (const t of ticketList) {
    sortScenarios(t);
    t.commits.sort();
    t.pull_requests.sort(byKey);
    t.capabilities.sort();
  }
  const untrackedList = [...untracked.values()].sort((a, b) =>
    byKey(a.change_ref, b.change_ref),
  );
  untrackedList.forEach(sortScenarios);

  return {
    snapshot: to,
    from,
    tickets: ticketList,
    untracked: untrackedList,
    tickets_without_code: withoutCode.sort((a, b) => byKey(a.key, b.key)),
    removed_endpoints: changes.endpoints
      .filter((e) => e.change === 'removed')
      .map((e) => {
        const ep = fromEndpoints.get(e.endpoint_id)?.endpoint;
        return {
          endpoint_id: e.endpoint_id,
          call: ep ? `${ep.verb} ${ep.route}` : 'unknown',
          rename_candidate: e.rename_candidate
            ? `${e.rename_candidate.endpoint_id} (${e.rename_candidate.reason})`
            : null,
        };
      }),
    unattached,
    open_items: openItems.sort((a, b) => byKey(a.endpoint_id, b.endpoint_id)),
    ...(contract ? { contract } : {}),
  };
}

// ---------------------------------------------------------------------------
// Markdown
// ---------------------------------------------------------------------------

function gherkin(s: ScenarioText, label?: string): string[] {
  const tags = [
    `@id:${s.id ?? 'unregistered'}`,
    `@endpoint:${s.endpoint_id}`,
    `@status:${s.status}`,
  ];
  return [
    ...(label ? [`# ${label}`] : []),
    tags.join(' '),
    `Scenario: ${s.title}`,
    ...s.steps.map((st) => `  ${st}`),
  ];
}

function scenarioSections(s: Scenarios, from: string, to: string): string[] {
  const out: string[] = [];
  if (s.added.length) {
    out.push('Added', '', '~~~gherkin');
    s.added.forEach((x, i) => out.push(...(i ? [''] : []), ...gherkin(x)));
    out.push('~~~', '');
  }
  if (s.changed.length) {
    out.push('Changed', '', '~~~gherkin');
    s.changed.forEach((x, i) =>
      out.push(
        ...(i ? [''] : []),
        ...gherkin(x.before, `before (${from})`),
        '',
        ...gherkin(x.after, `after (${to})`),
      ),
    );
    out.push('~~~', '');
  }
  if (s.removed.length) {
    out.push('Removed', '');
    for (const r of s.removed)
      out.push(`- \`${r.id}\` (${r.endpoint_id}) ${r.title}: ${r.reason}`);
    out.push('');
  }
  return out;
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function changelogMarkdown(c: Changelog): string {
  const lines = [
    `# ${c.snapshot}`,
    '',
    '<!-- Rendered by kit-tools render. Do not edit: change the data and render again. -->',
    '',
    `Changes from ${c.from} to ${c.snapshot}: ${count(c.tickets.length, 'ticket')}, ${count(c.untracked.length, 'untracked change')}, ` +
      `${count(c.tickets_without_code.length, 'ticket')} with no code, ${count(c.open_items.length, 'open item')}.`,
    '',
  ];
  for (const t of c.tickets) {
    lines.push(
      `## ${t.key} · ${t.type ?? 'unknown type'} · ${t.summary ?? 'not in jira/issues.json'}`,
      '',
    );
    const facts = [
      t.client ? `Requested by: ${t.client}` : null,
      t.pull_requests.length
        ? `Pull requests: ${t.pull_requests.join(', ')}`
        : null,
      `Link: ${t.link}`,
    ].filter(Boolean);
    lines.push(facts.join(' · '), '');
    if (t.endpoints.length)
      lines.push(
        `Endpoints: ${t.endpoints.map((e) => `${e.endpoint_id} (${e.change})`).join(', ')}` +
          (t.capabilities.length
            ? ` · Capabilities: ${t.capabilities.join(', ')}`
            : ''),
        '',
      );
    if (t.unattached.length)
      lines.push(`Other commits: ${t.unattached.join(', ')} (no endpoint)`, '');
    lines.push(...scenarioSections(t, c.from, c.snapshot));
    if (t.mismatches.length) {
      lines.push('Ticket and code differ', '');
      for (const m of t.mismatches)
        lines.push(
          `- ${m.endpoint_id}: the ticket says "${m.ticket_quote}"; ${m.difference} (${m.code_ev.join(', ')})`,
        );
      lines.push('');
    }
  }
  if (c.untracked.length) {
    lines.push('## Untracked changes', '');
    for (const u of c.untracked) {
      lines.push(`### ${u.change_ref} (${u.change})`, '');
      lines.push(
        `Commits: ${u.commits.map((x) => `${x.sha.slice(0, 12)} ${x.subject}`).join('; ') || 'none'}` +
          (u.nearest_ticket ? ` · Nearest ticket: ${u.nearest_ticket}` : '') +
          (u.why_not ? ` · Not matched: ${u.why_not}` : ''),
        '',
      );
      lines.push(...scenarioSections(u, c.from, c.snapshot));
    }
  }
  if (c.tickets_without_code.length) {
    lines.push('## Tickets with no code', '');
    for (const t of c.tickets_without_code)
      lines.push(
        `- ${t.key} · ${t.type} · ${t.summary}: resolved ${t.resolution}, no linked change found`,
      );
    lines.push('');
  }
  if (c.removed_endpoints.length) {
    lines.push('## Removed endpoints', '');
    for (const r of c.removed_endpoints)
      lines.push(
        `- ${r.endpoint_id} \`${r.call}\`${r.rename_candidate ? ` (rename candidate: ${r.rename_candidate})` : ''}`,
      );
    lines.push('');
  }
  if (c.unattached.length) {
    lines.push('## Commits that touch no endpoint', '');
    for (const u of c.unattached)
      lines.push(
        `- ${u.id} ${u.repo}: ${u.commits.map((x) => `${x.sha.slice(0, 12)} ${x.subject}`).join('; ')} (${u.files.join(', ') || 'no files'})`,
      );
    lines.push('');
  }
  if (c.open_items.length) {
    lines.push('## Open items', '');
    for (const o of c.open_items) lines.push(`- ${o.endpoint_id}: ${o.reason}`);
    lines.push('');
  }
  if (c.contract) lines.push(...contractSection(c.contract));
  return lines.join('\n');
}

/** The contract changes of a snapshot (D41): oasdiff's by level, breaking first, then buf's, then the kit's diff of the data and runtime contracts. */
function contractSection(c: ContractChanges): string[] {
  const breaking = (list: { level: string }[]) =>
    list.filter((x) => x.level === 'breaking').length;
  const data = c.data?.changes ?? [];
  const runtime = c.runtime?.changes ?? [];
  const lines = [
    '## Contract changes',
    '',
    `From the contracts of ${c.from} to ${c.snapshot} (${c.openapi.tool}, ${c.proto.tool} breaking with rules ${c.proto.rules}, ${c.data?.tool ?? KIT_TOOL} for data and runtime): ` +
      `${count(c.openapi.changes.length, 'OpenAPI change')}, ${breaking(c.openapi.changes)} breaking; ${count(c.proto.breaking.length, 'breaking .proto change')}; ` +
      `${count(data.length, 'data change')}, ${breaking(data)} breaking; ${count(runtime.length, 'runtime change')}, ${breaking(runtime)} breaking.`,
    '',
  ];
  const order = { breaking: 0, warning: 1, info: 2 } as const;
  const word = (level: keyof typeof order) =>
    level === 'breaking'
      ? '**Breaking**'
      : level === 'warning'
        ? 'Warning'
        : 'Info';
  const sorted = [...c.openapi.changes].sort(
    (a, b) => order[a.level] - order[b.level],
  );
  for (const x of sorted)
    lines.push(
      `- ${word(x.level)}${x.operation && x.path ? ` \`${x.operation} ${x.path}\`` : ''}${x.operation_id ? ` (${x.operation_id})` : ''}: ${x.text}`,
    );
  for (const b of c.proto.breaking)
    lines.push(
      `- **Breaking** \`${b.path}${b.line ? `:${b.line}` : ''}\` (${b.type}): ${b.message}`,
    );
  // The kit's diff is already sorted, breaking first.
  for (const [what, list] of [
    ['data', data],
    ['runtime', runtime],
  ] as const)
    for (const x of list)
      lines.push(`- ${word(x.level)} ${what} \`${x.repo}\`: ${x.text}`);
  if (sorted.length || c.proto.breaking.length || data.length || runtime.length)
    lines.push('');
  return lines;
}

/** Every snapshot's changelog, newest first, headings one level down. */
export function rootChangelog(paths: Paths): string | null {
  const config = loadConfig(paths);
  const parts = [...config.snapshots]
    .reverse()
    .filter((s) => exists(paths.changes(s.label)))
    .map((s) => changelogMarkdown(buildChangelog(paths, s.label)));
  if (!parts.length) return null;
  const demote = (md: string) => {
    let fenced = false;
    return md
      .split('\n')
      .filter((l) => !l.startsWith('<!-- Rendered'))
      .map((l) => {
        if (/^(~~~|```)/.test(l)) fenced = !fenced;
        return !fenced && /^#+ /.test(l) ? `#${l}` : l;
      })
      .join('\n');
  };
  return [
    '# Changelog',
    '',
    "<!-- Rendered by kit-tools render from every snapshot's data. Do not edit. -->",
    '',
    ...parts.map((p) => demote(p).replace(/\n{3,}/g, '\n\n')),
  ].join('\n');
}
