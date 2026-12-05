import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  createMockApi,
  EXPLAIN_A_REJECTED_CREDIT_NOTE_API,
} from '../api';
import {
  ExplainARejectedCreditNoteStore,
  inPlainWords,
  isRefusal,
  reasonOf,
} from './explain-a-rejected-credit-note.store';

function storeWith(issueCreditNote: () => Promise<void>) {
  const api = createMockApi({ issueCreditNote: vi.fn(issueCreditNote) });
  TestBed.configureTestingModule({
    providers: [
      ExplainARejectedCreditNoteStore,
      { provide: EXPLAIN_A_REJECTED_CREDIT_NOTE_API, useValue: api },
    ],
  });
  return { api, store: TestBed.inject(ExplainARejectedCreditNoteStore) };
}

describe('reasonOf, inPlainWords and isRefusal', () => {
  it("read the backend's title and say it in plain words", () => {
    expect(reasonOf(new ApiError(400, 'EP', 'x', { title: 'No' }))).toBe('No');
    expect(reasonOf(new ApiError(500, 'EP', 'x'))).toBe('Error 500');
    expect(reasonOf(null)).toBe('the backend could not be reached');
    expect(inPlainWords('Only paid invoices can be credited')).toBe(
      'The invoice has not been paid yet. Only a paid invoice can be credited.',
    );
    expect(inPlainWords('Credit note exceeds invoice total')).toBe(
      'The credit note is larger than the invoice total. Ask for at most the total.',
    );
    expect(inPlainWords('Something else')).toBe(
      'The backend gave a reason this screen does not know.',
    );
  });

  it('count only a 4xx as a refusal', () => {
    expect(isRefusal(new ApiError(400, 'EP', 'x'))).toBe(true);
    expect(isRefusal(new ApiError(499, 'EP', 'x'))).toBe(true);
    expect(isRefusal(new ApiError(501, 'EP', 'x'))).toBe(false);
    expect(isRefusal(new ApiError(302, 'EP', 'x'))).toBe(false);
    expect(isRefusal(new Error('offline'))).toBe(false);
  });
});

describe('ExplainARejectedCreditNoteStore', () => {
  it('issues the credit note', async () => {
    const { api, store } = storeWith(() => Promise.resolve());
    const done = store.issueCreditNote({ id: 'ex-1', amount: 20 });
    expect(store.issuing()).toBe(true);
    await done;
    expect(api.issueCreditNote).toHaveBeenCalledWith({
      id: 'ex-1',
      body: { amount: 20 },
    });
    expect(store.issued()).toBe(true);
    expect(store.asked()).toEqual({ id: 'ex-1', amount: 20 });
    expect(store.refusal()).toBeNull();
    expect(store.failure()).toBeNull();
    expect(store.plainReason()).toBeNull();
  });

  it('keeps the reason for a refusal, in plain words too', async () => {
    const { store } = storeWith(() =>
      Promise.reject(
        new ApiError(400, 'EP', 'x', { title: 'Only paid invoices can be credited' }),
      ),
    );
    await store.issueCreditNote({ id: 'ex-2', amount: 50 });
    expect(store.issuing()).toBe(false);
    expect(store.issued()).toBe(false);
    expect(store.asked()).toEqual({ id: 'ex-2', amount: 50 });
    expect(store.refusal()).toBe('Only paid invoices can be credited');
    expect(store.failure()).toBeNull();
    expect(store.plainReason()).toBe(
      'The invoice has not been paid yet. Only a paid invoice can be credited.',
    );
  });

  it('keeps any other failure apart from a refusal', async () => {
    const { store } = storeWith(() => Promise.reject(new TypeError('offline')));
    await store.issueCreditNote({ id: 'ex-3', amount: 5 });
    expect(store.failure()).toBe('the backend could not be reached');
    expect(store.refusal()).toBeNull();
    expect(store.plainReason()).toBeNull();
  });

  it('issues one credit note at a time', async () => {
    let answer: () => void = () => undefined;
    const { api, store } = storeWith(
      () => new Promise<void>((resolve) => (answer = resolve)),
    );
    const first = store.issueCreditNote({ id: 'ex-4', amount: 5 });
    await store.issueCreditNote({ id: 'ex-5', amount: 6 });
    expect(api.issueCreditNote).toHaveBeenCalledTimes(1);
    answer();
    await first;
    expect(store.asked()).toEqual({ id: 'ex-4', amount: 5 });
    expect(store.issued()).toBe(true);
  });
});
