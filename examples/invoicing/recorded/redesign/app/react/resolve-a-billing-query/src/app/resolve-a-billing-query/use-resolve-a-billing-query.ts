import { useMutation, useQuery } from '@tanstack/react-query';
import { ApiError, resolveABillingQueryApi } from '../api';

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

/** The invoice looked up, and the credit notes issued against it. */
export function useResolveABillingQuery(id: string) {
  const invoice = useQuery({
    queryKey: ['resolve-a-billing-query', id],
    queryFn: () => resolveABillingQueryApi.getInvoice({ id }),
    enabled: id !== '',
    // A look-up reads when asked to, not when the window regains focus.
    refetchOnWindowFocus: false,
    // A 4xx is an answer: show it at once rather than ask again.
    retry: (count, error) =>
      !(error instanceof ApiError && error.status < 500) && count < 3,
  });
  const credit = useMutation({
    mutationFn: (amount: number) =>
      resolveABillingQueryApi.issueCreditNote({ id, body: { amount } }),
  });
  return { invoice, credit };
}
