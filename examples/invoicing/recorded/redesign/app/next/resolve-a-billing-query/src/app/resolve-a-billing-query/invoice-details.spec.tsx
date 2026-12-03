import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Invoice } from "../api";
import { InvoiceDetails } from "./invoice-details";

const invoice: Invoice = {
  id: "inv-1",
  number: "A-0001",
  customer: "Client A",
  issuedOn: "2026-03-04",
  status: "Paid",
  total: 150,
  lines: [
    { description: "Support plan", amount: 100 },
    { description: "Setup fee", amount: 50 },
  ],
};

describe("InvoiceDetails", () => {
  it("shows each line, the total and what it is given", () => {
    render(
      <InvoiceDetails invoice={invoice}>
        <p>Credit form</p>
      </InvoiceDetails>,
    );
    const region = screen.getByRole("region", { name: "Invoice A-0001" });
    expect(screen.getByRole("row", { name: /Setup fee/ }).textContent).toBe(
      "Setup fee50.00",
    );
    expect(region.textContent).toContain("Total 150.00");
    expect(region.textContent).toContain("Paid");
    expect(region.textContent).toContain("Credit form");
  });
});
