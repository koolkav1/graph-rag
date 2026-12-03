import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, explainARejectedCreditNoteApi } from "../api";
import {
  creditNoteFrom,
  ExplainARejectedCreditNote,
} from "./explain-a-rejected-credit-note";

function attempt(id: string, amount: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ExplainARejectedCreditNote />
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByRole("textbox", { name: "Invoice id" }), {
    target: { value: id },
  });
  fireEvent.change(screen.getByRole("spinbutton", { name: "Amount" }), {
    target: { value: amount },
  });
  fireEvent.click(screen.getByRole("button", { name: "Try the credit note" }));
}

describe("ExplainARejectedCreditNote", () => {
  afterEach(() => vi.restoreAllMocks());

  it("explains a refusal in plain words, with what was asked for", async () => {
    vi.spyOn(
      explainARejectedCreditNoteApi,
      "issueCreditNote",
    ).mockRejectedValue(
      new ApiError(400, "EP-0002", "x", {
        title: "Only paid invoices can be credited",
      }),
    );
    attempt("inv-1", "50");
    const why = await screen.findByRole("region", {
      name: "Why the credit note was refused",
    });
    expect(why.textContent).toContain("Invoice inv-1, credit note of 50.00");
    expect(why.textContent).toContain("The invoice has not been paid yet.");
    expect(why.textContent).toContain(
      "The backend said: Only paid invoices can be credited",
    );
  });

  it("says when the credit note went through", async () => {
    vi.spyOn(
      explainARejectedCreditNoteApi,
      "issueCreditNote",
    ).mockResolvedValue(undefined);
    attempt("inv-2", "10");
    expect((await screen.findByRole("status")).textContent).toBe(
      "The credit note went through, so there is nothing to explain.",
    );
    expect(screen.queryByRole("region")).toBeNull();
  });
});

describe("creditNoteFrom", () => {
  it("needs an id and a positive amount", () => {
    const form = document.createElement("form");
    const id = document.createElement("input");
    id.name = "id";
    const amount = document.createElement("input");
    amount.name = "amount";
    form.append(id, amount);
    id.value = " inv-1 ";
    amount.value = "5";
    expect(creditNoteFrom(form)).toEqual({ id: "inv-1", amount: 5 });
    amount.value = "0";
    expect(creditNoteFrom(form)).toBeNull();
    id.value = "";
    amount.value = "5";
    expect(creditNoteFrom(form)).toBeNull();
  });
});
