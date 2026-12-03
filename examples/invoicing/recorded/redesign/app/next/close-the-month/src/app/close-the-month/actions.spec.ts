import { updateTag } from 'next/cache';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, closeTheMonthApi } from '../api';
import { lockInvoice } from './actions';

vi.mock('next/cache');

const idle = { kind: 'idle' } as const;

describe('lockInvoice', () => {
  afterEach(() => vi.restoreAllMocks());

  it('locks the invoice and refreshes it', async () => {
    const lock = vi
      .spyOn(closeTheMonthApi, 'lockInvoice')
      .mockResolvedValue(undefined);
    expect(await lockInvoice(idle, ' open-1 ')).toEqual({
      kind: 'locked',
      id: 'open-1',
    });
    expect(lock).toHaveBeenCalledWith({ id: 'open-1' });
    expect(updateTag).toHaveBeenCalledWith('invoice-open-1');
  });

  it("returns the backend's title, else its status", async () => {
    const lock = vi.spyOn(closeTheMonthApi, 'lockInvoice');
    lock.mockRejectedValueOnce(
      new ApiError(409, 'EP-0004', 'x', { title: 'Already locked' }),
    );
    expect(await lockInvoice(idle, 'a-1')).toEqual({
      kind: 'refused',
      reason: 'Already locked',
    });
    lock.mockRejectedValueOnce(new ApiError(500, 'EP-0004', 'x', 'oops'));
    expect(await lockInvoice(idle, 'a-1')).toEqual({
      kind: 'refused',
      reason: 'Error 500',
    });
    lock.mockRejectedValueOnce(new Error('offline'));
    expect(await lockInvoice(idle, 'a-1')).toEqual({
      kind: 'refused',
      reason: 'the backend could not be reached',
    });
  });

  it('calls nothing without an id', async () => {
    const lock = vi.spyOn(closeTheMonthApi, 'lockInvoice');
    expect((await lockInvoice(idle, ' ')).kind).toBe('refused');
    expect(lock).not.toHaveBeenCalled();
  });
});
