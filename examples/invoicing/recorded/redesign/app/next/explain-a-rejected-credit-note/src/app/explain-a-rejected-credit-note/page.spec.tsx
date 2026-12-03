import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ExplainARejectedCreditNotePage from './page';

vi.mock('next/cache');

describe('ExplainARejectedCreditNotePage', () => {
  it('asks for the credit note to try', () => {
    render(<ExplainARejectedCreditNotePage />);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Rejected credit notes' }),
    ).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Invoice id' })).toBeTruthy();
    expect(screen.getByRole('spinbutton', { name: 'Amount' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Try the credit note' }),
    ).toBeTruthy();
  });
});
