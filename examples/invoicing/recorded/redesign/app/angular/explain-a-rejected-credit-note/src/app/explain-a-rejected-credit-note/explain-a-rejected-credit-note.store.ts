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

/** Whether the backend refused the call (a 4xx), rather than failing to answer it. */
export function isRefusal(error: unknown): boolean {
  return error instanceof ApiError && error.status >= 400 && error.status < 500;
}

export interface CreditNote {
  id: string;
  amount: number;
}

interface ExplainARejectedCreditNoteState {
  /** The credit note last asked for. */
  asked: CreditNote | null;
  issuing: boolean;
  issued: boolean;
  /** The backend's reason for refusing it (a 4xx). */
  refusal: string | null;
  /** Why the call failed in another way (a 5xx, or no answer). */
  failure: string | null;
}

const initialState: ExplainARejectedCreditNoteState = {
  asked: null,
  issuing: false,
  issued: false,
  refusal: null,
  failure: null,
};

/** Issues a credit note, and keeps the backend's reason when it refuses it. */
export const ExplainARejectedCreditNoteStore = signalStore(
  withDevtools('explain-a-rejected-credit-note'),
  withState(initialState),
  withComputed(({ refusal }) => ({
    plainReason: computed(() => {
      const given = refusal();
      return given === null ? null : inPlainWords(given);
    }),
  })),
  withMethods((store, api = inject(EXPLAIN_A_REJECTED_CREDIT_NOTE_API)) => ({
    /** Issues a credit note, unless one is already being issued. */
    async issueCreditNote(note: CreditNote): Promise<void> {
      if (store.issuing()) return;
      patchState(store, { ...initialState, asked: note, issuing: true });
      try {
        await api.issueCreditNote({ id: note.id, body: { amount: note.amount } });
        patchState(store, { issuing: false, issued: true });
      } catch (error) {
        const reason = reasonOf(error);
        patchState(
          store,
          isRefusal(error)
            ? { issuing: false, refusal: reason }
            : { issuing: false, failure: reason },
        );
      }
    },
  })),
);
