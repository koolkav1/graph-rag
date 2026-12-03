import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Invoice } from "../api";
import { InvoiceSummary } from "./invoice-summary";

const invoice: Invoice = {
  id: "inv-1",
  number: "A-0001",
  customer: "Client A",
  issuedOn: "2026-03-02",
  status: "Paid",
  total: 120,
  lines: [],
};

describe("InvoiceSummary", () => {
  it("shows the invoice's customer, status, date and total", () => {
    render(<InvoiceSummary invoice={invoice} />);
    const region = screen.getByRole("region", { name: "Invoice A-0001" });
    for (const text of ["Client A", "Paid", "2026-03-02", "120.00"])
      expect(region.textContent).toContain(text);
  });
});
