'use server';

import { updateTag } from 'next/cache';
import { ApiError, correctAClosedMonthApi } from '../api';

/** Lock the invoice, or issue a credit note against it. */
export type Correction =
  | { kind: 'lock'; id: string }
  | { kind: 'credit'; id: string; amount: number };

/** What came of the last correction; one result shows at a time. */
export type CorrectionOutcome =
  | { kind: 'idle' }
  | { kind: 'locked'; id: string }
  | { kind: 'credited'; id: string; amount: number }
  | { kind: 'refused'; correction: Correction['kind']; reason: string };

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

/** Carries out the correction asked for; other screens' copies of the invoice are refreshed. */
export async function correctInvoice(
  _previous: CorrectionOutcome,
  given: Correction,
): Promise<CorrectionOutcome> {
  const kind = given.kind === 'credit' ? 'credit' : 'lock';
  const id = typeof given.id === 'string' ? given.id.trim() : '';
  const amount = given.kind === 'credit' ? Number(given.amount) : 1;
  if (!id || !Number.isFinite(amount) || amount <= 0)
    return {
      kind: 'refused',
      correction: kind,
      reason: 'an invoice id and a positive amount are needed',
    };
  try {
    const outcome = await apply(
      kind === 'lock' ? { kind, id } : { kind, id, amount },
    );
    updateTag(`invoice-${id}`);
    return outcome;
  } catch (error) {
    return { kind: 'refused', correction: kind, reason: reasonOf(error) };
  }
}
