import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  CHECK_AN_INVOICE_API,
  createMockApi,
  type Invoice,
} from '../api';
import { CheckAnInvoiceStore, lookupError } from './check-an-invoice.store';

const invoice: Invoice = {
  id: 'ci-1',
  number: 'A-0101',
  customer: 'Client A',
  issuedOn: '2026-03-02',
  status: 'Paid',
  total: 120,
  lines: [{ description: 'Support plan', amount: 120 }],
};

function storeWith(getInvoice: (args: { id: string }) => Promise<Invoice>) {
  const api = createMockApi({ getInvoice: vi.fn(getInvoice) });
  TestBed.configureTestingModule({
    providers: [CheckAnInvoiceStore, { provide: CHECK_AN_INVOICE_API, useValue: api }],
  });
  return { api, store: TestBed.inject(CheckAnInvoiceStore) };
}

describe('lookupError', () => {
  it('names a missing invoice, else gives the reason', () => {
    expect(lookupError(new ApiError(404, 'EP', 'x', { title: 'Not Found' }))).toBe(
      'No invoice with that id',
    );
    expect(lookupError(new ApiError(403, 'EP', 'x', { title: 'Forbidden' }))).toBe(
      'The invoice could not be looked up: Forbidden',
    );
    expect(lookupError(new ApiError(500, 'EP', 'x'))).toBe(
      'The invoice could not be looked up: Error 500',
    );
    expect(lookupError(new Error('offline'))).toBe(
      'The invoice could not be looked up: the backend could not be reached',
    );
  });
});

describe('CheckAnInvoiceStore', () => {
  it('looks an invoice up by its id', async () => {
    const { api, store } = storeWith(() => Promise.resolve(invoice));
    const done = store.lookUp('ci-1');
    expect(store.loading()).toBe(true);
    await done;
    expect(api.getInvoice).toHaveBeenCalledWith({ id: 'ci-1' });
    expect(store.invoice()).toEqual(invoice);
    expect(store.loading()).toBe(false);
    expect(store.error()).toBeNull();
  });

  it('says when no invoice has the id, after one call', async () => {
    const { api, store } = storeWith(() =>
      Promise.reject(new ApiError(404, 'EP', 'x', { title: 'Not Found' })),
    );
    await store.lookUp('ci-missing');
    expect(api.getInvoice).toHaveBeenCalledTimes(1);
    expect(store.invoice()).toBeNull();
    expect(store.error()).toBe('No invoice with that id');
  });

  it('shows only the latest look-up', async () => {
    const answers: Record<string, (value: Invoice) => void> = {};
    const { store } = storeWith(
      ({ id }) => new Promise((resolve) => (answers[id] = resolve)),
    );
    const first = store.lookUp('old');
    const second = store.lookUp('new');
    answers['new']({ ...invoice, number: 'INV-NEW' });
    await second;
    answers['old']({ ...invoice, number: 'INV-OLD' });
    await first;
    expect(store.invoice()?.number).toBe('INV-NEW');
  });
});
