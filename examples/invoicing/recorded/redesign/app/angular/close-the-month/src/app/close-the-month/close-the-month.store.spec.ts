import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { ApiError, CLOSE_THE_MONTH_API, createMockApi } from '../api';
import { CloseTheMonthStore, reasonOf } from './close-the-month.store';

function storeWith(lockInvoice: () => Promise<void>) {
  const api = createMockApi({ lockInvoice: vi.fn(lockInvoice) });
  TestBed.configureTestingModule({
    providers: [CloseTheMonthStore, { provide: CLOSE_THE_MONTH_API, useValue: api }],
  });
  return { api, store: TestBed.inject(CloseTheMonthStore) };
}

describe('reasonOf', () => {
  it("reads the backend's title, else the status", () => {
    expect(reasonOf(new ApiError(409, 'EP', 'x', { title: 'Already locked' }))).toBe(
      'Already locked',
    );
    expect(reasonOf(new ApiError(500, 'EP', 'x', 'oops'))).toBe('Error 500');
    expect(reasonOf(new Error('offline'))).toBe(
      'the backend could not be reached',
    );
  });
});

describe('CloseTheMonthStore', () => {
  it('locks an invoice by its id', async () => {
    const { api, store } = storeWith(() => Promise.resolve());
    const done = store.lock('cm-1');
    expect(store.locking()).toBe(true);
    await done;
    expect(api.lockInvoice).toHaveBeenCalledWith({ id: 'cm-1' });
    expect(store.locked()).toBe('cm-1');
    expect(store.locking()).toBe(false);
    expect(store.error()).toBeNull();
  });

  it('says why a lock was refused', async () => {
    const { store } = storeWith(() =>
      Promise.reject(new ApiError(403, 'EP', 'x', { title: 'Forbidden' })),
    );
    await store.lock('cm-2');
    expect(store.locked()).toBeNull();
    expect(store.locking()).toBe(false);
    expect(store.error()).toBe('Forbidden');
  });
});
