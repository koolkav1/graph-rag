import { createPinia, setActivePinia } from "pinia";
import { effectScope } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, createMockApi, resolveABillingQueryApi } from "../api";
import {
  lookupError,
  reasonOf,
  useResolveABillingQuery,
  useResolveABillingQueryStore,
} from "./resolve-a-billing-query.store";

describe("useResolveABillingQueryStore", () => {
  beforeEach(() => setActivePinia(createPinia()));
  afterEach(() => vi.restoreAllMocks());

  it("credits nothing before an invoice is found", async () => {
    const issue = vi.spyOn(resolveABillingQueryApi, "issueCreditNote");
    await useResolveABillingQueryStore().creditInvoice(10);
    expect(issue).not.toHaveBeenCalled();
  });

  it("looks the invoice up, then credits it", async () => {
    const invoice = await createMockApi().getInvoice({ id: "inv-1" });
    vi.spyOn(resolveABillingQueryApi, "getInvoice").mockResolvedValue(invoice);
    const issue = vi
      .spyOn(resolveABillingQueryApi, "issueCreditNote")
      .mockResolvedValue(undefined);
    const store = useResolveABillingQueryStore();
    const done = store.lookUp("inv-1");
    expect(store.looking).toBe(true);
    await done;
    expect(store.looking).toBe(false);
    expect(store.invoice).toEqual(invoice);
    await store.creditInvoice(25);
    expect(issue).toHaveBeenCalledWith({
      id: invoice.id,
      body: { amount: 25 },
    });
    expect(store.credit).toEqual({
      kind: "credited",
      amount: 25,
      number: invoice.number,
    });
  });

  it("keeps why a look-up or a credit note failed", async () => {
    const invoice = await createMockApi().getInvoice({ id: "inv-2" });
    const read = vi
      .spyOn(resolveABillingQueryApi, "getInvoice")
      .mockRejectedValueOnce(new ApiError(404, "EP-0001", "x"))
      .mockResolvedValueOnce(invoice);
    vi.spyOn(resolveABillingQueryApi, "issueCreditNote").mockRejectedValue(
      new ApiError(400, "EP-0002", "x", { title: "Too much" }),
    );
    const store = useResolveABillingQueryStore();
    await store.lookUp("gone");
    expect(store.failure).toBe("No invoice with that id");
    expect(read).toHaveBeenCalledTimes(1);
    await store.lookUp("inv-2");
    expect(store.failure).toBeNull();
    await store.creditInvoice(999);
    expect(store.credit).toEqual({ kind: "refused", reason: "Too much" });
    await store.lookUp("inv-2");
    expect(store.credit).toBeNull();
  });
});

describe("reasonOf and lookupError", () => {
  it("say why, from the backend's title or status", () => {
    const refused = new ApiError(400, "EP-0002", "x", { title: "Too much" });
    expect(reasonOf(refused)).toBe("Too much");
    expect(reasonOf(new ApiError(500, "EP-0002", "x"))).toBe("Error 500");
    expect(reasonOf(new Error("offline"))).toBe(
      "the backend could not be reached",
    );
    expect(lookupError(new ApiError(404, "EP-0001", "x"))).toBe(
      "No invoice with that id",
    );
    expect(lookupError(refused)).toBe(
      "The invoice could not be looked up: Too much",
    );
  });
});

describe("useResolveABillingQuery", () => {
  beforeEach(() => setActivePinia(createPinia()));
  afterEach(() => vi.restoreAllMocks());

  it("starts empty each time the screen opens", async () => {
    vi.spyOn(resolveABillingQueryApi, "getInvoice").mockResolvedValue(
      await createMockApi().getInvoice({ id: "inv-1" }),
    );
    const first = effectScope();
    const opened = first.run(() => useResolveABillingQuery());
    await opened?.lookUp("inv-1");
    expect(opened?.invoice).not.toBeNull();
    first.stop();
    const again = effectScope();
    expect(again.run(() => useResolveABillingQuery())?.invoice).toBeNull();
    again.stop();
  });
});
