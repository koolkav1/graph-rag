import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, checkAnInvoiceApi, createMockApi } from "../api";
import { lookupError, useCheckAnInvoice } from "./use-check-an-invoice";

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>
    {children}
  </QueryClientProvider>
);

describe("useCheckAnInvoice", () => {
  afterEach(() => vi.restoreAllMocks());

  it("reads nothing without an id", () => {
    const read = vi.spyOn(checkAnInvoiceApi, "getInvoice");
    const { result } = renderHook(() => useCheckAnInvoice(""), { wrapper });
    expect(result.current.isFetching).toBe(false);
    expect(read).not.toHaveBeenCalled();
  });

  it("reads the invoice with the id given", async () => {
    const invoice = await createMockApi().getInvoice({ id: "inv-1" });
    vi.spyOn(checkAnInvoiceApi, "getInvoice").mockResolvedValue(invoice);
    const { result } = renderHook(() => useCheckAnInvoice("inv-1"), {
      wrapper,
    });
    await waitFor(() => expect(result.current.data).toEqual(invoice));
  });

  it("does not ask again after a 404", async () => {
    const read = vi
      .spyOn(checkAnInvoiceApi, "getInvoice")
      .mockRejectedValue(new ApiError(404, "EP-0001", "x"));
    const { result } = renderHook(() => useCheckAnInvoice("gone"), {
      wrapper,
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(read).toHaveBeenCalledTimes(1);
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
