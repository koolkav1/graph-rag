'use server';

import { updateTag } from 'next/cache';
import { ApiError, explainARejectedCreditNoteApi } from '../api';

/** A credit note asked for against an invoice. */
export interface CreditNote {
  id: string;
  amount: number;
}

/** Whether the backend took the credit note, and why not when it refused it. */
export type AttemptOutcome =
  | { kind: 'idle' }
  | { kind: 'accepted' }
  | { kind: 'refused'; id: string; amount: number; reason: string };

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

/** Tries the credit note, to learn whether the backend takes it and why not. */
export async function tryCreditNote(
  _previous: AttemptOutcome,
  note: CreditNote,
): Promise<AttemptOutcome> {
  const id = typeof note.id === 'string' ? note.id.trim() : '';
  const amount = Number(note.amount);
  if (!id || !Number.isFinite(amount) || amount <= 0)
    return {
      kind: 'refused',
      id,
      amount: 0,
      reason: 'an invoice id and a positive amount are needed',
    };
  try {
    await explainARejectedCreditNoteApi.issueCreditNote({ id, body: { amount } });
  } catch (error) {
    return { kind: 'refused', id, amount, reason: reasonOf(error) };
  }
  updateTag(`invoice-${id}`);
  return { kind: 'accepted' };
}
