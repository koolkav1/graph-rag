import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import CheckAnInvoicePage from './page';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('./lookup', () => ({ Lookup: () => <p>the invoice</p> }));

describe('CheckAnInvoicePage', () => {
  it('offers the look-up, then the invoice the address names', () => {
    render(<CheckAnInvoicePage searchParams={Promise.resolve({})} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Check an invoice',
    );
    expect(
      screen.getAllByRole('searchbox', { name: 'Invoice id' }),
    ).toHaveLength(1);
    expect(screen.getAllByText('the invoice')).toHaveLength(1);
  });
});
