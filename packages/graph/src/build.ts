// Records to graph, schema-first (D25): every node and edge comes from a
// validated file in the capabilities repo, and nothing is extracted from
// prose. One function per load unit: the global records, and one snapshot.

import { createHash } from 'node:crypto';
import {
  type Changelog,
  type Commit,
  type Config,
  exists,
  fixVersionsOf,
  GLOBAL_UNIT,
  grpcMethod,
  isGrpc,
  type Issue,
  type Ledger,
  loadEndpointIds,
  loadEvidence,
  loadInventories,
  loadOptional,
  loadScenarioIds,
  loadScenarios,
  loadTaxonomy,
  type Manifest,
  Paths,
  permalink,
  type PullRequest,
  repoById,
  type Scenario,
  scenarioIdOf,
} from '@graph-rag-kit/tools/lib';
import { contractFacts, dataFacts, protoFiles } from './contract.js';
import { BatchBuilder, type GraphBatch, type NodeRef } from './model.js';

/** Version of the graph model; a change reloads every unit. */
export const LOADER_VERSION = '1';

export type EmbedText = 'summary' | 'gherkin';

export interface Built {
  batch: GraphBatch;
  warnings: string[];
}

export const shortHash = (data: string) =>
  createHash('sha256').update(data).digest('hex').slice(0, 12);

const ref = {
  snapshot: (l: string): NodeRef => ({ label: 'Snapshot', key: l }),
  repo: (id: string): NodeRef => ({ label: 'Repo', key: id }),
  endpoint: (id: string): NodeRef => ({ label: 'Endpoint', key: id }),
  scenario: (id: string): NodeRef => ({ label: 'Scenario', key: id }),
  ticket: (k: string): NodeRef => ({ label: 'Ticket', key: k }),
  commit: (sha: string): NodeRef => ({ label: 'Commit', key: sha }),
  pr: (repo: string, n: number | string): NodeRef => ({
    label: 'PullRequest',
    key: `${repo}#${n}`,
  }),
  capability: (k: string): NodeRef => ({ label: 'Capability', key: k }),
};

/** Snapshot labels a list of Jira versions means, per the config's fixVersions. */
function snapshotsFor(config: Config, versions: string[]): string[] {
  return config.snapshots
    .map((s) => s.label)
    .filter((l) => fixVersionsOf(config, l).some((v) => versions.includes(v)));
}

export function ticketText(i: Issue): string {
  return [i.summary, i.description, i.acceptance_criteria ?? '']
    .map((s) => s.trim())
    .filter(Boolean)
    .join('\n');
}

// ---------------------------------------------------------------------------
// Global unit: config, ids, Jira, git history
// ---------------------------------------------------------------------------

export function buildGlobal(paths: Paths, config: Config): Built {
  const b = new BatchBuilder();
  const warnings: string[] = [];

  config.snapshots.forEach((s, ord) => {
    b.node('Snapshot', s.label, {
      label: s.label,
      ord,
      baseline: s.label === config.baseline,
    });
    if (ord > 0)
      b.edge(
        'FOLLOWS',
        ref.snapshot(s.label),
        ref.snapshot(config.snapshots[ord - 1].label),
      );
  });
  for (const r of config.repos)
    b.node('Repo', r.id, {
      id: r.id,
      role: r.role,
      languages: r.languages,
      frameworks: r.frameworks,
    });

  for (const e of loadEndpointIds(paths)) {
    b.node('Endpoint', e.id, {
      id: e.id,
      repo: e.repo,
      verb: e.verb,
      route: e.route,
      action_symbol: e.action_symbol,
      first_seen: e.first_seen,
      aliases: e.aliases.map((a) => `${a.verb} ${a.route} (${a.snapshot})`),
    });
    b.edge('IN_REPO', ref.endpoint(e.id), ref.repo(e.repo));
  }
  for (const s of loadScenarioIds(paths)) {
    b.node('Scenario', s.id, {
      id: s.id,
      endpoint_id: s.endpoint_id,
      title: s.title,
      first_seen: s.first_seen,
      aliases: (s.aliases ?? []).map((a) => a.title),
    });
    b.edge('OF_ENDPOINT', ref.scenario(s.id), ref.endpoint(s.endpoint_id));
  }

  const issues =
    loadOptional<{ issues: Issue[] }>(paths.issues, 'issues')?.issues ?? [];
  for (const i of issues) {
    const text = ticketText(i);
    b.node('Ticket', i.key, {
      key: i.key,
      type: i.type,
      status: i.status,
      resolution: i.resolution,
      summary: i.summary,
      description: i.description,
      acceptance_criteria: i.acceptance_criteria,
      assignee: i.assignee,
      created: i.created,
      resolved: i.resolved,
      fix_versions: i.fix_versions,
      affects_versions: i.affects_versions,
      text,
      text_hash: shortHash(text),
    });
    if (i.client) {
      b.node('Client', i.client, { name: i.client });
      b.edge('REQUESTED_BY', ref.ticket(i.key), {
        label: 'Client',
        key: i.client,
      });
    }
    for (const l of snapshotsFor(config, i.fix_versions))
      b.edge('FIXED_IN', ref.ticket(i.key), ref.snapshot(l));
    for (const l of snapshotsFor(config, i.affects_versions))
      b.edge('AFFECTS', ref.ticket(i.key), ref.snapshot(l));
    for (const link of i.links)
      b.edge('LINKS', ref.ticket(i.key), ref.ticket(link.key), {
        type: link.type,
      });
  }

  const labels = new Set(config.snapshots.map((s) => s.label));
  for (const repo of config.repos) {
    const commits =
      loadOptional<{ commits: Commit[] }>(paths.commits(repo.id), 'commits')
        ?.commits ?? [];
    for (const c of commits) {
      b.node('Commit', c.sha, {
        sha: c.sha,
        repo: repo.id,
        date: c.date,
        author: c.author,
        subject: c.subject,
        snapshot: c.snapshot,
        pr: c.pr,
        branch: c.branch,
        ticket_keys: c.ticket_keys,
      });
      b.edge('IN_REPO', ref.commit(c.sha), ref.repo(repo.id));
      if (labels.has(c.snapshot))
        b.edge('IN', ref.commit(c.sha), ref.snapshot(c.snapshot));
      if (c.pr != null)
        b.edge('PART_OF', ref.commit(c.sha), ref.pr(repo.id, c.pr));
      for (const k of c.ticket_keys)
        b.edge('REFERENCES', ref.commit(c.sha), ref.ticket(k));
    }
    const prs =
      loadOptional<{ pull_requests: PullRequest[] }>(
        paths.pullRequests(repo.id),
        'pull-requests',
      )?.pull_requests ?? [];
    for (const p of prs) {
      b.node('PullRequest', `${repo.id}#${p.number}`, {
        repo: repo.id,
        number: p.number,
        title: p.title,
        branch: p.branch,
        merged_at: p.merged_at,
        author: p.author,
        ticket_keys: p.ticket_keys,
      });
      for (const k of p.ticket_keys)
        b.edge('IMPLEMENTS', ref.pr(repo.id, p.number), ref.ticket(k));
    }
  }
  if (!issues.length)
    warnings.push('jira/issues.json has no issues; tickets will be stubs');
  return { batch: b.build(), warnings };
}

// ---------------------------------------------------------------------------
// Snapshot unit
// ---------------------------------------------------------------------------

export interface ScenarioContent {
  scenario_id: string;
  endpoint_id: string;
  capability: string;
  title: string;
  kind: string;
  status: 'observed' | 'intended';
  source: string;
  confidence: string;
  steps: string[];
  ui_routes: string[];
  intent_ticket: string | null;
  intent_quote: string | null;
}

/** The text a scenario version is embedded and searched by. */
export function scenarioText(
  s: ScenarioContent,
  mode: EmbedText,
  context: {
    capability: string | null;
    area: string | null;
    endpoint: string | null;
    types: string[];
  },
): string {
  if (mode === 'gherkin')
    return [`Scenario: ${s.title}`, ...s.steps].join('\n');
  // A plain summary with capability, endpoint, data and screen terms (the
  // plan's advice): shared Given/When/Then wording would make unrelated
  // scenarios look alike.
  const parts = [`${s.title}.`];
  if (context.capability)
    parts.push(
      `Capability: ${context.capability}${context.area ? ` (${context.area})` : ''}.`,
    );
  if (context.endpoint) parts.push(`Endpoint: ${context.endpoint}.`);
  if (context.types.length) parts.push(`Data: ${context.types.join(', ')}.`);
  if (s.ui_routes.length) parts.push(`Screens: ${s.ui_routes.join(', ')}.`);
  return parts.join(' ');
}

/** Route paths compare without leading or trailing slashes: "/a/:id" is "a/:id". */
const screenPath = (p: string) => p.replace(/^\/+|\/+$/g, '');

const stepLine = (st: Scenario['steps'][number]) => `${st.kw} ${st.text}`;

export function buildSnapshot(
  paths: Paths,
  config: Config,
  label: string,
  embedText: EmbedText,
): Built {
  const b = new BatchBuilder({ snapshot: label });
  const warnings: string[] = [];
  const snap = ref.snapshot(label);
  const manifest = loadOptional<Manifest>(paths.manifest(label), 'manifest');
  const ledger = loadOptional<Ledger>(paths.ledger(label), 'ledger');
  if (!manifest || !ledger || !exists(paths.taxonomy(label)))
    throw new Error(`snapshot ${label} is not loadable yet`);
  const taxonomy = loadTaxonomy(paths, label);
  const scenarioIds = loadScenarioIds(paths);
  const isBaseline = !ledger.from;

  for (const [repo, pin] of Object.entries(manifest.repos))
    b.edge('PINS', snap, ref.repo(repo), { ref: pin.ref, commit: pin.commit });

  // Taxonomy.
  const capName = new Map<string, { name: string; area: string }>();
  const capOf = new Map<string, string>();
  for (const area of taxonomy.areas) {
    const a = b.node('Area', area.slug, { slug: area.slug, name: area.name });
    for (const c of area.capabilities) {
      const key = `${area.slug}.${c.slug}`;
      capName.set(key, { name: c.name, area: area.name });
      const cap = b.node('Capability', key, {
        key,
        slug: c.slug,
        name: c.name,
        area: area.slug,
      });
      b.edge('PART_OF', cap, a);
      b.edge('IN', cap, snap);
      for (const id of c.endpoint_ids) {
        capOf.set(id, key);
        b.edge('BELONGS_TO', ref.endpoint(id), cap);
      }
    }
  }

  // Inventory: endpoints, code, database, screens.
  const rows = new Map(ledger.rows.map((r) => [r.endpoint_id, r]));
  const inventories = loadInventories(paths, config, label);
  // Phase 8: what each endpoint takes and returns, from the contract.
  const contract = contractFacts(paths, label);
  const protos = protoFiles(paths, label);
  // Phase 8: the database objects of the data contract, each with its
  // columns or signature on its edge into the snapshot (D42). An object
  // one repo uses and exactly one repo defines is that repo's node.
  const data = dataFacts(paths, label);
  const definedBy = new Map<string, string[]>();
  for (const d of data.values())
    definedBy.set(d.name, [...(definedBy.get(d.name) ?? []), d.repo]);
  const dbKey = (repo: string, name: string) => {
    const by = definedBy.get(name);
    return by?.length === 1 ? `${by[0]}:${name}` : `${repo}:${name}`;
  };
  for (const d of data.values())
    b.edge(
      'IN',
      b.node('DbObject', `${d.repo}:${d.name}`, {
        repo: d.repo,
        name: d.name,
        type: d.type,
      }),
      snap,
      d.props,
    );
  const endpointCall = new Map<string, string>();
  const endpointTypes = new Map<string, string[]>();
  const routesByPath = new Map<string, NodeRef[]>();
  for (const inv of inventories) {
    for (const r of inv.routes ?? []) {
      const route = b.node('Route', `${inv.repo}:${r.path}`, {
        repo: inv.repo,
        path: r.path,
      });
      const path = screenPath(r.path);
      routesByPath.set(path, [...(routesByPath.get(path) ?? []), route]);
      if (r.component)
        b.edge(
          'RENDERS',
          route,
          b.node('Component', `${inv.repo}:${r.component}`, {
            repo: inv.repo,
            name: r.component,
          }),
          { guards: r.guards },
        );
    }
    for (const d of inv.db_objects ?? []) {
      const obj = b.node('DbObject', `${inv.repo}:${d.name}`, {
        repo: inv.repo,
        name: d.name,
        type: d.type,
      });
      for (const [type, targets] of [
        ['READS', d.reads],
        ['WRITES', d.writes],
        ['EXECUTES', d.executes],
      ] as const)
        for (const t of targets)
          b.edge(type, obj, { label: 'DbObject', key: dbKey(inv.repo, t) });
    }
    for (const e of inv.endpoints ?? []) {
      if (!e.id) {
        warnings.push(`${inv.repo}: an endpoint has no id; skipped`);
        continue;
      }
      const row = rows.get(e.id);
      endpointCall.set(e.id, `${e.verb} ${e.route}`);
      endpointTypes.set(
        e.id,
        [e.request_type, e.response_type].filter((t): t is string => !!t),
      );
      const ep = ref.endpoint(e.id);
      b.edge('IN', ep, snap, {
        verb: e.verb,
        route: e.route,
        entry_class: e.entry_class,
        action_symbol: e.action_symbol,
        file: e.file,
        start: e.lines[0],
        end: e.lines[1],
        auth: e.auth,
        request_type: e.request_type,
        response_type: e.response_type,
        flags: e.flags,
        status: row?.status ?? null,
        change: row?.change ?? null,
        capability: capOf.get(e.id) ?? null,
        ...(contract.get(e.id) ??
          (isGrpc(e.verb) &&
          protos.has(`${inv.repo}\0${grpcMethod(e.route)?.service}`)
            ? {
                contract: protos.get(
                  `${inv.repo}\0${grpcMethod(e.route)?.service}`,
                )!,
              }
            : {})),
      });
      b.edge(
        'IMPLEMENTED_BY',
        ep,
        b.node('Symbol', `${inv.repo}:${e.action_symbol}`, {
          repo: inv.repo,
          name: e.action_symbol,
        }),
      );
      for (const call of e.calls)
        b.edge(
          'CALLS',
          ep,
          b.node('Symbol', `${inv.repo}:${call}`, {
            repo: inv.repo,
            name: call,
          }),
        );
      for (const name of e.db_objects)
        b.edge(
          'USES',
          ep,
          b.node('DbObject', dbKey(inv.repo, name), {
            repo: dbKey(inv.repo, name).split(':')[0]!,
            name,
          }),
        );
    }
  }
  const join = loadOptional<{
    links: {
      endpoint_id: string;
      repo: string;
      http_call_id: string;
      match: string;
    }[];
  }>(paths.join(label), 'join');
  for (const link of join?.links ?? []) {
    const inv = inventories.find((i) => i.repo === link.repo);
    const call = inv?.http_calls?.find((h) => h.id === link.http_call_id);
    if (!call) continue;
    const props = { http_call: call.id, match: link.match };
    for (const caller of call.callers)
      b.edge(
        'CALLS',
        b.node('Component', `${link.repo}:${caller}`, {
          repo: link.repo,
          name: caller,
        }),
        ref.endpoint(link.endpoint_id),
        props,
      );
    if (call.service_symbol)
      b.edge(
        'CALLS',
        b.node('Symbol', `${link.repo}:${call.service_symbol}`, {
          repo: link.repo,
          name: call.service_symbol,
        }),
        ref.endpoint(link.endpoint_id),
        props,
      );
  }

  // Scenarios and their evidence, for verified endpoints only.
  const present: string[] = [];
  for (const row of ledger.rows) {
    if (row.status !== 'verified') continue;
    const file = loadScenarios(paths, label, row.endpoint_id);
    if (!file) {
      warnings.push(`${row.endpoint_id}: verified but has no scenario file`);
      continue;
    }
    const evidence = new Map(
      loadEvidence(paths, label, row.endpoint_id).flatMap((pack) =>
        pack.evidence.map((item) => [item.ev, { pack, item }] as const),
      ),
    );
    const cap = capName.get(file.capability);
    for (const s of file.scenarios) {
      const id = scenarioIdOf(scenarioIds, row.endpoint_id, s.title);
      if (!id) {
        warnings.push(
          `${row.endpoint_id} ${s.local_key}: no scenario id; run register-ids`,
        );
        continue;
      }
      present.push(id);
      const content: ScenarioContent = {
        scenario_id: id,
        endpoint_id: row.endpoint_id,
        capability: file.capability,
        title: s.title,
        kind: s.kind,
        status: s.status,
        source: s.source,
        confidence: s.confidence,
        steps: s.steps.map(stepLine),
        ui_routes: s.ui_routes,
        intent_ticket: s.intent?.ticket ?? null,
        intent_quote: s.intent?.quote ?? null,
      };
      const text = scenarioText(content, embedText, {
        capability: cap?.name ?? null,
        area: cap?.area ?? null,
        endpoint: endpointCall.get(row.endpoint_id) ?? null,
        types: endpointTypes.get(row.endpoint_id) ?? [],
      });
      const words = [s.title, ...content.steps].join('\n');
      const versionKey = `${id}#${shortHash(JSON.stringify([content, text]))}`;
      const v = b.node('ScenarioVersion', versionKey, {
        ...content,
        text,
        words,
        text_hash: shortHash(text),
      });
      const scen = ref.scenario(id);
      b.edge('HAS', scen, v);
      b.edge('BELONGS_TO', scen, ref.capability(file.capability));
      if (isBaseline) b.edge('INTRODUCED_IN', scen, snap);
      for (const path of s.ui_routes)
        for (const route of routesByPath.get(screenPath(path)) ?? [])
          b.edge('ON_SCREEN', v, route);
      if (s.intent) b.edge('INTENDED_BY', v, ref.ticket(s.intent.ticket));
      const cited = new Set(s.steps.flatMap((st) => st.ev));
      for (const ev of [...cited].sort()) {
        const found = evidence.get(ev);
        if (!found) continue;
        const { item, pack } = found;
        const pin = manifest.repos[item.repo];
        const ev_ = b.node('Evidence', `${label}/${row.endpoint_id}/${ev}`, {
          ev,
          endpoint_id: row.endpoint_id,
          side: pack.side,
          repo: item.repo,
          file: item.file,
          start: item.lines[0],
          end: item.lines[1],
          symbol: item.symbol,
          kind: item.kind,
          note: item.note,
          snippet: item.snippet,
          permalink: pin
            ? permalink(
                repoById(config, item.repo),
                pin.commit,
                item.file,
                item.lines[0],
                item.lines[1],
              )
            : null,
        });
        b.edge('CITES', v, ev_);
      }
    }
  }

  // The changelog of a walked snapshot: who changed what.
  const changelog = loadOptional<Changelog>(
    paths.changelogData(label),
    'changelog',
  );
  if (!isBaseline && !changelog)
    warnings.push(`${label}: no changelog.json; run kit-tools render`);
  if (changelog) addChangelog(b, changelog, snap);
  return { batch: b.build(), warnings };
}

function addChangelog(b: BatchBuilder, c: Changelog, snap: NodeRef) {
  type Section = Pick<
    Changelog['tickets'][number],
    'added' | 'changed' | 'removed'
  >;
  const scenarioEdges = (source: NodeRef, s: Section) => {
    for (const a of s.added)
      if (a.id) {
        b.edge('ADDS', source, ref.scenario(a.id));
        b.edge('INTRODUCED_IN', ref.scenario(a.id), snap);
      }
    for (const ch of s.changed)
      if (ch.after.id) {
        b.edge('CHANGES', source, ref.scenario(ch.after.id));
        b.edge('CHANGED_IN', ref.scenario(ch.after.id), snap);
      }
    for (const r of s.removed) {
      b.edge('REMOVES', source, ref.scenario(r.id), { reason: r.reason });
      b.edge('REMOVED_IN', ref.scenario(r.id), snap);
    }
  };
  for (const t of c.tickets) {
    const ticket = ref.ticket(t.key);
    scenarioEdges(ticket, t);
    for (const e of t.endpoints)
      b.edge('TOUCHED', ticket, ref.endpoint(e.endpoint_id), {
        change: e.change,
      });
    for (const m of t.mismatches)
      b.edge('MISMATCH', ticket, ref.endpoint(m.endpoint_id), {
        ticket_quote: m.ticket_quote,
        difference: m.difference,
        code_ev: m.code_ev,
      });
    for (const sha of t.commits)
      b.edge('FOR', ref.commit(sha), ticket, { link: t.link });
    for (const p of t.pull_requests) {
      const [repo, n] = p.split('#');
      if (repo && n) b.edge('IMPLEMENTS', ref.pr(repo, n), ticket);
    }
  }
  for (const u of c.untracked) {
    const change = b.node('Change', `${c.snapshot}:${u.change_ref}`, {
      ref: u.change_ref,
      change: u.change,
      snapshot: c.snapshot,
      nearest_ticket: u.nearest_ticket,
      why_not: u.why_not,
      files: [],
    });
    b.edge('IN', change, snap);
    if (/^EP-\d+$/.test(u.change_ref))
      b.edge('TOUCHED', change, ref.endpoint(u.change_ref), {
        change: u.change,
      });
    for (const commit of u.commits)
      b.edge(
        'MADE_OF',
        change,
        b.node('Commit', commit.sha, { sha: commit.sha }),
      );
    scenarioEdges(change, u);
  }
  for (const u of c.unattached) {
    const change = b.node('Change', `${c.snapshot}:${u.id}`, {
      ref: u.id,
      change: 'unattached',
      snapshot: c.snapshot,
      nearest_ticket: null,
      why_not: null,
      files: u.files,
    });
    b.edge('IN', change, snap);
    for (const commit of u.commits)
      b.edge('MADE_OF', change, ref.commit(commit.sha));
  }
  for (const t of c.tickets_without_code)
    b.edge('NO_CODE_IN', ref.ticket(t.key), snap);
  for (const r of c.removed_endpoints)
    b.edge('REMOVED_IN', ref.endpoint(r.endpoint_id), snap, {
      rename_candidate: r.rename_candidate,
    });
}

export function buildUnit(
  paths: Paths,
  config: Config,
  unit: string,
  embedText: EmbedText,
): Built {
  return unit === GLOBAL_UNIT
    ? buildGlobal(paths, config)
    : buildSnapshot(paths, config, unit, embedText);
}
