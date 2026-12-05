import { createPinia, setActivePinia } from "pinia";
import { effectScope } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, correctAClosedMonthApi } from "../api";
import {
  positiveAmount,
  reasonOf,
  useCorrectAClosedMonth,
  useCorrectAClosedMonthStore,
} from "./correct-a-closed-month.store";

describe("useCorrectAClosedMonthStore", () => {
  beforeEach(() => setActivePinia(createPinia()));
  afterEach(() => vi.restoreAllMocks());

  it("locks the invoice, busy until the answer", async () => {
    const lock = vi
      .spyOn(correctAClosedMonthApi, "lockInvoice")
      .mockResolvedValue(undefined);
    const store = useCorrectAClosedMonthStore();
    const done = store.lock("inv-1");
    expect(store.busy).toBe("lock");
    await done;
    expect(store.busy).toBeNull();
    expect(store.outcome).toEqual({ kind: "locked", id: "inv-1" });
    expect(lock).toHaveBeenCalledWith({ id: "inv-1" });
  });

  it("issues a credit note, replacing the earlier result", async () => {
    vi.spyOn(correctAClosedMonthApi, "lockInvoice").mockRejectedValue(
      new ApiError(409, "EP-0004", "x", { title: "Already locked" }),
    );
    const issue = vi
      .spyOn(correctAClosedMonthApi, "issueCreditNote")
      .mockResolvedValue(undefined);
    const store = useCorrectAClosedMonthStore();
    await store.lock("inv-1");
    expect(store.outcome).toEqual({
      kind: "lock-refused",
      reason: "Already locked",
    });
    await store.credit("inv-1", 40);
    expect(store.outcome).toEqual({
      kind: "credited",
      id: "inv-1",
      amount: 40,
    });
    expect(issue).toHaveBeenCalledWith({ id: "inv-1", body: { amount: 40 } });
  });

  it("starts no action while another one runs", async () => {
    let answer: () => void = () => undefined;
    vi.spyOn(correctAClosedMonthApi, "lockInvoice").mockReturnValue(
      new Promise<void>((resolve) => (answer = resolve)),
    );
    const issue = vi.spyOn(correctAClosedMonthApi, "issueCreditNote");
    const store = useCorrectAClosedMonthStore();
    const locking = store.lock("inv-1");
    await store.credit("inv-1", 40);
    expect(issue).not.toHaveBeenCalled();
    expect(store.busy).toBe("lock");
    answer();
    await locking;
    expect(store.busy).toBeNull();
    expect(store.outcome).toEqual({ kind: "locked", id: "inv-1" });
  });

  it("keeps the backend's reason for a refused credit note", async () => {
    vi.spyOn(correctAClosedMonthApi, "issueCreditNote").mockRejectedValue(
      new ApiError(400, "EP-0002", "x", { title: "Too much" }),
    );
    const store = useCorrectAClosedMonthStore();
    await store.credit("inv-1", 40);
    expect(store.outcome).toEqual({
      kind: "credit-refused",
      reason: "Too much",
    });
  });
});

describe("useCorrectAClosedMonth", () => {
  beforeEach(() => setActivePinia(createPinia()));
  afterEach(() => vi.restoreAllMocks());

  it("starts empty each time the screen opens", async () => {
    vi.spyOn(correctAClosedMonthApi, "lockInvoice").mockResolvedValue(
      undefined,
    );
    const first = effectScope();
    const opened = first.run(() => useCorrectAClosedMonth());
    await opened?.lock("inv-1");
    expect(opened?.outcome).toEqual({ kind: "locked", id: "inv-1" });
    first.stop();
    const again = effectScope();
    expect(again.run(() => useCorrectAClosedMonth())?.outcome).toBeNull();
    again.stop();
  });
});

describe("reasonOf and positiveAmount", () => {
  it("read the backend's reason and the amount typed in", () => {
    expect(reasonOf(new ApiError(500, "EP-0002", "x"))).toBe("Error 500");
    expect(reasonOf(new Error("offline"))).toBe(
      "the backend could not be reached",
    );
    expect(positiveAmount(40)).toBe(40);
    expect(positiveAmount("12.5")).toBe(12.5);
    expect(positiveAmount("")).toBeNull();
    expect(positiveAmount(0)).toBeNull();
    expect(positiveAmount("abc")).toBeNull();
  });
});
