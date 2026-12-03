import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LookupForm } from './lookup-form';

describe('LookupForm', () => {
  it('hands over the id typed in, trimmed, and nothing when it is empty', () => {
    const onLookUp = vi.fn();
    render(<LookupForm busy={false} onLookUp={onLookUp} />);
    const button = screen.getByRole('button', { name: 'Look up' });
    fireEvent.click(button);
    expect(onLookUp).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Invoice id' }), {
      target: { value: ' inv-1 ' },
    });
    fireEvent.click(button);
    expect(onLookUp).toHaveBeenCalledWith('inv-1');
  });

  it('cannot be sent again while busy', () => {
    render(<LookupForm busy onLookUp={vi.fn()} />);
    expect(
      (screen.getByRole('button', { name: 'Look up' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
});
