import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Field } from './field';

describe('Field', () => {
  it('names the control it wraps', () => {
    render(
      <Field label="Invoice id">
        <input type="text" />
      </Field>,
    );
    const input = screen.getByRole('textbox', { name: 'Invoice id' });
    expect(input.closest('label')?.textContent).toBe('Invoice id');
  });
});
