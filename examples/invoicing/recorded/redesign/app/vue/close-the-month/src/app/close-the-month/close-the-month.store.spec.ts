import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, closeTheMonthApi } from '../api';
import { reasonOf, useCloseTheMonthStore } from './close-the-month.store';

describe('useCloseTheMonthStore', () => {
  beforeEach(() => setActivePinia(createPinia()));
  afterEach(() => vi.restoreAllMocks());

  it('locks the invoice it is given, busy until the answer', async () => {
    const lock = vi
      .spyOn(closeTheMonthApi, 'lockInvoice')
      .mockResolvedValue(undefined);
    const store = useCloseTheMonthStore();
    const done = store.lock('open-1');
    expect(store.busy).toBe(true);
    await done;
    expect(store.busy).toBe(false);
    expect(store.outcome).toEqual({ kind: 'locked', id: 'open-1' });
    expect(lock).toHaveBeenCalledWith({ id: 'open-1' });
  });

  it("keeps the backend's reason when it refuses", async () => {
    vi.spyOn(closeTheMonthApi, 'lockInvoice').mockRejectedValue(
      new ApiError(409, 'EP-0004', 'x', { title: 'Already locked' }),
    );
    const store = useCloseTheMonthStore();
    await store.lock('open-1');
    expect(store.outcome).toEqual({ kind: 'refused', reason: 'Already locked' });
  });
});

describe('reasonOf', () => {
  it("reads the backend's title, else its status", () => {
    expect(
      reasonOf(new ApiError(409, 'EP-0004', 'x', { title: 'Already locked' })),
    ).toBe('Already locked');
    expect(reasonOf(new ApiError(500, 'EP-0004', 'x', 'oops'))).toBe(
      'Error 500',
    );
    expect(reasonOf(new Error('offline'))).toBe(
      'the backend could not be reached',
    );
  });
});
