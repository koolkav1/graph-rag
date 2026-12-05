import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ResolveABillingQueryPage from './page';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('./lookup', () => ({ Lookup: () => <p>the invoice</p> }));

describe('ResolveABillingQueryPage', () => {
  it('offers the look-up, then the invoice the address names', () => {
    render(<ResolveABillingQueryPage searchParams={Promise.resolve({})} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Billing queries',
    );
    expect(
      screen.getAllByRole('searchbox', { name: 'Invoice id' }),
    ).toHaveLength(1);
    expect(screen.getAllByText('the invoice')).toHaveLength(1);
  });
});
