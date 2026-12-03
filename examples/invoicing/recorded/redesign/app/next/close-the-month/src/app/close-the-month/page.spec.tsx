import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import CloseTheMonthPage from './page';

vi.mock('next/cache');

describe('CloseTheMonthPage', () => {
  it('offers to lock an invoice by its id', () => {
    render(<CloseTheMonthPage />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Close the month',
    );
    expect(screen.getAllByRole('textbox', { name: 'Invoice id' })).toHaveLength(
      1,
    );
    expect(screen.getByRole('button').textContent).toBe('Lock');
  });
});
