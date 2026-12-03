import { useQuery } from '@tanstack/react-query';
import { ApiError, checkAnInvoiceApi } from '../api';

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

/** The invoice with the id given; nothing is read until there is an id. */
export function useCheckAnInvoice(id: string) {
  return useQuery({
    queryKey: ['check-an-invoice', id],
    queryFn: () => checkAnInvoiceApi.getInvoice({ id }),
    enabled: id !== '',
    // A look-up reads when asked to, not when the window regains focus.
    refetchOnWindowFocus: false,
    // A 4xx is an answer: show it at once rather than ask again.
    retry: (count, error) =>
      !(error instanceof ApiError && error.status < 500) && count < 3,
  });
}
