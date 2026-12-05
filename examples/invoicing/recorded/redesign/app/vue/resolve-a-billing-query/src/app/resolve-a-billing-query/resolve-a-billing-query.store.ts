import { defineStore, getActivePinia } from "pinia";
import { onScopeDispose, ref } from "vue";
import { ApiError, resolveABillingQueryApi } from "../api";
import type { Invoice } from "../api";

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

/** What the screen says when a look-up fails. */
export function lookupError(error: unknown): string {
  return error instanceof ApiError && error.status === 404
    ? "No invoice with that id"
    : `The invoice could not be looked up: ${reasonOf(error)}`;
}

/** What the last credit note came to. */
export type CreditOutcome =
  | { kind: "credited"; amount: number; number: string }
  | { kind: "refused"; reason: string };

/** The invoice a customer asks about, and the credit notes issued against it. */
export const useResolveABillingQueryStore = defineStore(
  "resolve-a-billing-query",
  () => {
    const invoice = ref<Invoice | null>(null);
    const looking = ref(false);
    const failure = ref<string | null>(null);
    const crediting = ref(false);
    const credit = ref<CreditOutcome | null>(null);
    // Only the latest look-up may change the screen.
    let latest = 0;

    async function lookUp(id: string): Promise<void> {
      const request = ++latest;
      looking.value = true;
      invoice.value = null;
      failure.value = null;
      credit.value = null;
      try {
        const found = await resolveABillingQueryApi.getInvoice({ id });
        if (request === latest) invoice.value = found;
      } catch (error) {
        if (request === latest) failure.value = lookupError(error);
      } finally {
        if (request === latest) looking.value = false;
      }
    }

    async function creditInvoice(amount: number): Promise<void> {
      const current = invoice.value;
      if (!current) return;
      crediting.value = true;
      credit.value = null;
      try {
        await resolveABillingQueryApi.issueCreditNote({
          id: current.id,
          body: { amount },
        });
        if (invoice.value === current)
          credit.value = { kind: "credited", amount, number: current.number };
      } catch (error) {
        if (invoice.value === current)
          credit.value = { kind: "refused", reason: reasonOf(error) };
      } finally {
        crediting.value = false;
      }
    }

    return {
      invoice,
      looking,
      failure,
      crediting,
      credit,
      lookUp,
      creditInvoice,
    };
  },
);

/**
 * The screen's store, fresh each time the screen opens: when the screen
 * closes, the store and its state are dropped.
 */
export function useResolveABillingQuery() {
  const store = useResolveABillingQueryStore();
  const pinia = getActivePinia();
  onScopeDispose(() => {
    store.$dispose();
    if (pinia) delete pinia.state.value[store.$id];
  });
  return store;
}
