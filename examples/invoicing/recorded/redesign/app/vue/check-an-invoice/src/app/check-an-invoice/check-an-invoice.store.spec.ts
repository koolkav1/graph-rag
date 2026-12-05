import { createPinia, setActivePinia } from "pinia";
import { effectScope } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, checkAnInvoiceApi, createMockApi } from "../api";
import type { Invoice } from "../api";
import {
  lookupError,
  useCheckAnInvoice,
  useCheckAnInvoiceStore,
} from "./check-an-invoice.store";

describe("useCheckAnInvoiceStore", () => {
  beforeEach(() => setActivePinia(createPinia()));
  afterEach(() => vi.restoreAllMocks());

  it("reads nothing until asked", () => {
    const read = vi.spyOn(checkAnInvoiceApi, "getInvoice");
    const store = useCheckAnInvoiceStore();
    expect(store.looking).toBe(false);
    expect(store.invoice).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it("reads the invoice with the id given", async () => {
    const invoice = await createMockApi().getInvoice({ id: "inv-1" });
    const read = vi
      .spyOn(checkAnInvoiceApi, "getInvoice")
      .mockResolvedValue(invoice);
    const store = useCheckAnInvoiceStore();
    const done = store.lookUp("inv-1");
    expect(store.looking).toBe(true);
    await done;
    expect(store.looking).toBe(false);
    expect(store.invoice).toEqual(invoice);
    expect(read).toHaveBeenCalledWith({ id: "inv-1" });
  });

  it("asks once on a 404 and says so", async () => {
    const read = vi
      .spyOn(checkAnInvoiceApi, "getInvoice")
      .mockRejectedValue(new ApiError(404, "EP-0001", "x"));
    const store = useCheckAnInvoiceStore();
    await store.lookUp("gone");
    expect(store.failure).toBe("No invoice with that id");
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("keeps only the latest look-up", async () => {
    const invoice = await createMockApi().getInvoice({ id: "inv-2" });
    let answerFirst: (value: Invoice) => void = () => undefined;
    vi.spyOn(checkAnInvoiceApi, "getInvoice")
      .mockReturnValueOnce(new Promise((resolve) => (answerFirst = resolve)))
      .mockResolvedValueOnce(invoice);
    const store = useCheckAnInvoiceStore();
    const first = store.lookUp("inv-1");
    await store.lookUp("inv-2");
    answerFirst({ ...invoice, number: "STALE" });
    await first;
    expect(store.invoice).toEqual(invoice);
  });
});

describe("lookupError", () => {
  it("says there is no such invoice on a 404, else why the read failed", () => {
    expect(lookupError(new ApiError(404, "EP-0001", "x"))).toBe(
      "No invoice with that id",
    );
    expect(
      lookupError(new ApiError(403, "EP-0001", "x", { title: "Forbidden" })),
    ).toBe("The invoice could not be looked up: Forbidden");
    expect(lookupError(new ApiError(500, "EP-0001", "x"))).toBe(
      "The invoice could not be looked up: Error 500",
    );
    expect(lookupError(new Error("offline"))).toBe(
      "The invoice could not be looked up: the backend could not be reached",
    );
  });
});

describe("useCheckAnInvoice", () => {
  beforeEach(() => setActivePinia(createPinia()));
  afterEach(() => vi.restoreAllMocks());

  it("starts empty each time the screen opens", async () => {
    vi.spyOn(checkAnInvoiceApi, "getInvoice").mockResolvedValue(
      await createMockApi().getInvoice({ id: "inv-1" }),
    );
    const first = effectScope();
    const opened = first.run(() => useCheckAnInvoice());
    await opened?.lookUp("inv-1");
    expect(opened?.invoice).not.toBeNull();
    first.stop();
    const again = effectScope();
    expect(again.run(() => useCheckAnInvoice())?.invoice).toBeNull();
    again.stop();
  });
});
