'use server';

import { updateTag } from 'next/cache';
import { ApiError, explainARejectedCreditNoteApi } from '../api';

/** A credit note asked for against an invoice. */
export interface CreditNote {
  id: string;
  amount: number;
}

/**
 * What came of the credit note: issued; refused by the backend (a 4xx, which
 * the screen explains); or not issued for another reason (a 5xx, the backend
 * unreachable, or a request without an id and a positive amount).
 */
export type IssueOutcome =
  | { kind: 'idle' }
  | { kind: 'issued'; id: string; amount: number }
  | { kind: 'refused'; id: string; amount: number; reason: string }
  | { kind: 'failed'; reason: string };

/** Why a call failed: the backend's title when it gives one, else the status. */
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

/** Issues the credit note asked for; a refusal comes back with the backend's reason. */
export async function issueNote(
  _previous: IssueOutcome,
  note: CreditNote,
): Promise<IssueOutcome> {
  const id = typeof note?.id === 'string' ? note.id.trim() : '';
  const amount = typeof note?.amount === 'number' ? note.amount : NaN;
  if (!id || !Number.isFinite(amount) || amount <= 0)
    return {
      kind: 'failed',
      reason: 'an invoice id and a positive amount are needed',
    };
  try {
    await explainARejectedCreditNoteApi.issueCreditNote({
      id,
      body: { amount },
    });
  } catch (error) {
    const refused =
      error instanceof ApiError && error.status >= 400 && error.status < 500;
    return refused
      ? { kind: 'refused', id, amount, reason: reasonOf(error) }
      : { kind: 'failed', reason: reasonOf(error) };
  }
  updateTag(`invoice-${id}`);
  return { kind: 'issued', id, amount };
}
