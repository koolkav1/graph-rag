import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Panel } from './panel';

describe('Panel', () => {
  it('is a region named by its title, holding what it is given', () => {
    render(
      <Panel title="Invoice A-0001">
        <p>Paid</p>
      </Panel>,
    );
    const region = screen.getByRole('region', { name: 'Invoice A-0001' });
    expect(region.textContent).toContain('Paid');
  });
});
