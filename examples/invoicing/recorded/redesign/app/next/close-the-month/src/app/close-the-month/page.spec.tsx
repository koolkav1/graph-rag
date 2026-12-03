import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import CloseTheMonthPage from './page';

vi.mock('next/cache');

describe('CloseTheMonthPage', () => {
  it('offers to lock an invoice by its id', () => {
    render(<CloseTheMonthPage />);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Close the month' }),
    ).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Invoice id' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Lock' })).toBeTruthy();
  });
});
