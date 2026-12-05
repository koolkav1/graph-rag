import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  createMockApi,
  RESOLVE_A_BILLING_QUERY_API,
  type ApiClient,
  type Invoice,
} from '../api';
import { ResolveABillingQuery } from './resolve-a-billing-query';

const invoice: Invoice = {
  id: 'rq-1',
  number: 'A-0201',
  customer: 'Client A',
  issuedOn: '2026-03-03',
  status: 'Paid',
  total: 150,
  lines: [{ description: 'Support plan', amount: 150 }],
};

const settle = () => new Promise((resolve) => setTimeout(resolve));

async function render(overrides: Partial<ApiClient> = {}) {
  const api = createMockApi({
    getInvoice: vi.fn(() => Promise.resolve(invoice)),
    issueCreditNote: vi.fn(() => Promise.resolve()),
    ...overrides,
  });
  TestBed.configureTestingModule({
    providers: [{ provide: RESOLVE_A_BILLING_QUERY_API, useValue: api }],
  });
  const fixture = TestBed.createComponent(ResolveABillingQuery);
  await fixture.whenStable();
  const page = fixture.nativeElement as HTMLElement;
  const submit = async (input: string, button: string, value: string) => {
    (page.querySelector(input) as HTMLInputElement).value = value;
    (page.querySelector(`${button} button`) as HTMLButtonElement).click();
    await settle();
    await fixture.whenStable();
  };
  return {
    api,
    page,
    lookUp: (id: string) =>
      submit('input[type="search"]', 'app-resolve-a-billing-query-lookup-form', id),
    credit: (amount: string) =>
      submit('input[type="number"]', 'app-credit-form', amount),
    text: (role: string) =>
      page.querySelector(`[role="${role}"]`)?.textContent?.replace(/\s+/g, ' ').trim(),
  };
}

describe('ResolveABillingQuery', () => {
  it('finds the invoice, then credits it', async () => {
    const { api, page, lookUp, credit, text } = await render();
    expect(page.querySelector('h1')?.textContent).toBe('Billing queries');
    await lookUp('rq-1');
    expect(api.getInvoice).toHaveBeenCalledWith({ id: 'rq-1' });
    expect(page.querySelector('h2')?.textContent?.trim()).toBe('Invoice A-0201');
    await credit('30');
    expect(api.issueCreditNote).toHaveBeenCalledWith({
      id: 'rq-1',
      body: { amount: 30 },
    });
    expect(text('status')).toBe('Credit note of 30.00 added to invoice A-0201');
  });

  it('says when no invoice has that id', async () => {
    const { page, lookUp, text } = await render({
      getInvoice: () => Promise.reject(new ApiError(404, 'EP', 'x')),
    });
    await lookUp('rq-missing');
    expect(text('alert')).toBe('No invoice with that id');
    expect(page.querySelector('section')).toBeNull();
  });

  it('says why a credit note was refused, and a new look-up clears it', async () => {
    const { lookUp, credit, text } = await render({
      issueCreditNote: () =>
        Promise.reject(
          new ApiError(400, 'EP', 'x', { title: 'Only paid invoices can be credited' }),
        ),
    });
    await lookUp('rq-1');
    await credit('80');
    expect(text('alert')).toBe(
      'The credit note was refused: Only paid invoices can be credited',
    );
    expect(text('status')).toBeUndefined();
    await lookUp('rq-1');
    expect(text('alert')).toBeUndefined();
  });
});
