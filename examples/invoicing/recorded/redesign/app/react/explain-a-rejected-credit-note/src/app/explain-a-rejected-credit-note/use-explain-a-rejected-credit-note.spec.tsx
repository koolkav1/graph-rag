import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, explainARejectedCreditNoteApi } from '../api';
import {
  inPlainWords,
  isRefusal,
  reasonOf,
  useExplainARejectedCreditNote,
} from './use-explain-a-rejected-credit-note';

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>
    {children}
  </QueryClientProvider>
);

describe('useExplainARejectedCreditNote', () => {
  afterEach(() => vi.restoreAllMocks());

  it('issues the credit note against the invoice', async () => {
    const issue = vi
      .spyOn(explainARejectedCreditNoteApi, 'issueCreditNote')
      .mockResolvedValue(undefined);
    const { result } = renderHook(() => useExplainARejectedCreditNote(), {
      wrapper,
    });
    act(() => result.current.mutate({ id: 'inv-1', amount: 50 }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(issue).toHaveBeenCalledWith({ id: 'inv-1', body: { amount: 50 } });
  });
});

describe('isRefusal', () => {
  it('is true only for a 4xx answer', () => {
    expect(isRefusal(new ApiError(400, 'EP-0002', 'x'))).toBe(true);
    expect(isRefusal(new ApiError(409, 'EP-0002', 'x'))).toBe(true);
    expect(isRefusal(new ApiError(500, 'EP-0002', 'x'))).toBe(false);
    expect(isRefusal(new Error('offline'))).toBe(false);
  });
});

describe('reasonOf and inPlainWords', () => {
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
    expect(inPlainWords('Credit note exceeds invoice total')).toContain(
      'larger than the invoice total',
    );
    expect(inPlainWords('Error 503')).toBe(
      'The backend gave a reason this screen does not know.',
    );
  });
});
