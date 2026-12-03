import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ResolveABillingQueryError from './error';

describe('ResolveABillingQueryError', () => {
  it('says the backend could not be reached and tries again on request', () => {
    const reset = vi.fn();
    render(<ResolveABillingQueryError reset={reset} />);
    expect(screen.getByRole('alert').textContent).toContain(
      'the backend could not be reached',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(reset).toHaveBeenCalled();
  });
});
