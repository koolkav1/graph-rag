// The graph-rag kit's chat client (Phase 6). kit-tools chat-scaffold copies
// this file unchanged into the frontend, and check-chat fails the pull request
// if it is edited. It has no dependencies and makes no requests itself: the
// panel sends each request through the app's own HTTP stack, so the app's
// sign-in (and its bearer token) applies. The triage service decides what
// each caller may see; nothing here filters or trusts anything.

export type TriageOutcome =
  'bug' | 'regression' | 'feature_request' | 'works_as_designed' | 'unclear';

/** Plain words for each outcome, for the panel to show. */
export const OUTCOME_TEXT: Record<TriageOutcome, string> = {
  bug: 'This looks like a bug: the product does not do what it was specified to do.',
  regression:
    'This looks like a regression: an earlier release did what you expected.',
  feature_request:
    'This is a feature request: nothing in the product does this yet.',
  works_as_designed: 'The product works this way by design.',
  unclear: 'We need a little more detail to tell what happened.',
};

export interface ScenarioView {
  version: string;
  scenario_id: string;
  title: string;
  status: 'observed' | 'intended';
  current: boolean;
  snapshots: string[];
  observed: string;
  expected: string;
}

/** The triage service's answer to a report (POST /triage). Staff answers carry more fields. */
export interface TriageAnswer {
  outcome: TriageOutcome;
  reason: string;
  question: string | null;
  snapshot: string;
  scenarios: ScenarioView[];
  /** Internal audience only. */
  changes?: unknown[];
  similar_tickets?: {
    key: string;
    type: string | null;
    resolution: string | null;
    summary: string | null;
  }[];
  evidence?: unknown[];
}

/** What the product does on one screen (GET /screen). */
export interface ScreenAnswer {
  snapshot: string;
  route: string;
  routes: string[];
  scenarios: {
    scenario_id: string;
    title: string;
    status: 'observed' | 'intended';
    capability: string | null;
    steps: string[];
  }[];
}

export interface ChatRequest {
  method: 'GET' | 'POST';
  url: string;
  body: { report: string; snapshot?: string } | null;
}

export class ChatAnswerError extends Error {}

const trim = (base: string) => base.replace(/\/+$/, '');

/** A problem report, a request or a question about the product. */
export function triageRequest(
  baseUrl: string,
  report: string,
  snapshot?: string,
): ChatRequest {
  const text = report.trim();
  if (!text) throw new ChatAnswerError('the report is empty');
  return {
    method: 'POST',
    url: `${trim(baseUrl)}/triage`,
    body: snapshot ? { report: text, snapshot } : { report: text },
  };
}

/** "What does this screen do?" for the path the user is on, e.g. /invoices/42/credit. */
export function screenRequest(
  baseUrl: string,
  path: string,
  snapshot?: string,
): ChatRequest {
  const query = new URLSearchParams({ route: path.split(/[?#]/)[0] });
  if (snapshot) query.set('snapshot', snapshot);
  return {
    method: 'GET',
    url: `${trim(baseUrl)}/screen?${query.toString()}`,
    body: null,
  };
}

const OUTCOMES = Object.keys(OUTCOME_TEXT);
// Bracket access: Angular's strict settings (noPropertyAccessFromIndexSignature) require it.
const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

/** Check the shape of a triage answer before the panel shows it. */
export function readTriage(json: unknown): TriageAnswer {
  if (
    !isObject(json) ||
    !OUTCOMES.includes(String(json['outcome'])) ||
    typeof json['reason'] !== 'string' ||
    !Array.isArray(json['scenarios'])
  )
    throw new ChatAnswerError('the triage service gave an unexpected answer');
  return json as unknown as TriageAnswer;
}

/** Check the shape of a screen answer before the panel shows it. */
export function readScreen(json: unknown): ScreenAnswer {
  if (
    !isObject(json) ||
    typeof json['route'] !== 'string' ||
    !Array.isArray(json['scenarios'])
  )
    throw new ChatAnswerError('the triage service gave an unexpected answer');
  return json as unknown as ScreenAnswer;
}
