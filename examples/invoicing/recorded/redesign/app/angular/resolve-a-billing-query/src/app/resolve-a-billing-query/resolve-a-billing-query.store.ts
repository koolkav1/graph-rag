import { inject } from '@angular/core';
import { patchState, signalStore, withMethods, withState } from '@ngrx/signals';
import { ApiError, RESOLVE_A_BILLING_QUERY_API, type Invoice } from '../api';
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

/** What the screen says when a look-up fails. */
export function lookupError(error: unknown): string {
  return error instanceof ApiError && error.status === 404
    ? 'No invoice with that id'
    : `The invoice could not be looked up: ${reasonOf(error)}`;
}

interface ResolveABillingQueryState {
  invoice: Invoice | null;
  loading: boolean;
  lookupError: string | null;
  /** The amount of the credit note last added to the invoice. */
  credited: number | null;
  crediting: boolean;
  creditError: string | null;
}

const noCredit = { credited: null, crediting: false, creditError: null };

const initialState: ResolveABillingQueryState = {
  invoice: null,
  loading: false,
  lookupError: null,
  ...noCredit,
};

/** The invoice a customer asks about, and the credit notes issued against it. */
export const ResolveABillingQueryStore = signalStore(
  withDevtools('resolve-a-billing-query'),
  withState(initialState),
  withMethods((store, api = inject(RESOLVE_A_BILLING_QUERY_API)) => {
    // Only the latest look-up's answer is shown.
    let latest = 0;
    return {
      /** Looks an invoice up; a new look-up clears the last credit result. */
      async lookUp(id: string): Promise<void> {
        const call = ++latest;
        patchState(store, {
          invoice: null,
          loading: true,
          lookupError: null,
          ...noCredit,
        });
        try {
          const invoice = await api.getInvoice({ id });
          if (call === latest) patchState(store, { invoice, loading: false });
        } catch (error) {
          // A 404 is an answer: it shows at once.
          if (call === latest)
            patchState(store, {
              loading: false,
              lookupError: lookupError(error),
            });
        }
      },
      /**
       * Issues a credit note of `amount` against the invoice shown. Its result
       * is dropped if another invoice is shown by the time it arrives.
       */
      async credit(amount: number): Promise<void> {
        const invoice = store.invoice();
        if (!invoice) return;
        patchState(store, { ...noCredit, crediting: true });
        try {
          await api.issueCreditNote({ id: invoice.id, body: { amount } });
          if (store.invoice() === invoice)
            patchState(store, { credited: amount, crediting: false });
        } catch (error) {
          if (store.invoice() === invoice)
            patchState(store, { crediting: false, creditError: reasonOf(error) });
        }
      },
    };
  }),
);
