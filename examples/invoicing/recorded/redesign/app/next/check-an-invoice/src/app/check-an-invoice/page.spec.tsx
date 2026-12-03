import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import CheckAnInvoicePage from './page';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('./lookup', () => ({ Lookup: () => <p>the invoice</p> }));

describe('CheckAnInvoicePage', () => {
  it('offers the look-up, then the invoice the address names', () => {
    render(<CheckAnInvoicePage searchParams={Promise.resolve({})} />);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Check an invoice' }),
    ).toBeTruthy();
    expect(screen.getByRole('searchbox', { name: 'Invoice id' })).toBeTruthy();
    expect(screen.getByText('the invoice')).toBeTruthy();
  });
});
