import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  CHECK_AN_INVOICE_API,
  createMockApi,
  type Invoice,
} from '../api';
import { CheckAnInvoice } from './check-an-invoice';

const invoice: Invoice = {
  id: 'ci-1',
  number: 'A-0101',
  customer: 'Client A',
  issuedOn: '2026-03-02',
  status: 'Paid',
  total: 120,
  lines: [{ description: 'Support plan', amount: 120 }],
};

async function render(getInvoice: () => Promise<Invoice>) {
  const api = createMockApi({ getInvoice: vi.fn(getInvoice) });
  TestBed.configureTestingModule({
    providers: [{ provide: CHECK_AN_INVOICE_API, useValue: api }],
  });
  const fixture = TestBed.createComponent(CheckAnInvoice);
  await fixture.whenStable();
  const page = fixture.nativeElement as HTMLElement;
  const lookUp = (id: string) => {
    (page.querySelector('input') as HTMLInputElement).value = id;
    (page.querySelector('button') as HTMLButtonElement).click();
  };
  return { api, fixture, page, lookUp };
}

describe('CheckAnInvoice', () => {
  it('says it is looking, then shows the invoice', async () => {
    let answer: (value: Invoice) => void = () => undefined;
    const { api, fixture, page, lookUp } = await render(
      () => new Promise((resolve) => (answer = resolve)),
    );
    expect(page.querySelector('h1')?.textContent).toBe('Check an invoice');
    lookUp('ci-1');
    fixture.detectChanges();
    expect(page.querySelector('[role="status"]')?.textContent).toBe(
      'Looking up the invoice',
    );
    answer(invoice);
    await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
    expect(api.getInvoice).toHaveBeenCalledWith({ id: 'ci-1' });
    expect(page.querySelector('[role="status"]')).toBeNull();
    expect(page.querySelector('h2')?.textContent?.trim()).toBe('Invoice A-0101');
  });

  it('says when no invoice has that id', async () => {
    const { fixture, page, lookUp } = await render(() =>
      Promise.reject(new ApiError(404, 'EP', 'x', { title: 'Not Found' })),
    );
    lookUp('ci-missing');
    await fixture.whenStable();
    expect(page.querySelector('[role="alert"]')?.textContent).toBe(
      'No invoice with that id',
    );
    expect(page.querySelector('section')).toBeNull();
  });

  it("shows another error's reason as text", async () => {
    const { fixture, page, lookUp } = await render(() =>
      Promise.reject(new ApiError(500, 'EP', 'x', { title: '<i>Down</i>' })),
    );
    lookUp('ci-2');
    await fixture.whenStable();
    const alert = page.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe('The invoice could not be looked up: <i>Down</i>');
    expect(alert?.querySelector('i')).toBeNull();
  });
});
