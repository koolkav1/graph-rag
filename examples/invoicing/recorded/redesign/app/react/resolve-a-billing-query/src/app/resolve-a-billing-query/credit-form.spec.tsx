import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CreditForm } from './credit-form';

describe('CreditForm', () => {
  it('hands over a positive amount, and nothing else', () => {
    const onCredit = vi.fn();
    render(<CreditForm busy={false} onCredit={onCredit} />);
    const amount = screen.getByRole('spinbutton', { name: 'Amount' });
    const button = screen.getByRole('button', { name: 'Credit' });
    fireEvent.click(button);
    fireEvent.change(amount, { target: { value: '0' } });
    fireEvent.click(button);
    expect(onCredit).not.toHaveBeenCalled();
    fireEvent.change(amount, { target: { value: '30' } });
    fireEvent.click(button);
    expect(onCredit).toHaveBeenCalledWith(30);
  });

  it('cannot be sent again while busy', () => {
    render(<CreditForm busy onCredit={vi.fn()} />);
    expect(
      (screen.getByRole('button', { name: 'Credit' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
});
