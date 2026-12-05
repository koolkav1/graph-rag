import { updateTag } from 'next/cache';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, correctAClosedMonthApi } from '../api';
import { type Correction, correctInvoice } from './actions';

vi.mock('next/cache');

const idle = { kind: 'idle' } as const;

describe('correctInvoice', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.mocked(updateTag).mockClear();
  });

  it('locks the invoice and refreshes it', async () => {
    const lock = vi
      .spyOn(correctAClosedMonthApi, 'lockInvoice')
      .mockResolvedValue(undefined);
    expect(await correctInvoice(idle, { kind: 'lock', id: ' cc-1 ' })).toEqual({
      kind: 'locked',
      id: 'cc-1',
    });
    expect(lock).toHaveBeenCalledWith({ id: 'cc-1' });
    expect(updateTag).toHaveBeenCalledWith('invoice-cc-1');
  });

  it('issues a credit note against the invoice', async () => {
    const issue = vi
      .spyOn(correctAClosedMonthApi, 'issueCreditNote')
      .mockResolvedValue(undefined);
    expect(
      await correctInvoice(idle, { kind: 'credit', id: 'cc-2', amount: 40 }),
    ).toEqual({ kind: 'credited', id: 'cc-2', amount: 40 });
    expect(issue).toHaveBeenCalledWith({ id: 'cc-2', body: { amount: 40 } });
  });

  it("returns the backend's title, else its status, naming the correction", async () => {
    vi.spyOn(correctAClosedMonthApi, 'issueCreditNote').mockRejectedValue(
      new ApiError(400, 'EP-0002', 'x', {
        title: 'Only paid invoices can be credited',
      }),
    );
    vi.spyOn(correctAClosedMonthApi, 'lockInvoice').mockRejectedValue(
      new ApiError(503, 'EP-0004', 'x'),
    );
    expect(
      await correctInvoice(idle, { kind: 'credit', id: 'cc-3', amount: 5 }),
    ).toEqual({
      kind: 'refused',
      correction: 'credit',
      reason: 'Only paid invoices can be credited',
    });
    expect(await correctInvoice(idle, { kind: 'lock', id: 'cc-3' })).toEqual({
      kind: 'refused',
      correction: 'lock',
      reason: 'Error 503',
    });
  });

  it('says when the backend cannot be reached', async () => {
    vi.spyOn(correctAClosedMonthApi, 'lockInvoice').mockRejectedValue(
      new Error('offline'),
    );
    expect(await correctInvoice(idle, { kind: 'lock', id: 'cc-4' })).toEqual({
      kind: 'refused',
      correction: 'lock',
      reason: 'the backend could not be reached',
    });
  });

  it('refuses anything but a lock or a credit note with valid fields, calling nothing', async () => {
    const issue = vi.spyOn(correctAClosedMonthApi, 'issueCreditNote');
    const lock = vi.spyOn(correctAClosedMonthApi, 'lockInvoice');
    const malformed = [
      { kind: 'lock', id: ' ' },
      { kind: 'lock', id: 7 },
      { kind: 'credit', id: 'cc-5', amount: -1 },
      { kind: 'credit', id: 'cc-5', amount: 0 },
      { kind: 'credit', id: 'cc-5', amount: '40' },
      { kind: 'credit', id: 'cc-5', amount: Number.NaN },
      { kind: 'credit', id: 'cc-5' },
      { kind: 'Lock', id: 'cc-5' },
      { kind: 'delete', id: 'cc-5' },
      { id: 'cc-5' },
      { id: 'cc-5', amount: 40 },
      null,
      'lock',
    ] as unknown as Correction[];
    for (const given of malformed)
      expect(await correctInvoice(idle, given)).toEqual({ kind: 'invalid' });
    expect(lock).not.toHaveBeenCalled();
    expect(issue).not.toHaveBeenCalled();
    expect(updateTag).not.toHaveBeenCalled();
  });
});
