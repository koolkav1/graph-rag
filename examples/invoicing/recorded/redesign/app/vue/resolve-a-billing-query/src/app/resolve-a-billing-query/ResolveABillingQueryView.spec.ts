import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, createMockApi, resolveABillingQueryApi } from '../api';
import type { Invoice } from '../api';
import ResolveABillingQueryView from './ResolveABillingQueryView.vue';

async function lookUp(id: string) {
  const wrapper = mount(ResolveABillingQueryView);
  await wrapper.get('input[type="search"]').setValue(id);
  await wrapper.get('form[role="search"]').trigger('submit');
  return wrapper;
}

async function credit(wrapper: ReturnType<typeof mount>, amount: string) {
  await wrapper.get('input[type="number"]').setValue(amount);
  await wrapper.get('section form').trigger('submit');
  await flushPromises();
}

describe('ResolveABillingQueryView', () => {
  beforeEach(() => setActivePinia(createPinia()));
  afterEach(() => vi.restoreAllMocks());

  it('finds the invoice and credits it', async () => {
    const invoice = await createMockApi().getInvoice({ id: 'inv-1' });
    let answer: (value: Invoice) => void = () => undefined;
    vi.spyOn(resolveABillingQueryApi, 'getInvoice').mockReturnValue(
      new Promise((resolve) => (answer = resolve)),
    );
    const issue = vi
      .spyOn(resolveABillingQueryApi, 'issueCreditNote')
      .mockResolvedValue(undefined);
    const wrapper = await lookUp('inv-1');
    expect(wrapper.get('h1').text()).toBe('Billing queries');
    expect(wrapper.get('[role="status"]').text()).toBe('Looking up the invoice');
    answer({ ...invoice, id: 'inv-1', number: 'A-0001' });
    await flushPromises();
    expect(wrapper.get('section h2').text()).toBe('Invoice A-0001');
    expect(wrapper.find('[role="status"]').exists()).toBe(false);
    await credit(wrapper, '30');
    expect(wrapper.get('[role="status"]').text()).toBe(
      'Credit note of 30.00 added to invoice A-0001',
    );
    expect(issue).toHaveBeenCalledWith({ id: 'inv-1', body: { amount: 30 } });
  });

  it("shows the backend's reason for a refused credit note", async () => {
    const invoice = await createMockApi().getInvoice({ id: 'inv-2' });
    vi.spyOn(resolveABillingQueryApi, 'getInvoice').mockResolvedValue(invoice);
    vi.spyOn(resolveABillingQueryApi, 'issueCreditNote').mockRejectedValue(
      new ApiError(400, 'EP-0002', 'x', {
        title: 'Only paid invoices can be credited',
      }),
    );
    const wrapper = await lookUp('inv-2');
    await flushPromises();
    await credit(wrapper, '10');
    expect(wrapper.get('[role="alert"]').text()).toBe(
      'The credit note was refused: Only paid invoices can be credited',
    );
  });

  it('says when no invoice has that id', async () => {
    vi.spyOn(resolveABillingQueryApi, 'getInvoice').mockRejectedValue(
      new ApiError(404, 'EP-0001', 'x'),
    );
    const wrapper = await lookUp('gone');
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toBe('No invoice with that id');
    expect(wrapper.find('section').exists()).toBe(false);
  });
});
