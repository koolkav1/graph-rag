import { defineStore, getActivePinia } from "pinia";
import { onScopeDispose, ref } from "vue";
import { ApiError, explainARejectedCreditNoteApi } from "../api";

/** Why the backend refused a call: its title when it gives one, else the status. */
export function reasonOf(error: unknown): string {
  if (!(error instanceof ApiError)) return "the backend could not be reached";
  const body = error.body;
  if (
    typeof body === "object" &&
    body !== null &&
    "title" in body &&
    typeof body.title === "string"
  )
    return body.title;
  return `Error ${error.status}`;
}

const PLAIN: Record<string, string> = {
  "Only paid invoices can be credited":
    "The invoice has not been paid yet. Only a paid invoice can be credited.",
  "Credit note exceeds invoice total":
    "The credit note is larger than the invoice total. Ask for at most the total.",
};

/** The backend's reason in plain words. */
export function inPlainWords(reason: string): string {
  return (
    PLAIN[reason] ?? "The backend gave a reason this screen does not know."
  );
}

/** A positive amount, or null for anything else (an empty field included). */
export function positiveAmount(value: number | string): number | null {
  const amount = typeof value === "number" ? value : Number(value);
  return value !== "" && Number.isFinite(amount) && amount > 0 ? amount : null;
}

/** What issuing the credit note came to. */
export type Attempt =
  | { kind: "issued"; id: string; amount: number }
  | { kind: "refused"; id: string; amount: number; reason: string }
  | { kind: "failed"; reason: string };

/** A refusal is the backend's answer with a 4xx status; anything else failed. */
export function isRefusal(error: unknown): boolean {
  return error instanceof ApiError && error.status >= 400 && error.status < 500;
}

/** Issues a credit note, and keeps why the backend refused it. */
export const useExplainARejectedCreditNoteStore = defineStore(
  "explain-a-rejected-credit-note",
  () => {
    const busy = ref(false);
    const attempt = ref<Attempt | null>(null);

    async function issueCreditNote(id: string, amount: number): Promise<void> {
      if (busy.value) return;
      busy.value = true;
      attempt.value = null;
      try {
        await explainARejectedCreditNoteApi.issueCreditNote({
          id,
          body: { amount },
        });
        attempt.value = { kind: "issued", id, amount };
      } catch (error) {
        attempt.value = isRefusal(error)
          ? { kind: "refused", id, amount, reason: reasonOf(error) }
          : { kind: "failed", reason: reasonOf(error) };
      } finally {
        busy.value = false;
      }
    }

    return { busy, attempt, issueCreditNote };
  },
);

/**
 * The screen's store, fresh each time the screen opens: when the screen
 * closes, the store and its state are dropped.
 */
export function useExplainARejectedCreditNote() {
  const store = useExplainARejectedCreditNoteStore();
  const pinia = getActivePinia();
  onScopeDispose(() => {
    store.$dispose();
    if (pinia) delete pinia.state.value[store.$id];
  });
  return store;
}
