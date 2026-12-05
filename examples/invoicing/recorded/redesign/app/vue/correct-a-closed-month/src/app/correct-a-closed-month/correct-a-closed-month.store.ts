import { defineStore, getActivePinia } from "pinia";
import { onScopeDispose, ref } from "vue";
import { ApiError, correctAClosedMonthApi } from "../api";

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

/** A positive amount, or null for anything else (an empty field included). */
export function positiveAmount(value: number | string): number | null {
  const amount = typeof value === "number" ? value : Number(value);
  return value !== "" && Number.isFinite(amount) && amount > 0 ? amount : null;
}

/** What the last action came to; one result shows at a time. */
export type Correction =
  | { kind: "locked"; id: string }
  | { kind: "credited"; id: string; amount: number }
  | { kind: "lock-refused"; reason: string }
  | { kind: "credit-refused"; reason: string };

/**
 * Locks an invoice of a closed month, or issues a credit note against it:
 * one action at a time, so the result shown is always the last action's.
 */
export const useCorrectAClosedMonthStore = defineStore(
  "correct-a-closed-month",
  () => {
    const busy = ref<"lock" | "credit" | null>(null);
    const outcome = ref<Correction | null>(null);

    async function lock(id: string): Promise<void> {
      if (busy.value) return;
      busy.value = "lock";
      outcome.value = null;
      try {
        await correctAClosedMonthApi.lockInvoice({ id });
        outcome.value = { kind: "locked", id };
      } catch (error) {
        outcome.value = { kind: "lock-refused", reason: reasonOf(error) };
      } finally {
        busy.value = null;
      }
    }

    async function credit(id: string, amount: number): Promise<void> {
      if (busy.value) return;
      busy.value = "credit";
      outcome.value = null;
      try {
        await correctAClosedMonthApi.issueCreditNote({ id, body: { amount } });
        outcome.value = { kind: "credited", id, amount };
      } catch (error) {
        outcome.value = { kind: "credit-refused", reason: reasonOf(error) };
      } finally {
        busy.value = null;
      }
    }

    return { busy, outcome, lock, credit };
  },
);

/**
 * The screen's store, fresh each time the screen opens: when the screen
 * closes, the store and its state are dropped.
 */
export function useCorrectAClosedMonth() {
  const store = useCorrectAClosedMonthStore();
  const pinia = getActivePinia();
  onScopeDispose(() => {
    store.$dispose();
    if (pinia) delete pinia.state.value[store.$id];
  });
  return store;
}
