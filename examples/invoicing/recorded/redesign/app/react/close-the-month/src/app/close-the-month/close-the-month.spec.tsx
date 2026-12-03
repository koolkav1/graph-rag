import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, closeTheMonthApi } from '../api';
import { CloseTheMonth, idFrom } from './close-the-month';

function show() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CloseTheMonth />
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByRole('textbox', { name: 'Invoice id' }), {
    target: { value: ' open-1 ' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Lock' }));
}

describe('CloseTheMonth', () => {
  afterEach(() => vi.restoreAllMocks());

  it('locks the invoice typed in and says it is Locked', async () => {
    const lock = vi
      .spyOn(closeTheMonthApi, 'lockInvoice')
      .mockResolvedValue(undefined);
    show();
    expect((await screen.findByRole('status')).textContent).toBe(
      'Invoice open-1 is Locked',
    );
    expect(lock).toHaveBeenCalledWith({ id: 'open-1' });
  });

  it("shows the backend's reason when it refuses", async () => {
    vi.spyOn(closeTheMonthApi, 'lockInvoice').mockRejectedValue(
      new ApiError(409, 'EP-0004', 'x', { title: 'Already locked' }),
    );
    show();
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The invoice could not be locked: Already locked',
    );
  });

  it('does nothing without an id', async () => {
    const lock = vi.spyOn(closeTheMonthApi, 'lockInvoice');
    render(
      <QueryClientProvider client={new QueryClient()}>
        <CloseTheMonth />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Lock' }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(lock).not.toHaveBeenCalled();
  });
});

describe('idFrom', () => {
  it("reads the form's id field, trimmed", () => {
    const form = document.createElement('form');
    const input = document.createElement('input');
    input.name = 'id';
    input.value = ' a-1 ';
    form.append(input);
    expect(idFrom(form)).toBe('a-1');
  });
});
