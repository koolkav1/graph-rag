import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, correctAClosedMonthApi } from "../api";
import CorrectAClosedMonthView from "./CorrectAClosedMonthView.vue";

function button(wrapper: ReturnType<typeof mount>, name: string) {
  const found = wrapper.findAll("button").find((b) => b.text() === name);
  if (!found) throw new Error(`No button named ${name}`);
  return found;
}

async function show(id: string, amount?: string) {
  const wrapper = mount(CorrectAClosedMonthView);
  await wrapper.get('input[type="text"]').setValue(id);
  if (amount !== undefined)
    await wrapper.get('input[type="number"]').setValue(amount);
  return wrapper;
}

async function press(wrapper: ReturnType<typeof mount>, name: string) {
  await button(wrapper, name).trigger("submit");
  await flushPromises();
}

describe("CorrectAClosedMonthView", () => {
  beforeEach(() => setActivePinia(createPinia()));
  afterEach(() => vi.restoreAllMocks());

  it("has one Invoice id field for both actions", async () => {
    const wrapper = await show("");
    expect(wrapper.get("h1").text()).toBe("Correct a closed month");
    expect(wrapper.findAll('input[type="text"]')).toHaveLength(1);
  });

  it("locks the invoice typed in", async () => {
    const lock = vi
      .spyOn(correctAClosedMonthApi, "lockInvoice")
      .mockResolvedValue(undefined);
    const wrapper = await show(" cc-1 ");
    await press(wrapper, "Lock");
    expect(wrapper.get('[role="status"]').text()).toBe(
      "Invoice cc-1 is Locked",
    );
    expect(lock).toHaveBeenCalledWith({ id: "cc-1" });
  });

  it("issues a credit note for the invoice typed in", async () => {
    const issue = vi
      .spyOn(correctAClosedMonthApi, "issueCreditNote")
      .mockResolvedValue(undefined);
    const wrapper = await show("cc-2", "40");
    await press(wrapper, "Issue credit note");
    expect(wrapper.get('[role="status"]').text()).toBe(
      "Credit note of 40.00 added to invoice cc-2",
    );
    expect(issue).toHaveBeenCalledWith({ id: "cc-2", body: { amount: 40 } });
  });

  it("shows the backend's reason, one message at a time", async () => {
    vi.spyOn(correctAClosedMonthApi, "lockInvoice").mockRejectedValue(
      new ApiError(409, "EP-0004", "x", { title: "Already locked" }),
    );
    vi.spyOn(correctAClosedMonthApi, "issueCreditNote").mockRejectedValue(
      new ApiError(400, "EP-0002", "x", { title: "Too much" }),
    );
    const wrapper = await show("cc-3", "99");
    await press(wrapper, "Lock");
    expect(wrapper.get('[role="alert"]').text()).toBe(
      "The invoice could not be locked: Already locked",
    );
    await press(wrapper, "Issue credit note");
    expect(wrapper.findAll('[role="alert"]')).toHaveLength(1);
    expect(wrapper.get('[role="alert"]').text()).toBe(
      "The credit note was refused: Too much",
    );
  });

  it("sends nothing while the other action runs", async () => {
    let answer: () => void = () => undefined;
    vi.spyOn(correctAClosedMonthApi, "lockInvoice").mockReturnValue(
      new Promise<void>((resolve) => (answer = resolve)),
    );
    const issue = vi.spyOn(correctAClosedMonthApi, "issueCreditNote");
    const wrapper = await show("cc-5", "40");
    await press(wrapper, "Lock");
    expect(wrapper.findAll("button").map((b) => b.element.disabled)).toEqual([
      true,
      true,
    ]);
    await press(wrapper, "Issue credit note");
    expect(issue).not.toHaveBeenCalled();
    answer();
    await flushPromises();
    expect(wrapper.findAll('[role="status"]')).toHaveLength(1);
    expect(wrapper.get('[role="status"]').text()).toBe(
      "Invoice cc-5 is Locked",
    );
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.findAll("button").map((b) => b.element.disabled)).toEqual([
      false,
      false,
    ]);
  });

  it("does nothing without an id or a positive amount", async () => {
    const lock = vi.spyOn(correctAClosedMonthApi, "lockInvoice");
    const issue = vi.spyOn(correctAClosedMonthApi, "issueCreditNote");
    const wrapper = await show("", "10");
    await press(wrapper, "Lock");
    await press(wrapper, "Issue credit note");
    await wrapper.get('input[type="text"]').setValue("cc-4");
    await wrapper.get('input[type="number"]').setValue("0");
    await press(wrapper, "Issue credit note");
    expect(lock).not.toHaveBeenCalled();
    expect(issue).not.toHaveBeenCalled();
  });
});
