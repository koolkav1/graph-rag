import { defineStore } from 'pinia';
import { ref } from 'vue';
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

/** A positive amount, or null for anything else (an empty field included). */
export function positiveAmount(value: number | string): number | null {
  const amount = typeof value === 'number' ? value : Number(value);
  return value !== '' && Number.isFinite(amount) && amount > 0 ? amount : null;
}

/** What trying the credit note came to. */
export type Attempt =
  | { kind: 'accepted' }
  | { kind: 'refused'; id: string; amount: number; reason: string };

/** Tries a credit note, to learn whether the backend takes it and why not. */
export const useExplainARejectedCreditNoteStore = defineStore(
  'explain-a-rejected-credit-note',
  () => {
    const busy = ref(false);
    const attempt = ref<Attempt | null>(null);

    async function tryCreditNote(id: string, amount: number): Promise<void> {
      busy.value = true;
      attempt.value = null;
      try {
        await explainARejectedCreditNoteApi.issueCreditNote({
          id,
          body: { amount },
        });
        attempt.value = { kind: 'accepted' };
      } catch (error) {
        attempt.value = { kind: 'refused', id, amount, reason: reasonOf(error) };
      } finally {
        busy.value = false;
      }
    }

    return { busy, attempt, tryCreditNote };
  },
);
