import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, resolveABillingQueryApi } from '../api';
import { amountFrom, CreditForm } from './credit-form';

vi.mock('next/cache');

function credit(amount: string) {
  render(<CreditForm id="inv-1" number="A-0001" />);
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Amount' }), {
    target: { value: amount },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Credit' }));
}

describe('CreditForm', () => {
  afterEach(() => vi.restoreAllMocks());

  it('credits the invoice and says so, by its number', async () => {
    const issue = vi
      .spyOn(resolveABillingQueryApi, 'issueCreditNote')
      .mockResolvedValue(undefined);
    credit('30');
    expect((await screen.findByRole('status')).textContent).toBe(
      'Credit note of 30.00 added to invoice A-0001',
    );
    expect(issue).toHaveBeenCalledWith({ id: 'inv-1', body: { amount: 30 } });
  });

  it("shows the backend's reason when it refuses", async () => {
    vi.spyOn(resolveABillingQueryApi, 'issueCreditNote').mockRejectedValue(
      new ApiError(400, 'EP-0002', 'x', {
        title: 'Credit note exceeds invoice total',
      }),
    );
    credit('75');
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The credit note was refused: Credit note exceeds invoice total',
    );
  });

  it('does nothing without a positive amount', async () => {
    const issue = vi.spyOn(resolveABillingQueryApi, 'issueCreditNote');
    credit('0');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(issue).not.toHaveBeenCalled();
  });
});

describe('amountFrom', () => {
  it('reads a positive amount, else null', () => {
    const form = document.createElement('form');
    const input = document.createElement('input');
    input.name = 'amount';
    form.append(input);
    input.value = '12.5';
    expect(amountFrom(form)).toBe(12.5);
    input.value = '-1';
    expect(amountFrom(form)).toBeNull();
  });
});
