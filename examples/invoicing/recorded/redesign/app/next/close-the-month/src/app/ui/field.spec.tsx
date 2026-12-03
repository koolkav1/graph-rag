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
    expect(screen.getAllByRole('textbox', { name: 'Invoice id' })).toHaveLength(
      1,
    );
  });
});
