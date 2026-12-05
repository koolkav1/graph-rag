import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import type { Invoice } from "../api";
import InvoiceDetails from "./InvoiceDetails.vue";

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
    const wrapper = mount(InvoiceDetails, {
      props: { invoice },
      slots: { default: "Credit form" },
    });
    expect(wrapper.get("h2").text()).toBe("Invoice A-0001");
    const rows = wrapper.findAll("tbody tr");
    expect(rows.map((row) => row.text())).toEqual([
      "Support plan100.00",
      "Setup fee50.00",
    ]);
    const text = wrapper.text();
    expect(text).toContain("Total 150.00");
    expect(text).toContain("Client A, issued on 2026-03-04");
    expect(text).toContain("Paid");
    expect(text).toContain("Credit form");
  });
});
