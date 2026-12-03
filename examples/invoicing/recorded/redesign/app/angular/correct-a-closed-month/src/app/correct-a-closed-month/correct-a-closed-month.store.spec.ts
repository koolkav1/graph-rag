import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  CORRECT_A_CLOSED_MONTH_API,
  createMockApi,
  type ApiClient,
} from '../api';
import { CorrectAClosedMonthStore, reasonOf } from './correct-a-closed-month.store';

function storeWith(overrides: Partial<ApiClient> = {}) {
  const api = createMockApi({
    lockInvoice: vi.fn(() => Promise.resolve()),
    issueCreditNote: vi.fn(() => Promise.resolve()),
    ...overrides,
  });
  TestBed.configureTestingModule({
    providers: [
      CorrectAClosedMonthStore,
      { provide: CORRECT_A_CLOSED_MONTH_API, useValue: api },
    ],
  });
  return { api, store: TestBed.inject(CorrectAClosedMonthStore) };
}

const refused = (title: string) =>
  Promise.reject(new ApiError(400, 'EP', 'x', { title }));

describe('reasonOf', () => {
  it("reads the backend's title, else the status", () => {
    expect(reasonOf(new ApiError(400, 'EP', 'x', { title: 'No' }))).toBe('No');
    expect(reasonOf(new ApiError(503, 'EP', 'x', ['no title']))).toBe('Error 503');
    expect(reasonOf(undefined)).toBe('the backend could not be reached');
  });
});

describe('CorrectAClosedMonthStore', () => {
  it('locks an invoice', async () => {
    const { api, store } = storeWith();
    const done = store.lock('cc-1');
    expect(store.locking()).toBe(true);
    await done;
    expect(api.lockInvoice).toHaveBeenCalledWith({ id: 'cc-1' });
    expect(store.locked()).toBe('cc-1');
    expect(store.locking()).toBe(false);
  });

  it('issues a credit note, clearing the last lock', async () => {
    const { api, store } = storeWith();
    await store.lock('cc-1');
    const done = store.issueCreditNote({ id: 'cc-1', amount: 40 });
    expect(store.crediting()).toBe(true);
    expect(store.locked()).toBeNull();
    await done;
    expect(api.issueCreditNote).toHaveBeenCalledWith({
      id: 'cc-1',
      body: { amount: 40 },
    });
    expect(store.credited()).toEqual({ id: 'cc-1', amount: 40 });
  });

  it('says why each action was refused', async () => {
    const { store } = storeWith({
      lockInvoice: () => refused('Forbidden'),
      issueCreditNote: () => refused('Only paid invoices can be credited'),
    });
    await store.lock('cc-2');
    expect(store.lockError()).toBe('Forbidden');
    await store.issueCreditNote({ id: 'cc-2', amount: 5 });
    expect(store.lockError()).toBeNull();
    expect(store.creditError()).toBe('Only paid invoices can be credited');
    expect(store.crediting()).toBe(false);
  });
});
