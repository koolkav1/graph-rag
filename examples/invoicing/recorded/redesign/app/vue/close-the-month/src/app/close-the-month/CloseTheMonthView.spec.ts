import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, closeTheMonthApi } from '../api';
import CloseTheMonthView from './CloseTheMonthView.vue';

async function lock(id: string) {
  const wrapper = mount(CloseTheMonthView);
  await wrapper.get('input[type="text"]').setValue(id);
  await wrapper.get('form').trigger('submit');
  await flushPromises();
  return wrapper;
}

describe('CloseTheMonthView', () => {
  beforeEach(() => setActivePinia(createPinia()));
  afterEach(() => vi.restoreAllMocks());

  it('locks the invoice typed in and says it is Locked', async () => {
    const call = vi
      .spyOn(closeTheMonthApi, 'lockInvoice')
      .mockResolvedValue(undefined);
    const wrapper = await lock(' open-1 ');
    expect(wrapper.get('h1').text()).toBe('Close the month');
    expect(wrapper.get('[role="status"]').text()).toBe(
      'Invoice open-1 is Locked',
    );
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(call).toHaveBeenCalledWith({ id: 'open-1' });
  });

  it("shows the backend's reason when it refuses", async () => {
    vi.spyOn(closeTheMonthApi, 'lockInvoice').mockRejectedValue(
      new ApiError(409, 'EP-0004', 'x', { title: 'Already locked' }),
    );
    const wrapper = await lock('open-1');
    expect(wrapper.get('[role="alert"]').text()).toBe(
      'The invoice could not be locked: Already locked',
    );
    expect(wrapper.find('[role="status"]').exists()).toBe(false);
  });

  it('does nothing without an id', async () => {
    const call = vi.spyOn(closeTheMonthApi, 'lockInvoice');
    await lock('  ');
    expect(call).not.toHaveBeenCalled();
  });

  it('disables Lock while the call is in flight', async () => {
    vi.spyOn(closeTheMonthApi, 'lockInvoice').mockReturnValue(
      new Promise<void>(() => undefined),
    );
    const wrapper = await lock('open-1');
    expect(wrapper.get('button').element.disabled).toBe(true);
  });
});
