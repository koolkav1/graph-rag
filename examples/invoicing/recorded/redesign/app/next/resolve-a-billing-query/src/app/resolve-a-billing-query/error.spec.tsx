import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ResolveABillingQueryError from './error';

const { address } = vi.hoisted(() => ({
  address: { current: new URLSearchParams('id=A-0001') },
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => address.current,
}));

describe('ResolveABillingQueryError', () => {
  afterEach(() => {
    address.current = new URLSearchParams('id=A-0001');
  });

  it('says the invoice could not be shown, keeps the look-up form, and reads again on request', () => {
    const retry = vi.fn();
    const reset = vi.fn();
    render(<ResolveABillingQueryError retry={retry} reset={reset} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Billing queries',
    );
    expect(screen.getByRole('alert').textContent).toBe(
      'The invoice could not be shown: something went wrong',
    );
    expect(
      screen.getAllByRole('searchbox', { name: 'Invoice id' }),
    ).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(reset).not.toHaveBeenCalled();
  });

  it('clears itself when the address names another invoice', () => {
    const reset = vi.fn();
    const view = render(
      <ResolveABillingQueryError retry={vi.fn()} reset={reset} />,
    );
    expect(reset).not.toHaveBeenCalled();
    address.current = new URLSearchParams('id=A-0002');
    view.rerender(<ResolveABillingQueryError retry={vi.fn()} reset={reset} />);
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
