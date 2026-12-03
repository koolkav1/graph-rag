import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, checkAnInvoiceApi, createMockApi } from "../api";
import type { Invoice } from "../api";
import CheckAnInvoiceView from "./CheckAnInvoiceView.vue";

async function lookUp(id: string) {
  const wrapper = mount(CheckAnInvoiceView);
  await wrapper.get('input[type="search"]').setValue(id);
  await wrapper.get("form").trigger("submit");
  return wrapper;
}

describe("CheckAnInvoiceView", () => {
  beforeEach(() => setActivePinia(createPinia()));
  afterEach(() => vi.restoreAllMocks());

  it("shows the invoice looked up, after saying it is looking", async () => {
    const invoice = await createMockApi().getInvoice({ id: "inv-1" });
    let answer: (value: Invoice) => void = () => undefined;
    vi.spyOn(checkAnInvoiceApi, "getInvoice").mockReturnValue(
      new Promise((resolve) => (answer = resolve)),
    );
    const wrapper = await lookUp("inv-1");
    expect(wrapper.get("h1").text()).toBe("Check an invoice");
    expect(wrapper.get('[role="status"]').text()).toBe(
      "Looking up the invoice",
    );
    expect(wrapper.get("button").element.disabled).toBe(true);
    answer({ ...invoice, number: "A-0001" });
    await flushPromises();
    expect(wrapper.get("section h2").text()).toBe("Invoice A-0001");
    expect(wrapper.find('[role="status"]').exists()).toBe(false);
  });

  it("says when no invoice has that id", async () => {
    vi.spyOn(checkAnInvoiceApi, "getInvoice").mockRejectedValue(
      new ApiError(404, "EP-0001", "x"),
    );
    const wrapper = await lookUp("gone");
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toBe(
      "No invoice with that id",
    );
    expect(wrapper.find("section").exists()).toBe(false);
  });

  it("says why any other look-up failed", async () => {
    vi.spyOn(checkAnInvoiceApi, "getInvoice").mockRejectedValue(
      new ApiError(403, "EP-0001", "x", { title: "Forbidden" }),
    );
    const wrapper = await lookUp("secret");
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toBe(
      "The invoice could not be looked up: Forbidden",
    );
  });
});
