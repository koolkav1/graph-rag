import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, explainARejectedCreditNoteApi } from '../api';
import ExplainARejectedCreditNoteView from './ExplainARejectedCreditNoteView.vue';

async function attempt(id: string, amount: string) {
  const wrapper = mount(ExplainARejectedCreditNoteView);
  await wrapper.get('input[type="text"]').setValue(id);
  await wrapper.get('input[type="number"]').setValue(amount);
  await wrapper.get('form').trigger('submit');
  await flushPromises();
  return wrapper;
}

describe('ExplainARejectedCreditNoteView', () => {
  beforeEach(() => setActivePinia(createPinia()));
  afterEach(() => vi.restoreAllMocks());

  it('explains a refusal in plain words, with what was asked for', async () => {
    vi.spyOn(explainARejectedCreditNoteApi, 'issueCreditNote').mockRejectedValue(
      new ApiError(400, 'EP-0002', 'x', {
        title: 'Only paid invoices can be credited',
      }),
    );
    const wrapper = await attempt(' inv-1 ', '50');
    expect(wrapper.get('h1').text()).toBe('Rejected credit notes');
    expect(wrapper.get('section h2').text()).toBe(
      'Why the credit note was refused',
    );
    expect(wrapper.findAll('section p').map((p) => p.text())).toEqual([
      'Invoice inv-1, credit note of 50.00',
      'The invoice has not been paid yet. Only a paid invoice can be credited.',
      'The backend said: Only paid invoices can be credited',
    ]);
  });

  it('says when the credit note went through', async () => {
    vi.spyOn(explainARejectedCreditNoteApi, 'issueCreditNote').mockResolvedValue(
      undefined,
    );
    const wrapper = await attempt('inv-2', '10');
    expect(wrapper.get('[role="status"]').text()).toBe(
      'The credit note went through, so there is nothing to explain.',
    );
    expect(wrapper.find('section').exists()).toBe(false);
  });

  it('needs an id and a positive amount', async () => {
    const issue = vi.spyOn(explainARejectedCreditNoteApi, 'issueCreditNote');
    await attempt('', '5');
    await attempt('inv-3', '0');
    expect(issue).not.toHaveBeenCalled();
  });
});
