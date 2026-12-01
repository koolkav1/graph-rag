// Requests per endpoint from inputs/traffic.json, a person's export of access
// logs or gateway metrics. Shared by kit-graph gaps (which keeps endpoints in
// use off the retire list) and kit-tools check-roadmap (which re-checks that
// from the repo, without trusting roadmap/signals.json).

import { join } from 'node:path';
import { GRPC_WIRE_VERBS, grpcPathOf, isGrpc } from './grpc.js';
import { exists, listFiles, UserError } from './io.js';
import type { Paths } from './paths.js';
import { loadOptional } from './snapshot.js';
import type { EntryClass, Inventory, Traffic } from './types.js';

/** Route segments with parameters ("{id}", ":id") made anonymous. */
export function normaliseRoute(route: string): string[] {
  return route
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter(Boolean)
    .map((s) => (/^\{.*\}$|^:/.test(s) ? '{}' : s));
}

export interface TrafficEndpoint {
  id: string;
  verb: string;
  route: string;
}

type Entry = Traffic['endpoints'][number];

/**
 * How well a log line's route fits an endpoint's: the number of literal
 * segments that agree, or -1 when it does not fit. A concrete value in the
 * logs ("42") fits a parameter; a literal must equal a literal. A GRPC
 * endpoint fits the request its method arrives as (POST, or GET for Connect).
 */
function fit(entry: Entry, ep: TrafficEndpoint): number {
  if (entry.endpoint_id) return entry.endpoint_id === ep.id ? 1000 : -1;
  if (isGrpc(ep.verb)) {
    // Logs show a gRPC method as an HTTP request to /<package.Service>/<Method>.
    // The name is case-sensitive and whole: two literal segments when it fits.
    if (!GRPC_WIRE_VERBS.has(entry.verb!.toUpperCase())) return -1;
    return grpcPathOf(entry.route!) === ep.route ? 2 : -1;
  }
  if (entry.verb!.toUpperCase() !== ep.verb.toUpperCase()) return -1;
  const logged = normaliseRoute(entry.route!);
  const route = normaliseRoute(ep.route);
  if (logged.length !== route.length) return -1;
  let literal = 0;
  for (let i = 0; i < route.length; i++) {
    if (route[i] === '{}') continue;
    if (route[i].toLowerCase() !== logged[i].toLowerCase()) return -1;
    literal++;
  }
  return literal;
}

/** Requests per endpoint id; each entry goes to the endpoints it fits best. Entries that fit none are returned. */
export function attributeTraffic(
  traffic: Traffic,
  endpoints: TrafficEndpoint[],
): { requests: Map<string, number>; unmatched: Entry[] } {
  const requests = new Map(endpoints.map((e) => [e.id, 0]));
  const unmatched: Entry[] = [];
  for (const entry of traffic.endpoints) {
    const scored = endpoints
      .map((e) => ({ e, score: fit(entry, e) }))
      .filter((x) => x.score >= 0);
    if (!scored.length) {
      unmatched.push(entry);
      continue;
    }
    const best = Math.max(...scored.map((x) => x.score));
    for (const x of scored.filter((x) => x.score === best))
      requests.set(x.e.id, (requests.get(x.e.id) ?? 0) + entry.requests);
  }
  return { requests, unmatched };
}

export function loadTraffic(paths: Paths): Traffic | null {
  const t = loadOptional<Traffic>(paths.traffic, 'traffic');
  for (const [i, e] of (t?.endpoints ?? []).entries())
    if (!e.endpoint_id && !(e.verb && e.route != null))
      throw new UserError(
        `inputs/traffic.json endpoints[${i}] names neither endpoint_id nor verb and route`,
      );
  return t;
}

/** Every endpoint of a snapshot, from its inventory files, with its entry class. */
export function snapshotEndpoints(
  paths: Paths,
  snapshot: string,
): Map<string, TrafficEndpoint & { entry_class: EntryClass; repo: string }> {
  const out = new Map<
    string,
    TrafficEndpoint & { entry_class: EntryClass; repo: string }
  >();
  const dir = paths.inventoryDir(snapshot);
  for (const f of listFiles(dir)) {
    if (!f.endsWith('.json') || f === 'join.json' || f.includes('/')) continue;
    const inv = loadOptional<Inventory>(join(dir, f), 'inventory');
    for (const e of inv?.endpoints ?? [])
      if (e.id)
        out.set(e.id, {
          id: e.id,
          verb: e.verb,
          route: e.route,
          entry_class: e.entry_class,
          repo: inv!.repo,
        });
  }
  return out;
}

export const trafficExists = (paths: Paths) => exists(paths.traffic);
