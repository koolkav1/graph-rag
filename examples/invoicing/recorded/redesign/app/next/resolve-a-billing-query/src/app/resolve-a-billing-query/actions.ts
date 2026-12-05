'use server';

import { updateTag } from 'next/cache';
import { ApiError, resolveABillingQueryApi } from '../api';
import { reasonOf } from './data';

/** What came of the last credit note asked for. */
export type CreditOutcome =
  | { kind: 'idle' }
  | { kind: 'credited'; amount: number }
  | { kind: 'refused'; reason: string };

/** Issues a credit note of the amount given against the invoice, then refreshes the invoice. */
export async function creditInvoice(
  _previous: CreditOutcome,
  note: { id: string; amount: number },
): Promise<CreditOutcome> {
  const id = typeof note.id === 'string' ? note.id.trim() : '';
  const amount = Number(note.amount);
  if (!id || !Number.isFinite(amount) || amount <= 0)
    return {
      kind: 'refused',
      reason: 'an invoice id and a positive amount are needed',
    };
  try {
    await resolveABillingQueryApi.issueCreditNote({ id, body: { amount } });
  } catch (error) {
    return {
      kind: 'refused',
      reason:
        error instanceof ApiError
          ? reasonOf(error)
          : 'the backend could not be reached',
    };
  }
  updateTag(`invoice-${id}`);
  return { kind: 'credited', amount };
}
