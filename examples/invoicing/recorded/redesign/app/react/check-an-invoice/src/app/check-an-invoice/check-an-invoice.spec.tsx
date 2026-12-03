import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, checkAnInvoiceApi, createMockApi } from '../api';
import { CheckAnInvoice } from './check-an-invoice';

function lookUp(id: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CheckAnInvoice />
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByRole('searchbox', { name: 'Invoice id' }), {
    target: { value: id },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Look up' }));
}

describe('CheckAnInvoice', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows the invoice looked up, after saying it is looking', async () => {
    const invoice = await createMockApi().getInvoice({ id: 'inv-1' });
    vi.spyOn(checkAnInvoiceApi, 'getInvoice').mockResolvedValue({
      ...invoice,
      number: 'A-0001',
    });
    lookUp('inv-1');
    expect(screen.getByRole('status').textContent).toBe(
      'Looking up the invoice',
    );
    const region = await screen.findByRole('region', {
      name: 'Invoice A-0001',
    });
    expect(region.textContent).toContain(invoice.customer);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('says when no invoice has that id', async () => {
    vi.spyOn(checkAnInvoiceApi, 'getInvoice').mockRejectedValue(
      new ApiError(404, 'EP-0001', 'x'),
    );
    lookUp('gone');
    expect((await screen.findByRole('alert')).textContent).toBe(
      'No invoice with that id',
    );
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('reads again when the same id is looked up again', async () => {
    const invoice = await createMockApi().getInvoice({ id: 'inv-1' });
    const read = vi
      .spyOn(checkAnInvoiceApi, 'getInvoice')
      .mockRejectedValueOnce(new ApiError(403, 'EP-0001', 'x'))
      .mockResolvedValue({ ...invoice, number: 'A-0001' });
    lookUp('inv-1');
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The invoice could not be looked up: Error 403',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Look up' }));
    await screen.findByRole('region', { name: 'Invoice A-0001' });
    expect(read).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
