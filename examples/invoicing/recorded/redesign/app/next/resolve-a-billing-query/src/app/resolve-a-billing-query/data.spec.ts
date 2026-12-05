import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, resolveABillingQueryApi, createMockApi } from '../api';
import { loadInvoice, lookUpInvoice, lookupError, reasonOf } from './data';

vi.mock('next/cache');

describe('loadInvoice', () => {
  afterEach(() => vi.restoreAllMocks());

  it('reads the invoice with the id given', async () => {
    const invoice = await createMockApi().getInvoice({ id: 'inv-1' });
    const read = vi
      .spyOn(resolveABillingQueryApi, 'getInvoice')
      .mockResolvedValue(invoice);
    expect(await loadInvoice('inv-1')).toEqual({ found: true, invoice });
    expect(read).toHaveBeenCalledWith({ id: 'inv-1' });
  });

  it("returns the backend's refusal", async () => {
    vi.spyOn(resolveABillingQueryApi, 'getInvoice').mockRejectedValue(
      new ApiError(404, 'EP-0001', 'x', { title: 'Not Found' }),
    );
    expect(await loadInvoice('missing-1')).toEqual({
      found: false,
      status: 404,
      reason: 'Not Found',
    });
  });

  it('throws when the backend cannot be reached', async () => {
    vi.spyOn(resolveABillingQueryApi, 'getInvoice').mockRejectedValue(
      new Error('offline'),
    );
    await expect(loadInvoice('inv-1')).rejects.toThrow('offline');
  });
});

describe('lookUpInvoice', () => {
  afterEach(() => vi.restoreAllMocks());

  it('returns the invoice or the refusal as loadInvoice does', async () => {
    const invoice = await createMockApi().getInvoice({ id: 'inv-1' });
    vi.spyOn(resolveABillingQueryApi, 'getInvoice').mockResolvedValue(invoice);
    expect(await lookUpInvoice('inv-1')).toEqual({ found: true, invoice });
  });

  it('returns a backend that cannot be reached as an answer, and reads again next time', async () => {
    const read = vi
      .spyOn(resolveABillingQueryApi, 'getInvoice')
      .mockRejectedValueOnce(new Error('offline'));
    expect(await lookUpInvoice('down-1')).toEqual({
      found: false,
      status: 0,
      reason: 'the backend could not be reached',
    });
    const invoice = await createMockApi().getInvoice({ id: 'down-1' });
    read.mockResolvedValueOnce(invoice);
    expect(await lookUpInvoice('down-1')).toEqual({ found: true, invoice });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('lets Next.js own errors through', async () => {
    const redirect = Object.assign(new Error('NEXT_REDIRECT'), {
      digest: 'NEXT_REDIRECT;replace;/elsewhere;307;',
    });
    vi.spyOn(resolveABillingQueryApi, 'getInvoice').mockRejectedValue(redirect);
    await expect(lookUpInvoice('inv-1')).rejects.toBe(redirect);
  });
});

describe('reasonOf and lookupError', () => {
  it("read the backend's title, else its status", () => {
    expect(reasonOf(new ApiError(409, 'EP-0001', 'x', { title: 'Gone' }))).toBe(
      'Gone',
    );
    expect(reasonOf(new ApiError(500, 'EP-0001', 'x', 'oops'))).toBe(
      'Error 500',
    );
    expect(lookupError({ status: 404, reason: 'Not Found' })).toBe(
      'No invoice with that id',
    );
    expect(lookupError({ status: 500, reason: 'Error 500' })).toBe(
      'The invoice could not be looked up: Error 500',
    );
    expect(
      lookupError({ status: 0, reason: 'the backend could not be reached' }),
    ).toBe(
      'The invoice could not be looked up: the backend could not be reached',
    );
  });
});
