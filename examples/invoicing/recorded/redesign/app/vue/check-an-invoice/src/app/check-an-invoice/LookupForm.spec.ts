import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import LookupForm from "./LookupForm.vue";

describe("LookupForm", () => {
  it("hands over the id typed in, trimmed, and nothing when it is empty", async () => {
    const wrapper = mount(LookupForm, { props: { busy: false } });
    const form = wrapper.get("form");
    expect(form.attributes("role")).toBe("search");
    await form.trigger("submit");
    expect(wrapper.emitted("lookUp")).toBeUndefined();
    await wrapper.get('input[type="search"]').setValue(" inv-1 ");
    await form.trigger("submit");
    expect(wrapper.emitted("lookUp")).toEqual([["inv-1"]]);
  });

  it("cannot be sent again while busy", () => {
    const wrapper = mount(LookupForm, { props: { busy: true } });
    expect(wrapper.get("button").text()).toBe("Look up");
    expect(wrapper.get("button").element.disabled).toBe(true);
  });
});
