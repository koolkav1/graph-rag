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

describe('reasonOf and inPlainWords', () => {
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
});

describe('ExplainARejectedCreditNoteStore', () => {
  it('says when the credit note goes through', async () => {
    const { api, store } = storeWith(() => Promise.resolve());
    const done = store.tryCreditNote({ id: 'ex-1', amount: 20 });
    expect(store.trying()).toBe(true);
    await done;
    expect(api.issueCreditNote).toHaveBeenCalledWith({
      id: 'ex-1',
      body: { amount: 20 },
    });
    expect(store.accepted()).toBe(true);
    expect(store.reason()).toBeNull();
    expect(store.plainReason()).toBeNull();
  });

  it('keeps the reason for a refusal, in plain words too', async () => {
    const { store } = storeWith(() =>
      Promise.reject(
        new ApiError(400, 'EP', 'x', { title: 'Only paid invoices can be credited' }),
      ),
    );
    await store.tryCreditNote({ id: 'ex-2', amount: 50 });
    expect(store.trying()).toBe(false);
    expect(store.accepted()).toBe(false);
    expect(store.tried()).toEqual({ id: 'ex-2', amount: 50 });
    expect(store.reason()).toBe('Only paid invoices can be credited');
    expect(store.plainReason()).toBe(
      'The invoice has not been paid yet. Only a paid invoice can be credited.',
    );
  });
});
