import { computed, inject } from '@angular/core';
import {
  patchState,
  signalStore,
  withComputed,
  withMethods,
  withState,
} from '@ngrx/signals';
import { ApiError, EXPLAIN_A_REJECTED_CREDIT_NOTE_API } from '../api';
import { withDevtools } from '../devtools';

/** Why the backend refused a call: its title when it gives one, else the status. */
export function reasonOf(error: unknown): string {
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

const PLAIN: Record<string, string> = {
  'Only paid invoices can be credited':
    'The invoice has not been paid yet. Only a paid invoice can be credited.',
  'Credit note exceeds invoice total':
    'The credit note is larger than the invoice total. Ask for at most the total.',
};

/** The backend's reason in plain words. */
export function inPlainWords(reason: string): string {
  return PLAIN[reason] ?? 'The backend gave a reason this screen does not know.';
}

export interface CreditNote {
  id: string;
  amount: number;
}

interface ExplainARejectedCreditNoteState {
  /** The credit note last tried. */
  tried: CreditNote | null;
  trying: boolean;
  accepted: boolean;
  /** The backend's reason for refusing it. */
  reason: string | null;
}

const initialState: ExplainARejectedCreditNoteState = {
  tried: null,
  trying: false,
  accepted: false,
  reason: null,
};

/** Tries a credit note, to learn whether the backend takes it and why not. */
export const ExplainARejectedCreditNoteStore = signalStore(
  withDevtools('explain-a-rejected-credit-note'),
  withState(initialState),
  withComputed(({ reason }) => ({
    plainReason: computed(() => {
      const given = reason();
      return given === null ? null : inPlainWords(given);
    }),
  })),
  withMethods((store, api = inject(EXPLAIN_A_REJECTED_CREDIT_NOTE_API)) => ({
    async tryCreditNote(note: CreditNote): Promise<void> {
      patchState(store, { tried: note, trying: true, accepted: false, reason: null });
      try {
        await api.issueCreditNote({ id: note.id, body: { amount: note.amount } });
        patchState(store, { trying: false, accepted: true });
      } catch (error) {
        patchState(store, { trying: false, reason: reasonOf(error) });
      }
    },
  })),
);
