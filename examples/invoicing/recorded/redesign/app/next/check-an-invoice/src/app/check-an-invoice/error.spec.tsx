import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import CheckAnInvoiceError from './error';

describe('CheckAnInvoiceError', () => {
  it('says the backend could not be reached and tries again on request', () => {
    const reset = vi.fn();
    render(<CheckAnInvoiceError reset={reset} />);
    expect(screen.getByRole('alert').textContent).toContain(
      'the backend could not be reached',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(reset).toHaveBeenCalled();
  });
});
