import { inject } from '@angular/core';
import { patchState, signalStore, withMethods, withState } from '@ngrx/signals';
import { ApiError, CLOSE_THE_MONTH_API } from '../api';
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

interface CloseTheMonthState {
  /** The invoice last locked. */
  locked: string | null;
  locking: boolean;
  /** Why the last lock was refused. */
  error: string | null;
}

const initialState: CloseTheMonthState = {
  locked: null,
  locking: false,
  error: null,
};

/** Locks the month's invoices one id at a time. */
export const CloseTheMonthStore = signalStore(
  withDevtools('close-the-month'),
  withState(initialState),
  withMethods((store, api = inject(CLOSE_THE_MONTH_API)) => ({
    async lock(id: string): Promise<void> {
      patchState(store, { locked: null, locking: true, error: null });
      try {
        await api.lockInvoice({ id });
        patchState(store, { locked: id, locking: false });
      } catch (error) {
        patchState(store, { locking: false, error: reasonOf(error) });
      }
    },
  })),
);
