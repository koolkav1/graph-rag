'use server';

import { updateTag } from 'next/cache';
import { ApiError, closeTheMonthApi } from '../api';

/** What came of the last lock asked for. */
export type LockOutcome =
  | { kind: 'idle' }
  | { kind: 'locked'; id: string }
  | { kind: 'refused'; reason: string };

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

/** Locks one invoice by its id; other screens' copies of it are refreshed. */
export async function lockInvoice(
  _previous: LockOutcome,
  given: string,
): Promise<LockOutcome> {
  const id = typeof given === 'string' ? given.trim() : '';
  if (!id) return { kind: 'refused', reason: 'an invoice id is needed' };
  try {
    await closeTheMonthApi.lockInvoice({ id });
  } catch (error) {
    return { kind: 'refused', reason: reasonOf(error) };
  }
  updateTag(`invoice-${id}`);
  return { kind: 'locked', id };
}
