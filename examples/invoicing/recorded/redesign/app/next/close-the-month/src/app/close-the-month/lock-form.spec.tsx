import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, closeTheMonthApi } from '../api';
import { idFrom, LockForm } from './lock-form';

vi.mock('next/cache');

function lock(id: string) {
  render(<LockForm />);
  fireEvent.change(screen.getByRole('textbox', { name: 'Invoice id' }), {
    target: { value: id },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Lock' }));
}

describe('LockForm', () => {
  afterEach(() => vi.restoreAllMocks());

  it('locks the invoice typed in and says it is Locked', async () => {
    const call = vi
      .spyOn(closeTheMonthApi, 'lockInvoice')
      .mockResolvedValue(undefined);
    lock(' open-1 ');
    expect((await screen.findByRole('status')).textContent).toBe(
      'Invoice open-1 is Locked',
    );
    expect(call).toHaveBeenCalledWith({ id: 'open-1' });
  });

  it("shows the backend's reason when it refuses", async () => {
    vi.spyOn(closeTheMonthApi, 'lockInvoice').mockRejectedValue(
      new ApiError(409, 'EP-0004', 'x', { title: 'Already locked' }),
    );
    lock('open-1');
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The invoice could not be locked: Already locked',
    );
  });

  it('does nothing without an id', async () => {
    const call = vi.spyOn(closeTheMonthApi, 'lockInvoice');
    lock('  ');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(call).not.toHaveBeenCalled();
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
