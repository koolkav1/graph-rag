import { updateTag } from 'next/cache';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, resolveABillingQueryApi } from '../api';
import { creditInvoice } from './actions';

vi.mock('next/cache');

const idle = { kind: 'idle' } as const;

describe('creditInvoice', () => {
  afterEach(() => vi.restoreAllMocks());

  it('issues the credit note and refreshes the invoice', async () => {
    const issue = vi
      .spyOn(resolveABillingQueryApi, 'issueCreditNote')
      .mockResolvedValue(undefined);
    expect(await creditInvoice(idle, { id: ' inv-1 ', amount: 30 })).toEqual({
      kind: 'credited',
      amount: 30,
    });
    expect(issue).toHaveBeenCalledWith({ id: 'inv-1', body: { amount: 30 } });
    expect(updateTag).toHaveBeenCalledWith('invoice-inv-1');
  });

  it("returns the backend's reason when it refuses", async () => {
    vi.spyOn(resolveABillingQueryApi, 'issueCreditNote').mockRejectedValue(
      new ApiError(400, 'EP-0002', 'x', {
        title: 'Only paid invoices can be credited',
      }),
    );
    expect(await creditInvoice(idle, { id: 'inv-1', amount: 30 })).toEqual({
      kind: 'refused',
      reason: 'Only paid invoices can be credited',
    });
  });

  it('says when the backend cannot be reached', async () => {
    vi.spyOn(resolveABillingQueryApi, 'issueCreditNote').mockRejectedValue(
      new Error('offline'),
    );
    expect(await creditInvoice(idle, { id: 'inv-1', amount: 30 })).toEqual({
      kind: 'refused',
      reason: 'the backend could not be reached',
    });
  });

  it('calls nothing without an id and a positive amount', async () => {
    const issue = vi.spyOn(resolveABillingQueryApi, 'issueCreditNote');
    expect((await creditInvoice(idle, { id: ' ', amount: 30 })).kind).toBe(
      'refused',
    );
    expect((await creditInvoice(idle, { id: 'inv-1', amount: 0 })).kind).toBe(
      'refused',
    );
    expect(issue).not.toHaveBeenCalled();
  });
});
