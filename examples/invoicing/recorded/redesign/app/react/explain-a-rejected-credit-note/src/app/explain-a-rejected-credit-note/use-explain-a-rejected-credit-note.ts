import { useMutation } from '@tanstack/react-query';
import { ApiError, explainARejectedCreditNoteApi } from '../api';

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
  return (
    PLAIN[reason] ?? 'The backend gave a reason this screen does not know.'
  );
}

export interface CreditNote {
  id: string;
  amount: number;
}

/** A refusal: the backend answered with a 4xx, so it has a reason to explain. */
export function isRefusal(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status >= 400 && error.status < 500;
}

/** Issues the credit note asked for; a refusal says why the backend would not. */
export function useExplainARejectedCreditNote() {
  return useMutation({
    mutationFn: ({ id, amount }: CreditNote) =>
      explainARejectedCreditNoteApi.issueCreditNote({ id, body: { amount } }),
  });
}
