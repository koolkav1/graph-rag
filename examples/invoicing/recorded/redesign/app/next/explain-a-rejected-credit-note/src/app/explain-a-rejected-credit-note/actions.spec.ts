import { updateTag } from 'next/cache';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, explainARejectedCreditNoteApi } from '../api';
import { type CreditNote, issueNote } from './actions';

vi.mock('next/cache');

const idle = { kind: 'idle' } as const;

describe('issueNote', () => {
  afterEach(() => vi.restoreAllMocks());

  it('issues the credit note against the invoice and refreshes it', async () => {
    const issue = vi
      .spyOn(explainARejectedCreditNoteApi, 'issueCreditNote')
      .mockResolvedValue(undefined);
    expect(await issueNote(idle, { id: ' A-0001 ', amount: 50 })).toEqual({
      kind: 'issued',
      id: 'A-0001',
      amount: 50,
    });
    expect(issue).toHaveBeenCalledWith({ id: 'A-0001', body: { amount: 50 } });
    expect(updateTag).toHaveBeenCalledWith('invoice-A-0001');
  });

  it("returns a 4xx refusal with what was asked for and the backend's title, else its status", async () => {
    const issue = vi.spyOn(explainARejectedCreditNoteApi, 'issueCreditNote');
    issue.mockRejectedValueOnce(
      new ApiError(400, 'EP-0002', 'x', {
        title: 'Credit note exceeds invoice total',
      }),
    );
    expect(await issueNote(idle, { id: 'A-0002', amount: 500 })).toEqual({
      kind: 'refused',
      id: 'A-0002',
      amount: 500,
      reason: 'Credit note exceeds invoice total',
    });
    issue.mockRejectedValueOnce(new ApiError(409, 'EP-0002', 'x'));
    expect(await issueNote(idle, { id: 'A-0002', amount: 5 })).toEqual({
      kind: 'refused',
      id: 'A-0002',
      amount: 5,
      reason: 'Error 409',
    });
  });

  it('returns a 5xx or an unreachable backend as a failure, not a refusal', async () => {
    const issue = vi.spyOn(explainARejectedCreditNoteApi, 'issueCreditNote');
    issue.mockRejectedValueOnce(new ApiError(503, 'EP-0002', 'x'));
    expect(await issueNote(idle, { id: 'A-0002', amount: 5 })).toEqual({
      kind: 'failed',
      reason: 'Error 503',
    });
    issue.mockRejectedValueOnce(new Error('offline'));
    expect(await issueNote(idle, { id: 'A-0002', amount: 5 })).toEqual({
      kind: 'failed',
      reason: 'the backend could not be reached',
    });
  });

  it('calls nothing without an id and a positive amount', async () => {
    const issue = vi.spyOn(explainARejectedCreditNoteApi, 'issueCreditNote');
    const malformed = [
      { id: '', amount: 5 },
      { id: 'A-0003', amount: 0 },
      { id: 'A-0003', amount: '5' },
      { id: 7, amount: 5 },
      null,
    ] as unknown as CreditNote[];
    for (const note of malformed)
      expect(await issueNote(idle, note)).toEqual({
        kind: 'failed',
        reason: 'an invoice id and a positive amount are needed',
      });
    expect(issue).not.toHaveBeenCalled();
  });
});
