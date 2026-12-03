import { defineStore, getActivePinia } from "pinia";
import { onScopeDispose, ref } from "vue";
import { ApiError, checkAnInvoiceApi } from "../api";
import type { Invoice } from "../api";

/** What the screen says when a look-up fails. */
export function lookupError(error: unknown): string {
  if (error instanceof ApiError && error.status === 404)
    return "No invoice with that id";
  if (!(error instanceof ApiError))
    return "The invoice could not be looked up: the backend could not be reached";
  const body = error.body;
  const title =
    typeof body === "object" &&
    body !== null &&
    "title" in body &&
    typeof body.title === "string"
      ? body.title
      : `Error ${error.status}`;
  return `The invoice could not be looked up: ${title}`;
}

/** The invoice looked up by its id, and why a look-up failed. */
export const useCheckAnInvoiceStore = defineStore("check-an-invoice", () => {
  const invoice = ref<Invoice | null>(null);
  const looking = ref(false);
  const failure = ref<string | null>(null);
  // Only the latest look-up may change the screen.
  let latest = 0;

  async function lookUp(id: string): Promise<void> {
    const request = ++latest;
    looking.value = true;
    invoice.value = null;
    failure.value = null;
    try {
      const found = await checkAnInvoiceApi.getInvoice({ id });
      if (request === latest) invoice.value = found;
    } catch (error) {
      if (request === latest) failure.value = lookupError(error);
    } finally {
      if (request === latest) looking.value = false;
    }
  }

  return { invoice, looking, failure, lookUp };
});

/**
 * The screen's store, fresh each time the screen opens: when the screen
 * closes, the store and its state are dropped.
 */
export function useCheckAnInvoice() {
  const store = useCheckAnInvoiceStore();
  const pinia = getActivePinia();
  onScopeDispose(() => {
    store.$dispose();
    if (pinia) delete pinia.state.value[store.$id];
  });
  return store;
}
