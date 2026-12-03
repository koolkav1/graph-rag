import { updateTag } from 'next/cache';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, explainARejectedCreditNoteApi } from '../api';
import { tryCreditNote } from './actions';

vi.mock('next/cache');

const idle = { kind: 'idle' } as const;

describe('tryCreditNote', () => {
  afterEach(() => vi.restoreAllMocks());

  it('tries the credit note against the invoice', async () => {
    const issue = vi
      .spyOn(explainARejectedCreditNoteApi, 'issueCreditNote')
      .mockResolvedValue(undefined);
    expect(await tryCreditNote(idle, { id: ' inv-1 ', amount: 50 })).toEqual({
      kind: 'accepted',
    });
    expect(issue).toHaveBeenCalledWith({ id: 'inv-1', body: { amount: 50 } });
    expect(updateTag).toHaveBeenCalledWith('invoice-inv-1');
  });

  it("returns what was asked for with the backend's title, else its status", async () => {
    const issue = vi.spyOn(explainARejectedCreditNoteApi, 'issueCreditNote');
    issue.mockRejectedValueOnce(
      new ApiError(400, 'EP-0002', 'x', {
        title: 'Credit note exceeds invoice total',
      }),
    );
    expect(await tryCreditNote(idle, { id: 'inv-2', amount: 500 })).toEqual({
      kind: 'refused',
      id: 'inv-2',
      amount: 500,
      reason: 'Credit note exceeds invoice total',
    });
    issue.mockRejectedValueOnce(new ApiError(503, 'EP-0002', 'x'));
    expect((await tryCreditNote(idle, { id: 'inv-2', amount: 5 })).kind).toBe(
      'refused',
    );
    issue.mockRejectedValueOnce(new Error('offline'));
    expect(await tryCreditNote(idle, { id: 'inv-2', amount: 5 })).toMatchObject({
      reason: 'the backend could not be reached',
    });
  });

  it('calls nothing without an id and a positive amount', async () => {
    const issue = vi.spyOn(explainARejectedCreditNoteApi, 'issueCreditNote');
    await tryCreditNote(idle, { id: '', amount: 5 });
    await tryCreditNote(idle, { id: 'inv-3', amount: 0 });
    expect(issue).not.toHaveBeenCalled();
  });
});
