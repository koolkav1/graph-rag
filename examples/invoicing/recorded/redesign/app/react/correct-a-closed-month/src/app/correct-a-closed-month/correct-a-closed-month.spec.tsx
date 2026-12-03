import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, correctAClosedMonthApi } from "../api";
import { amountFrom, CorrectAClosedMonth } from "./correct-a-closed-month";

function show(id: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CorrectAClosedMonth />
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByRole("textbox", { name: "Invoice id" }), {
    target: { value: id },
  });
}

function credit(amount: string) {
  fireEvent.change(screen.getByRole("spinbutton", { name: "Amount" }), {
    target: { value: amount },
  });
  fireEvent.click(screen.getByRole("button", { name: "Issue credit note" }));
}

describe("CorrectAClosedMonth", () => {
  afterEach(() => vi.restoreAllMocks());

  it("locks the invoice and says it is Locked", async () => {
    vi.spyOn(correctAClosedMonthApi, "lockInvoice").mockResolvedValue(
      undefined,
    );
    show("inv-1");
    fireEvent.click(screen.getByRole("button", { name: "Lock" }));
    expect((await screen.findByRole("status")).textContent).toBe(
      "Invoice inv-1 is Locked",
    );
  });

  it("issues a credit note against the invoice", async () => {
    const issue = vi
      .spyOn(correctAClosedMonthApi, "issueCreditNote")
      .mockResolvedValue(undefined);
    show("inv-2");
    credit("40");
    expect((await screen.findByRole("status")).textContent).toBe(
      "Credit note of 40.00 added to invoice inv-2",
    );
    expect(issue).toHaveBeenCalledWith({ id: "inv-2", body: { amount: 40 } });
  });

  it("shows the backend's reason for a refused credit note or lock", async () => {
    vi.spyOn(correctAClosedMonthApi, "issueCreditNote").mockRejectedValue(
      new ApiError(400, "EP-0002", "x", { title: "Too much" }),
    );
    vi.spyOn(correctAClosedMonthApi, "lockInvoice").mockRejectedValue(
      new ApiError(403, "EP-0004", "x"),
    );
    show("inv-3");
    credit("900");
    expect((await screen.findByRole("alert")).textContent).toBe(
      "The credit note was refused: Too much",
    );
    fireEvent.click(screen.getByRole("button", { name: "Lock" }));
    expect(
      (
        await screen.findByText("The invoice could not be locked: Error 403")
      ).getAttribute("role"),
    ).toBe("alert");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("calls nothing without an id or a positive amount", () => {
    const issue = vi.spyOn(correctAClosedMonthApi, "issueCreditNote");
    const lock = vi.spyOn(correctAClosedMonthApi, "lockInvoice");
    show(" ");
    fireEvent.click(screen.getByRole("button", { name: "Lock" }));
    credit("10");
    fireEvent.change(screen.getByRole("textbox", { name: "Invoice id" }), {
      target: { value: "inv-4" },
    });
    credit("0");
    expect(lock).not.toHaveBeenCalled();
    expect(issue).not.toHaveBeenCalled();
  });
});

describe("amountFrom", () => {
  it("reads a positive amount, else null", () => {
    const form = document.createElement("form");
    const input = document.createElement("input");
    input.name = "amount";
    form.append(input);
    for (const [value, amount] of [
      ["12.5", 12.5],
      ["0", null],
      ["", null],
      ["-3", null],
    ] as const) {
      input.value = value;
      expect(amountFrom(form)).toBe(amount);
    }
  });
});
