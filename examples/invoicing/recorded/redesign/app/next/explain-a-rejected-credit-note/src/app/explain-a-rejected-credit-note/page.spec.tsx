import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ExplainARejectedCreditNotePage from './page';

vi.mock('next/cache');

describe('ExplainARejectedCreditNotePage', () => {
  it('asks for the credit note to issue', () => {
    render(<ExplainARejectedCreditNotePage />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Rejected credit notes',
    );
    expect(
      screen.getByText(/^Issue the credit note a customer/).textContent,
    ).toBe(
      'Issue the credit note a customer asked for. If the backend refuses it, this page says why in plain words.',
    );
    expect(screen.getAllByRole('textbox', { name: 'Invoice id' })).toHaveLength(
      1,
    );
    expect(screen.getAllByRole('spinbutton', { name: 'Amount' })).toHaveLength(
      1,
    );
    expect(
      screen
        .getByRole('button', { name: 'Issue credit note' })
        .getAttribute('type'),
    ).toBe('submit');
  });
});
