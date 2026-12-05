import { defineStore, getActivePinia } from "pinia";
import { onScopeDispose, ref } from "vue";
import { ApiError, closeTheMonthApi } from "../api";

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

/** What the last lock came to: the invoice locked, or why it was refused. */
export type LockOutcome =
  { kind: "locked"; id: string } | { kind: "refused"; reason: string };

/** Locks the month's invoices one id at a time. */
export const useCloseTheMonthStore = defineStore("close-the-month", () => {
  const busy = ref(false);
  const outcome = ref<LockOutcome | null>(null);

  async function lock(id: string): Promise<void> {
    busy.value = true;
    outcome.value = null;
    try {
      await closeTheMonthApi.lockInvoice({ id });
      outcome.value = { kind: "locked", id };
    } catch (error) {
      outcome.value = { kind: "refused", reason: reasonOf(error) };
    } finally {
      busy.value = false;
    }
  }

  return { busy, outcome, lock };
});

/**
 * The screen's store, fresh each time the screen opens: when the screen
 * closes, the store and its state are dropped.
 */
export function useCloseTheMonth() {
  const store = useCloseTheMonthStore();
  const pinia = getActivePinia();
  onScopeDispose(() => {
    store.$dispose();
    if (pinia) delete pinia.state.value[store.$id];
  });
  return store;
}
