import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, correctAClosedMonthApi } from '../api';
import { amountFrom, Correction } from './correction';

vi.mock('next/cache');

function show(id: string) {
  render(<Correction />);
  fireEvent.change(screen.getByRole('textbox', { name: 'Invoice id' }), {
    target: { value: id },
  });
}

function credit(amount: string) {
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Amount' }), {
    target: { value: amount },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Issue credit note' }));
}

describe('Correction', () => {
  afterEach(() => vi.restoreAllMocks());

  it('locks the invoice named and says it is Locked', async () => {
    vi.spyOn(correctAClosedMonthApi, 'lockInvoice').mockResolvedValue(
      undefined,
    );
    show(' cc-1 ');
    fireEvent.click(screen.getByRole('button', { name: 'Lock' }));
    expect((await screen.findByRole('status')).textContent).toBe(
      'Invoice cc-1 is Locked',
    );
  });

  it('issues a credit note, replacing the last result', async () => {
    vi.spyOn(correctAClosedMonthApi, 'lockInvoice').mockRejectedValue(
      new ApiError(409, 'EP-0004', 'x', { title: 'Already locked' }),
    );
    const issue = vi
      .spyOn(correctAClosedMonthApi, 'issueCreditNote')
      .mockResolvedValue(undefined);
    show('cc-2');
    fireEvent.click(screen.getByRole('button', { name: 'Lock' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The invoice could not be locked: Already locked',
    );
    credit('40');
    expect((await screen.findByRole('status')).textContent).toBe(
      'Credit note of 40.00 added to invoice cc-2',
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect(issue).toHaveBeenCalledWith({ id: 'cc-2', body: { amount: 40 } });
  });

  it("shows the backend's reason when it refuses the credit note", async () => {
    vi.spyOn(correctAClosedMonthApi, 'issueCreditNote').mockRejectedValue(
      new ApiError(400, 'EP-0002', 'x', {
        title: 'Only paid invoices can be credited',
      }),
    );
    show('cc-3');
    credit('5');
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The credit note was refused: Only paid invoices can be credited',
    );
  });

  it('does nothing without an id', async () => {
    const lock = vi.spyOn(correctAClosedMonthApi, 'lockInvoice');
    const issue = vi.spyOn(correctAClosedMonthApi, 'issueCreditNote');
    show('');
    fireEvent.click(screen.getByRole('button', { name: 'Lock' }));
    credit('5');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(lock).not.toHaveBeenCalled();
    expect(issue).not.toHaveBeenCalled();
  });

  it('runs one correction at a time: the second press sends nothing', async () => {
    let finish = (): void => undefined;
    const lock = vi
      .spyOn(correctAClosedMonthApi, 'lockInvoice')
      .mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    const issue = vi.spyOn(correctAClosedMonthApi, 'issueCreditNote');
    show('cc-6');
    fireEvent.click(screen.getByRole('button', { name: 'Lock' }));
    await waitFor(() =>
      expect(
        screen
          .getAllByRole('button')
          .map((button) => button.hasAttribute('disabled')),
      ).toEqual([true, true]),
    );
    credit('5');
    await new Promise((resolve) => setTimeout(resolve, 0));
    finish();
    expect((await screen.findByRole('status')).textContent).toBe(
      'Invoice cc-6 is Locked',
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(lock).toHaveBeenCalledTimes(1);
    expect(issue).not.toHaveBeenCalled();
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('amountFrom', () => {
  it('reads a positive amount, else null', () => {
    const form = document.createElement('form');
    const input = document.createElement('input');
    input.name = 'amount';
    form.append(input);
    input.value = '40';
    expect(amountFrom(form)).toBe(40);
    input.value = '';
    expect(amountFrom(form)).toBeNull();
  });
});
