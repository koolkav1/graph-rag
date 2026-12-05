import { computed, inject } from '@angular/core';
import {
  patchState,
  signalStore,
  withComputed,
  withMethods,
  withState,
} from '@ngrx/signals';
import { ApiError, CORRECT_A_CLOSED_MONTH_API } from '../api';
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

export interface CreditNote {
  id: string;
  amount: number;
}

interface CorrectAClosedMonthState {
  /** The invoice last locked. */
  locked: string | null;
  /** The credit note last issued. */
  credited: CreditNote | null;
  locking: boolean;
  crediting: boolean;
  lockError: string | null;
  creditError: string | null;
}

// One action runs at a time, and one result shows: each action clears the last.
const noResult = { locked: null, credited: null, lockError: null, creditError: null };

const initialState: CorrectAClosedMonthState = {
  ...noResult,
  locking: false,
  crediting: false,
};

/** Locks an invoice of a closed month, or corrects it with a credit note. */
export const CorrectAClosedMonthStore = signalStore(
  withDevtools('correct-a-closed-month'),
  withState(initialState),
  withComputed(({ locking, crediting }) => ({
    busy: computed(() => locking() || crediting()),
  })),
  withMethods((store, api = inject(CORRECT_A_CLOSED_MONTH_API)) => ({
    /** Locks an invoice, unless an action is already running. */
    async lock(id: string): Promise<void> {
      if (store.busy()) return;
      patchState(store, { ...noResult, locking: true });
      try {
        await api.lockInvoice({ id });
        patchState(store, { locked: id, locking: false });
      } catch (error) {
        patchState(store, { locking: false, lockError: reasonOf(error) });
      }
    },
    /** Issues a credit note, unless an action is already running. */
    async issueCreditNote(note: CreditNote): Promise<void> {
      if (store.busy()) return;
      patchState(store, { ...noResult, crediting: true });
      try {
        await api.issueCreditNote({ id: note.id, body: { amount: note.amount } });
        patchState(store, { credited: note, crediting: false });
      } catch (error) {
        patchState(store, { crediting: false, creditError: reasonOf(error) });
      }
    },
  })),
);
