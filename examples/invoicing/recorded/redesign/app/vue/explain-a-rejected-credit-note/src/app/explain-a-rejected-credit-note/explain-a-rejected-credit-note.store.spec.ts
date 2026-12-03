import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, explainARejectedCreditNoteApi } from '../api';
import {
  inPlainWords,
  positiveAmount,
  reasonOf,
  useExplainARejectedCreditNoteStore,
} from './explain-a-rejected-credit-note.store';

describe('useExplainARejectedCreditNoteStore', () => {
  beforeEach(() => setActivePinia(createPinia()));
  afterEach(() => vi.restoreAllMocks());

  it('tries the credit note against the invoice', async () => {
    const issue = vi
      .spyOn(explainARejectedCreditNoteApi, 'issueCreditNote')
      .mockResolvedValue(undefined);
    const store = useExplainARejectedCreditNoteStore();
    const done = store.tryCreditNote('inv-1', 50);
    expect(store.busy).toBe(true);
    await done;
    expect(store.busy).toBe(false);
    expect(store.attempt).toEqual({ kind: 'accepted' });
    expect(issue).toHaveBeenCalledWith({ id: 'inv-1', body: { amount: 50 } });
  });

  it('keeps what was asked for and why it was refused', async () => {
    vi.spyOn(explainARejectedCreditNoteApi, 'issueCreditNote').mockRejectedValue(
      new ApiError(400, 'EP-0002', 'x', { title: 'Too much' }),
    );
    const store = useExplainARejectedCreditNoteStore();
    await store.tryCreditNote('inv-1', 50);
    expect(store.attempt).toEqual({
      kind: 'refused',
      id: 'inv-1',
      amount: 50,
      reason: 'Too much',
    });
  });
});

describe('reasonOf, inPlainWords and positiveAmount', () => {
  it("read the backend's reason and say it plainly", () => {
    expect(
      reasonOf(
        new ApiError(400, 'EP-0002', 'x', {
          title: 'Credit note exceeds invoice total',
        }),
      ),
    ).toBe('Credit note exceeds invoice total');
    expect(reasonOf(new ApiError(503, 'EP-0002', 'x'))).toBe('Error 503');
    expect(reasonOf(new Error('offline'))).toBe(
      'the backend could not be reached',
    );
    expect(inPlainWords('Only paid invoices can be credited')).toBe(
      'The invoice has not been paid yet. Only a paid invoice can be credited.',
    );
    expect(inPlainWords('Credit note exceeds invoice total')).toBe(
      'The credit note is larger than the invoice total. Ask for at most the total.',
    );
    expect(inPlainWords('Error 503')).toBe(
      'The backend gave a reason this screen does not know.',
    );
  });

  it('take only a positive amount', () => {
    expect(positiveAmount(5)).toBe(5);
    expect(positiveAmount('')).toBeNull();
    expect(positiveAmount(0)).toBeNull();
  });
});
