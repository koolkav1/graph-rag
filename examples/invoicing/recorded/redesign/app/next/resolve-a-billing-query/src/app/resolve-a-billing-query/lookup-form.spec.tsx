import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { idFrom, LookupForm } from './lookup-form';

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

describe('LookupForm', () => {
  afterEach(() => push.mockReset());

  it('puts the id typed in, trimmed, in the address, and nothing when it is empty', () => {
    render(<LookupForm />);
    const button = screen.getByRole('button', { name: 'Look up' });
    fireEvent.click(button);
    expect(push).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Invoice id' }), {
      target: { value: ' inv 1 ' },
    });
    fireEvent.click(button);
    expect(push).toHaveBeenCalledWith('/resolve-a-billing-query?id=inv%201');
  });
});

describe('idFrom', () => {
  it("reads the form's id field, trimmed", () => {
    const form = document.createElement('form');
    const input = document.createElement('input');
    input.name = 'id';
    input.value = ' a-1 ';
    form.append(input);
    expect(idFrom(form)).toBe('a-1');
  });
});
