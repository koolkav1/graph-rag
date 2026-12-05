import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, correctAClosedMonthApi } from '../api';
import { reasonOf, useCorrectAClosedMonth } from './use-correct-a-closed-month';

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>
    {children}
  </QueryClientProvider>
);

describe('useCorrectAClosedMonth', () => {
  afterEach(() => vi.restoreAllMocks());

  it('locks, then credits, keeping only the latest result', async () => {
    vi.spyOn(correctAClosedMonthApi, 'lockInvoice').mockResolvedValue(
      undefined,
    );
    const credit = vi
      .spyOn(correctAClosedMonthApi, 'issueCreditNote')
      .mockResolvedValue(undefined);
    const { result } = renderHook(() => useCorrectAClosedMonth(), { wrapper });
    act(() => result.current.lockInvoice('inv-1'));
    await waitFor(() => expect(result.current.lock.isSuccess).toBe(true));
    act(() => result.current.issueCreditNote({ id: 'inv-1', amount: 40 }));
    await waitFor(() => expect(result.current.credit.isSuccess).toBe(true));
    expect(result.current.lock.isIdle).toBe(true);
    expect(credit).toHaveBeenCalledWith({ id: 'inv-1', body: { amount: 40 } });
  });
});

describe('reasonOf', () => {
  it("reads the backend's title, else its status", () => {
    expect(
      reasonOf(new ApiError(400, 'EP-0002', 'x', { title: 'Too much' })),
    ).toBe('Too much');
    expect(reasonOf(new ApiError(502, 'EP-0002', 'x'))).toBe('Error 502');
    expect(reasonOf(new Error('offline'))).toBe(
      'the backend could not be reached',
    );
  });
});
