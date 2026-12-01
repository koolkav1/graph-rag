// Phase 6: use cases and user jobs derived from the capabilities. The facts
// per capability (roles, endpoints, screens, scenarios, tickets, clients) are
// gathered here by script; the job-analyst role only groups them into jobs
// and names them, quoting scenarios and tickets; check-jobs re-checks every
// quote and id. Only roadmap items a person accepted shape the jobs: an
// accepted retire item removes what it retires, an accepted merge keeps its
// capabilities in one job, and nothing undecided counts (approvedRoadmap).

import { readFileSync } from 'node:fs';
import { loadConfig } from './config.js';
import { scenarioIndex } from './design.js';
import { exists, toJson, UserError } from './io.js';
import type { Paths } from './paths.js';
import { loadIssues, ticketText } from './phase2.js';
import { approvedRoadmap, loadSignals, quoteIn } from './roadmap.js';
import { loadChecked, loadInventories, loadTaxonomy } from './snapshot.js';
import type { JobInputs, Jobs, Quote } from './types.js';
import { validate } from './schemas.js';

export const loadJobs = (paths: Paths) => loadChecked<Jobs>(paths.jobs, 'jobs');
export const loadJobInputs = (paths: Paths) =>
  loadChecked<JobInputs>(paths.jobInputs, 'job-inputs');

const sorted = (xs: Iterable<string>) => [...new Set(xs)].sort();

/** What the job-analyst reads, from the gap signals, the inventory and the accepted roadmap. */
export function jobInputs(paths: Paths): JobInputs {
  if (!exists(paths.gapSignals))
    throw new UserError(
      'roadmap/signals.json not found; Phase 5 comes first (prompts/phase5-roadmap.md)',
    );
  const signals = loadSignals(paths);
  const snapshot = signals.snapshot;
  const config = loadConfig(paths);
  const approved = approvedRoadmap(paths);

  // Accepted retire items: a whole capability, or the endpoints they name.
  const retiredCaps = new Map<string, string>();
  const retiredEndpoints = new Map<string, string>();
  for (const i of approved.filter((x) => x.type === 'retire')) {
    const whole =
      !i.evidence.endpoints.length ||
      i.evidence.signals.some((s) => s.startsWith('single_client:'));
    if (whole && i.capability) retiredCaps.set(i.capability, i.id);
    else for (const e of i.evidence.endpoints) retiredEndpoints.set(e, i.id);
  }
  const merges = approved
    .filter((x) => x.type === 'merge')
    .map((i) => ({
      item: i.id,
      scenarios: sorted(i.evidence.scenarios),
      capabilities: sorted(
        [
          i.capability,
          ...i.evidence.scenarios.map(
            (s) => signals.scenarios[s]?.capability ?? null,
          ),
        ].filter((c): c is string => !!c),
      ),
    }));

  // Roles and open endpoints from the inventory: auth per endpoint.
  const auth = new Map<string, string[]>();
  for (const inv of loadInventories(paths, config, snapshot))
    for (const e of inv.endpoints ?? []) if (e.id) auth.set(e.id, e.auth);
  // Capabilities with no scenarios still belong in the taxonomy.
  const names = new Map<string, { name: string; area: string }>();
  if (exists(paths.taxonomy(snapshot)))
    for (const a of loadTaxonomy(paths, snapshot).areas)
      for (const c of a.capabilities)
        names.set(`${a.slug}.${c.slug}`, { name: c.name, area: a.name });

  const capabilities: JobInputs['capabilities'] = [];
  const excluded: JobInputs['excluded'] = [];
  for (const c of [...signals.capabilities].sort((a, b) =>
    a.key < b.key ? -1 : 1,
  )) {
    if (retiredCaps.has(c.key)) {
      excluded.push({
        capability: c.key,
        why: `retired by ${retiredCaps.get(c.key)}, accepted on the roadmap`,
      });
      continue;
    }
    const endpoints = c.endpoints.filter((e) => !retiredEndpoints.has(e));
    if (c.endpoints.length && !endpoints.length) {
      excluded.push({
        capability: c.key,
        why: `every endpoint is retired by ${sorted(c.endpoints.map((e) => retiredEndpoints.get(e)!)).join(', ')}, accepted on the roadmap`,
      });
      continue;
    }
    const scenarios = c.scenarios
      .filter(
        (s) => !retiredEndpoints.has(signals.scenarios[s]?.endpoint_id ?? ''),
      )
      .map((s) => ({
        id: s,
        title: signals.scenarios[s]?.title ?? s,
        status: signals.scenarios[s]?.status ?? null,
      }));
    const eps = endpoints.map((e) => ({
      id: e,
      call: signals.endpoints[e]?.call ?? e,
      entry_class: signals.endpoints[e]?.entry_class ?? 'unknown',
      screens: sorted(signals.endpoints[e]?.screens ?? []),
    }));
    const tickets = Object.entries(signals.tickets)
      .filter(([, t]) => t.capabilities.includes(c.key))
      .map(([k]) => k);
    capabilities.push({
      key: c.key,
      name: c.name ?? names.get(c.key)?.name ?? null,
      area: c.area ?? names.get(c.key)?.area ?? null,
      roles: sorted(endpoints.flatMap((e) => auth.get(e) ?? [])),
      // No endpoints means no sign-in a role could require.
      open:
        !endpoints.length || endpoints.some((e) => !(auth.get(e) ?? []).length),
      endpoints: eps,
      screens: sorted(eps.flatMap((e) => e.screens)),
      scenarios,
      tickets: sorted(tickets),
      clients: sorted([
        ...c.clients,
        ...tickets
          .map((t) => signals.tickets[t].client)
          .filter((x): x is string => !!x),
      ]),
    });
  }
  const out: JobInputs = {
    snapshot,
    roadmap: {
      retired_capabilities: sorted(retiredCaps.keys()),
      retired_endpoints: sorted(retiredEndpoints.keys()),
      merges,
    },
    capabilities,
    excluded,
  };
  const invalid = validate('job-inputs', out);
  if (invalid.length)
    throw new Error(
      `inputs.json would not match its schema: ${invalid.join('; ')}`,
    );
  return out;
}

/** "any" is the role of a job whose capabilities have an endpoint that needs none. */
export const ANY_ROLE = 'any';

/** Every problem with redesign/jobs/jobs.json, judged against the inputs, the scenarios and Jira. */
export function checkJobs(
  paths: Paths,
  o: { current: boolean } = { current: true },
): string[] {
  const problems: string[] = [];
  // With `current`, the inputs must be what job-inputs gives now. Without
  // it (ci on a pull request that does not change redesign/jobs/), the jobs
  // are judged against the inputs as committed: a later roadmap decision
  // or gap analysis makes them fall behind, which status reports, but does
  // not fail that pull request.
  const committed =
    !o.current && exists(paths.jobInputs) ? loadJobInputs(paths) : null;
  const now = committed ?? jobInputs(paths);
  if (!exists(paths.jobInputs))
    problems.push(
      'redesign/jobs/inputs.json is missing; run kit-tools job-inputs',
    );
  else if (o.current && readFileSync(paths.jobInputs, 'utf8') !== toJson(now))
    problems.push(
      'redesign/jobs/inputs.json differs from what job-inputs gives now (the roadmap or signals changed); run kit-tools job-inputs and the job-analyst again',
    );
  if (!exists(paths.jobs)) return problems;
  const jobs = loadJobs(paths);
  if (jobs.snapshot !== now.snapshot)
    problems.push(
      `jobs are for ${jobs.snapshot}, but the inputs are for ${now.snapshot}`,
    );
  const caps = new Map(now.capabilities.map((c) => [c.key, c]));
  const excluded = new Map(now.excluded.map((e) => [e.capability, e.why]));
  const scenarios = scenarioIndex(paths, now.snapshot);
  const issues = exists(paths.issues) ? loadIssues(paths) : new Map();
  const placed = new Set<string>();
  const keys = new Set<string>();

  const checkQuote = (
    at: string,
    q: Quote,
    scenariosOk: Set<string>,
    tickets: Set<string>,
  ) => {
    if (scenariosOk.has(q.source)) {
      const s = scenarios.get(q.source);
      if (!s)
        problems.push(
          `${at}: scenario ${q.source} has no scenario file entry in ${now.snapshot}`,
        );
      else if (!quoteIn(q.quote, s.text))
        problems.push(`${at}: "${q.quote}" is not in scenario ${q.source}`);
    } else if (tickets.has(q.source)) {
      const issue = issues.get(q.source);
      if (!issue)
        problems.push(`${at}: ticket ${q.source} is not in jira/issues.json`);
      else if (!quoteIn(q.quote, ticketText(issue)))
        problems.push(`${at}: "${q.quote}" is not in ticket ${q.source}`);
    } else
      problems.push(
        `${at}: a quote's source ${q.source} is not a scenario or ticket of the job's capabilities`,
      );
  };

  for (const job of jobs.jobs) {
    const at = `job "${job.key}"`;
    if (keys.has(job.key)) problems.push(`${at}: key used twice`);
    keys.add(job.key);
    const own = job.capabilities
      .map((k) => {
        if (excluded.has(k))
          problems.push(`${at}: ${k} is left out: ${excluded.get(k)}`);
        else if (!caps.has(k))
          problems.push(`${at}: no capability ${k} in the inputs`);
        placed.add(k);
        return caps.get(k);
      })
      .filter((c): c is NonNullable<typeof c> => !!c);
    const roles = new Set(own.flatMap((c) => c.roles));
    if (job.role === ANY_ROLE) {
      if (!own.some((c) => c.open))
        problems.push(
          `${at}: role "any", but every endpoint of its capabilities needs one of ${[...roles].join(', ')}`,
        );
    } else if (!roles.has(job.role))
      problems.push(
        `${at}: role "${job.role}" is not a role of its capabilities' endpoints (${[...roles].join(', ') || 'none'}; use "${ANY_ROLE}" when no role is needed)`,
      );
    const ownScenarios = new Set(
      own.flatMap((c) => c.scenarios.map((s) => s.id)),
    );
    const ownTickets = new Set(own.flatMap((c) => c.tickets));
    const useKeys = new Set<string>();
    for (const u of job.use_cases) {
      const uat = `${at} use case "${u.key}"`;
      if (useKeys.has(u.key)) problems.push(`${uat}: key used twice`);
      useKeys.add(u.key);
      for (const s of u.scenarios)
        if (!ownScenarios.has(s))
          problems.push(
            `${uat}: scenario ${s} is not in the job's capabilities`,
          );
      for (const q of u.quotes)
        checkQuote(uat, q, new Set(u.scenarios), ownTickets);
    }
    for (const q of job.quotes) checkQuote(at, q, ownScenarios, ownTickets);
  }
  for (const s of jobs.set_aside) {
    if (!caps.has(s.capability) && !excluded.has(s.capability))
      problems.push(`set_aside names unknown capability ${s.capability}`);
    if (placed.has(s.capability))
      problems.push(`${s.capability} is in a job and also set aside`);
    placed.add(s.capability);
  }
  for (const c of now.capabilities)
    if (!placed.has(c.key))
      problems.push(`${c.key} is neither in a job nor set aside with a reason`);
  for (const m of now.roadmap.merges)
    if (
      !jobs.jobs.some((j) =>
        m.capabilities.every((c) => j.capabilities.includes(c)),
      )
    )
      problems.push(
        `${m.item} (an accepted merge) joins ${m.capabilities.join(' and ')}, so one job holds them all`,
      );
  return problems;
}
