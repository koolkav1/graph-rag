import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import CorrectAClosedMonthPage from './page';

vi.mock('next/cache');

describe('CorrectAClosedMonthPage', () => {
  it('offers both corrections for one invoice id', () => {
    render(<CorrectAClosedMonthPage />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Correct a closed month',
    );
    expect(screen.getAllByRole('textbox', { name: 'Invoice id' })).toHaveLength(
      1,
    );
    expect(
      screen.getAllByRole('button').map((button) => button.textContent),
    ).toEqual(['Lock', 'Issue credit note']);
  });
});
