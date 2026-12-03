import { inputBinding } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import type { Invoice } from '../api';
import { InvoiceDetails } from './invoice-details';

const invoice: Invoice = {
  id: 'rq-1',
  number: 'A-0201',
  customer: 'Client A',
  issuedOn: '2026-03-03',
  status: 'Paid',
  total: 150,
  lines: [
    { description: 'Support plan', amount: 100 },
    { description: 'Setup', amount: 50 },
  ],
};

describe('InvoiceDetails', () => {
  it('shows the lines and the total in a section named by the invoice number', async () => {
    const fixture = TestBed.createComponent(InvoiceDetails, {
      bindings: [inputBinding('invoice', () => invoice)],
    });
    await fixture.whenStable();
    const section = (fixture.nativeElement as HTMLElement).querySelector(
      'section',
    ) as HTMLElement;
    const heading = section.querySelector('h2') as HTMLElement;
    expect(heading.textContent?.trim()).toBe('Invoice A-0201');
    expect(section.getAttribute('aria-labelledby')).toBe(heading.id);
    expect(section.textContent).toContain('Client A, issued on 2026-03-03');
    expect(section.textContent).toContain('Paid');
    const rows = [...section.querySelectorAll('tbody tr')].map((row) =>
      [...row.querySelectorAll('td')].map((cell) => cell.textContent),
    );
    expect(rows).toEqual([
      ['Support plan', '100.00'],
      ['Setup', '50.00'],
    ]);
    const paragraphs = section.querySelectorAll('p');
    const total = paragraphs[paragraphs.length - 1];
    expect(total?.textContent?.trim()).toBe('Total 150.00');
  });
});
