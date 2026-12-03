import { inject } from '@angular/core';
import { patchState, signalStore, withMethods, withState } from '@ngrx/signals';
import { ApiError, CHECK_AN_INVOICE_API, type Invoice } from '../api';
import { withDevtools } from '../devtools';

/** What the screen says when a look-up fails. */
export function lookupError(error: unknown): string {
  if (error instanceof ApiError && error.status === 404)
    return 'No invoice with that id';
  if (!(error instanceof ApiError))
    return 'The invoice could not be looked up: the backend could not be reached';
  const body = error.body;
  const title =
    typeof body === 'object' &&
    body !== null &&
    'title' in body &&
    typeof body.title === 'string'
      ? body.title
      : `Error ${error.status}`;
  return `The invoice could not be looked up: ${title}`;
}

interface CheckAnInvoiceState {
  invoice: Invoice | null;
  loading: boolean;
  error: string | null;
}

const initialState: CheckAnInvoiceState = {
  invoice: null,
  loading: false,
  error: null,
};

/** The invoice looked up by its id. */
export const CheckAnInvoiceStore = signalStore(
  withDevtools('check-an-invoice'),
  withState(initialState),
  withMethods((store, api = inject(CHECK_AN_INVOICE_API)) => {
    // Only the latest look-up's answer is shown.
    let latest = 0;
    return {
      async lookUp(id: string): Promise<void> {
        const call = ++latest;
        patchState(store, { invoice: null, loading: true, error: null });
        try {
          const invoice = await api.getInvoice({ id });
          if (call === latest) patchState(store, { invoice, loading: false });
        } catch (error) {
          // A 404 is an answer: it shows at once, with no retry.
          if (call === latest)
            patchState(store, { loading: false, error: lookupError(error) });
        }
      },
    };
  }),
);
