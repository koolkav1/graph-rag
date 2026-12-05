import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, createMockApi, resolveABillingQueryApi } from '../api';
import {
  lookupError,
  reasonOf,
  useResolveABillingQuery,
} from './use-resolve-a-billing-query';

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>
    {children}
  </QueryClientProvider>
);

describe('useResolveABillingQuery', () => {
  afterEach(() => vi.restoreAllMocks());

  it('reads nothing without an id', async () => {
    const read = vi.spyOn(resolveABillingQueryApi, 'getInvoice');
    renderHook(() => useResolveABillingQuery(''), { wrapper });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(read).not.toHaveBeenCalled();
  });

  it('reads the invoice, then credits it', async () => {
    const invoice = await createMockApi().getInvoice({ id: 'inv-1' });
    vi.spyOn(resolveABillingQueryApi, 'getInvoice').mockResolvedValue(invoice);
    const issue = vi
      .spyOn(resolveABillingQueryApi, 'issueCreditNote')
      .mockResolvedValue(undefined);
    const { result } = renderHook(() => useResolveABillingQuery('inv-1'), {
      wrapper,
    });
    await waitFor(() => expect(result.current.invoice.data).toEqual(invoice));
    act(() => result.current.credit.mutate(25));
    await waitFor(() => expect(result.current.credit.isSuccess).toBe(true));
    expect(issue).toHaveBeenCalledWith({ id: 'inv-1', body: { amount: 25 } });
  });

  it('does not read again when the window regains focus', async () => {
    const invoice = await createMockApi().getInvoice({ id: 'inv-1' });
    const read = vi
      .spyOn(resolveABillingQueryApi, 'getInvoice')
      .mockResolvedValue(invoice);
    const { result } = renderHook(() => useResolveABillingQuery('inv-1'), {
      wrapper,
    });
    await waitFor(() => expect(result.current.invoice.data).toEqual(invoice));
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(read).toHaveBeenCalledTimes(1);
    focusManager.setFocused(undefined);
  });

  it('does not ask again after a 404', async () => {
    const read = vi
      .spyOn(resolveABillingQueryApi, 'getInvoice')
      .mockRejectedValue(new ApiError(404, 'EP-0001', 'x'));
    const { result } = renderHook(() => useResolveABillingQuery('gone'), {
      wrapper,
    });
    await waitFor(() => expect(result.current.invoice.isError).toBe(true));
    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe('reasonOf and lookupError', () => {
  it("say why, from the backend's title or status", () => {
    const refused = new ApiError(400, 'EP-0002', 'x', { title: 'Too much' });
    expect(reasonOf(refused)).toBe('Too much');
    expect(reasonOf(new ApiError(500, 'EP-0002', 'x'))).toBe('Error 500');
    expect(reasonOf(new Error('offline'))).toBe(
      'the backend could not be reached',
    );
    expect(lookupError(new ApiError(404, 'EP-0001', 'x'))).toBe(
      'No invoice with that id',
    );
    expect(lookupError(refused)).toBe(
      'The invoice could not be looked up: Too much',
    );
  });
});
