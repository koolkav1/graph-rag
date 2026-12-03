import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, closeTheMonthApi } from "../api";
import { reasonOf, useCloseTheMonth } from "./use-close-the-month";

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>
    {children}
  </QueryClientProvider>
);

describe("useCloseTheMonth", () => {
  afterEach(() => vi.restoreAllMocks());

  it("locks the invoice it is given", async () => {
    const lock = vi
      .spyOn(closeTheMonthApi, "lockInvoice")
      .mockResolvedValue(undefined);
    const { result } = renderHook(() => useCloseTheMonth(), { wrapper });
    act(() => result.current.mutate("open-1"));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(lock).toHaveBeenCalledWith({ id: "open-1" });
  });
});

describe("reasonOf", () => {
  it("reads the backend's title, else its status", () => {
    expect(
      reasonOf(new ApiError(409, "EP-0004", "x", { title: "Already locked" })),
    ).toBe("Already locked");
    expect(reasonOf(new ApiError(500, "EP-0004", "x", "oops"))).toBe(
      "Error 500",
    );
    expect(reasonOf(new Error("offline"))).toBe(
      "the backend could not be reached",
    );
  });
});
