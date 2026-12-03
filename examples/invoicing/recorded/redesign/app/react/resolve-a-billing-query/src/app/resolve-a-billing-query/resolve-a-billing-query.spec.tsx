import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, createMockApi, resolveABillingQueryApi } from "../api";
import { ResolveABillingQuery } from "./resolve-a-billing-query";

async function lookUp(id: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ResolveABillingQuery />
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByRole("searchbox", { name: "Invoice id" }), {
    target: { value: id },
  });
  fireEvent.click(screen.getByRole("button", { name: "Look up" }));
}

function credit(amount: string) {
  fireEvent.change(screen.getByRole("spinbutton", { name: "Amount" }), {
    target: { value: amount },
  });
  fireEvent.click(screen.getByRole("button", { name: "Credit" }));
}

describe("ResolveABillingQuery", () => {
  afterEach(() => vi.restoreAllMocks());

  it("finds the invoice and credits it", async () => {
    const invoice = await createMockApi().getInvoice({ id: "inv-1" });
    vi.spyOn(resolveABillingQueryApi, "getInvoice").mockResolvedValue({
      ...invoice,
      id: "inv-1",
      number: "A-0001",
    });
    const issue = vi
      .spyOn(resolveABillingQueryApi, "issueCreditNote")
      .mockResolvedValue(undefined);
    await lookUp("inv-1");
    expect(screen.getByRole("status").textContent).toBe(
      "Looking up the invoice",
    );
    await screen.findByRole("region", { name: "Invoice A-0001" });
    credit("30");
    expect((await screen.findByRole("status")).textContent).toBe(
      "Credit note of 30.00 added to invoice A-0001",
    );
    expect(issue).toHaveBeenCalledWith({ id: "inv-1", body: { amount: 30 } });
  });

  it("shows the backend's reason for a refused credit note", async () => {
    const invoice = await createMockApi().getInvoice({ id: "inv-2" });
    vi.spyOn(resolveABillingQueryApi, "getInvoice").mockResolvedValue(invoice);
    vi.spyOn(resolveABillingQueryApi, "issueCreditNote").mockRejectedValue(
      new ApiError(400, "EP-0002", "x", {
        title: "Only paid invoices can be credited",
      }),
    );
    await lookUp("inv-2");
    await screen.findByRole("spinbutton", { name: "Amount" });
    credit("10");
    expect((await screen.findByRole("alert")).textContent).toBe(
      "The credit note was refused: Only paid invoices can be credited",
    );
  });

  it("says when no invoice has that id", async () => {
    vi.spyOn(resolveABillingQueryApi, "getInvoice").mockRejectedValue(
      new ApiError(404, "EP-0001", "x"),
    );
    await lookUp("gone");
    expect((await screen.findByRole("alert")).textContent).toBe(
      "No invoice with that id",
    );
  });
});
