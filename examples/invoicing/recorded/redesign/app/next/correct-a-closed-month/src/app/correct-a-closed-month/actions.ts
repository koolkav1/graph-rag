'use server';

import { updateTag } from 'next/cache';
import { ApiError, correctAClosedMonthApi } from '../api';

/** Lock the invoice, or issue a credit note against it. */
export type Correction =
  { kind: 'lock'; id: string } | { kind: 'credit'; id: string; amount: number };

/** What came of the last correction; one result shows at a time. */
export type CorrectionOutcome =
  | { kind: 'idle' }
  | { kind: 'locked'; id: string }
  | { kind: 'credited'; id: string; amount: number }
  | { kind: 'refused'; correction: Correction['kind']; reason: string }
  | { kind: 'invalid' };

/** Why the backend refused a call: its title when it gives one, else the status. */
function reasonOf(error: unknown): string {
  if (!(error instanceof ApiError)) return 'the backend could not be reached';
  const body = error.body;
  if (
    typeof body === 'object' &&
    body !== null &&
    'title' in body &&
    typeof body.title === 'string'
  )
    return body.title;
  return `Error ${error.status}`;
}

async function apply(correction: Correction): Promise<CorrectionOutcome> {
  const { id } = correction;
  if (correction.kind === 'lock') {
    await correctAClosedMonthApi.lockInvoice({ id });
    return { kind: 'locked', id };
  }
  const { amount } = correction;
  await correctAClosedMonthApi.issueCreditNote({ id, body: { amount } });
  return { kind: 'credited', id, amount };
}

/**
 * The correction exactly as asked for, or null: a Server Action is a public
 * endpoint, so anything that is not a lock or a credit note with an invoice id
 * (and a positive amount) is refused, never guessed at.
 */
function correctionOf(given: unknown): Correction | null {
  if (typeof given !== 'object' || given === null) return null;
  const { kind, id, amount } = given as Record<string, unknown>;
  const invoice = typeof id === 'string' ? id.trim() : '';
  if (!invoice) return null;
  if (kind === 'lock') return { kind, id: invoice };
  if (
    kind === 'credit' &&
    typeof amount === 'number' &&
    Number.isFinite(amount) &&
    amount > 0
  )
    return { kind, id: invoice, amount };
  return null;
}

/** Carries out the correction asked for; other screens' copies of the invoice are refreshed. */
export async function correctInvoice(
  _previous: CorrectionOutcome,
  given: Correction,
): Promise<CorrectionOutcome> {
  const correction = correctionOf(given);
  if (!correction) return { kind: 'invalid' };
  try {
    const outcome = await apply(correction);
    updateTag(`invoice-${correction.id}`);
    return outcome;
  } catch (error) {
    return {
      kind: 'refused',
      correction: correction.kind,
      reason: reasonOf(error),
    };
  }
}
