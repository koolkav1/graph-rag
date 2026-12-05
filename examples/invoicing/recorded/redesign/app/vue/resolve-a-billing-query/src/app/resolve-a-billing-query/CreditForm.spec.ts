import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import CreditForm from "./CreditForm.vue";

describe("CreditForm", () => {
  it("hands over a positive amount, and nothing else", async () => {
    const wrapper = mount(CreditForm, { props: { busy: false } });
    const form = wrapper.get("form");
    const amount = wrapper.get('input[type="number"]');
    await form.trigger("submit");
    await amount.setValue("0");
    await form.trigger("submit");
    expect(wrapper.emitted("credit")).toBeUndefined();
    await amount.setValue("30");
    await form.trigger("submit");
    expect(wrapper.emitted("credit")).toEqual([[30]]);
  });

  it("cannot be sent again while busy", () => {
    const wrapper = mount(CreditForm, { props: { busy: true } });
    expect(wrapper.get("button").text()).toBe("Credit");
    expect(wrapper.get("button").element.disabled).toBe(true);
  });
});
