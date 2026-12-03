import { createPinia, setActivePinia } from "pinia";
import { effectScope } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, explainARejectedCreditNoteApi } from "../api";
import {
  inPlainWords,
  isRefusal,
  positiveAmount,
  reasonOf,
  useExplainARejectedCreditNote,
  useExplainARejectedCreditNoteStore,
} from "./explain-a-rejected-credit-note.store";

describe("useExplainARejectedCreditNoteStore", () => {
  beforeEach(() => setActivePinia(createPinia()));
  afterEach(() => vi.restoreAllMocks());

  it("issues the credit note against the invoice", async () => {
    const issue = vi
      .spyOn(explainARejectedCreditNoteApi, "issueCreditNote")
      .mockResolvedValue(undefined);
    const store = useExplainARejectedCreditNoteStore();
    const done = store.issueCreditNote("inv-1", 50);
    expect(store.busy).toBe(true);
    await done;
    expect(store.busy).toBe(false);
    expect(store.attempt).toEqual({ kind: "issued", id: "inv-1", amount: 50 });
    expect(issue).toHaveBeenCalledWith({ id: "inv-1", body: { amount: 50 } });
  });

  it("keeps what was asked for and why it was refused", async () => {
    vi.spyOn(
      explainARejectedCreditNoteApi,
      "issueCreditNote",
    ).mockRejectedValue(
      new ApiError(400, "EP-0002", "x", { title: "Too much" }),
    );
    const store = useExplainARejectedCreditNoteStore();
    await store.issueCreditNote("inv-1", 50);
    expect(store.attempt).toEqual({
      kind: "refused",
      id: "inv-1",
      amount: 50,
      reason: "Too much",
    });
  });

  it("tells a failure apart from a refusal", async () => {
    vi.spyOn(
      explainARejectedCreditNoteApi,
      "issueCreditNote",
    ).mockRejectedValue(new ApiError(503, "EP-0002", "x"));
    const store = useExplainARejectedCreditNoteStore();
    await store.issueCreditNote("inv-1", 50);
    expect(store.attempt).toEqual({ kind: "failed", reason: "Error 503" });
  });

  it("sends nothing while a credit note is being issued", async () => {
    const issue = vi
      .spyOn(explainARejectedCreditNoteApi, "issueCreditNote")
      .mockReturnValue(new Promise<void>(() => undefined));
    const store = useExplainARejectedCreditNoteStore();
    void store.issueCreditNote("inv-1", 50);
    await store.issueCreditNote("inv-1", 60);
    expect(issue).toHaveBeenCalledTimes(1);
  });
});

describe("useExplainARejectedCreditNote", () => {
  beforeEach(() => setActivePinia(createPinia()));
  afterEach(() => vi.restoreAllMocks());

  it("starts empty each time the screen opens", async () => {
    vi.spyOn(
      explainARejectedCreditNoteApi,
      "issueCreditNote",
    ).mockResolvedValue(undefined);
    const first = effectScope();
    const opened = first.run(() => useExplainARejectedCreditNote());
    await opened?.issueCreditNote("inv-1", 50);
    expect(opened?.attempt?.kind).toBe("issued");
    first.stop();
    const again = effectScope();
    expect(
      again.run(() => useExplainARejectedCreditNote())?.attempt,
    ).toBeNull();
    again.stop();
  });
});

describe("reasonOf, inPlainWords and positiveAmount", () => {
  it("read the backend's reason and say it plainly", () => {
    expect(
      reasonOf(
        new ApiError(400, "EP-0002", "x", {
          title: "Credit note exceeds invoice total",
        }),
      ),
    ).toBe("Credit note exceeds invoice total");
    expect(reasonOf(new ApiError(503, "EP-0002", "x"))).toBe("Error 503");
    expect(reasonOf(new Error("offline"))).toBe(
      "the backend could not be reached",
    );
    expect(inPlainWords("Only paid invoices can be credited")).toBe(
      "The invoice has not been paid yet. Only a paid invoice can be credited.",
    );
    expect(inPlainWords("Credit note exceeds invoice total")).toBe(
      "The credit note is larger than the invoice total. Ask for at most the total.",
    );
    expect(inPlainWords("Error 503")).toBe(
      "The backend gave a reason this screen does not know.",
    );
  });

  it("take only a 4xx answer as a refusal", () => {
    expect(isRefusal(new ApiError(400, "EP-0002", "x"))).toBe(true);
    expect(isRefusal(new ApiError(499, "EP-0002", "x"))).toBe(true);
    expect(isRefusal(new ApiError(500, "EP-0002", "x"))).toBe(false);
    expect(isRefusal(new Error("offline"))).toBe(false);
  });

  it("take only a positive amount", () => {
    expect(positiveAmount(5)).toBe(5);
    expect(positiveAmount("")).toBeNull();
    expect(positiveAmount(0)).toBeNull();
  });
});
