import { inputBinding } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import type { Invoice } from '../api';
import { InvoiceSummary } from './invoice-summary';

const invoice: Invoice = {
  id: 'ci-1',
  number: 'A-0101',
  customer: 'Client A',
  issuedOn: '2026-03-02',
  status: 'Paid',
  total: 120,
  lines: [{ description: 'Support plan', amount: 120 }],
};

describe('InvoiceSummary', () => {
  it('shows who, the status, the date and the total in a named section', async () => {
    const fixture = TestBed.createComponent(InvoiceSummary, {
      bindings: [inputBinding('invoice', () => invoice)],
    });
    await fixture.whenStable();
    const section = (fixture.nativeElement as HTMLElement).querySelector(
      'section',
    ) as HTMLElement;
    const heading = section.querySelector('h2') as HTMLElement;
    expect(heading.textContent?.trim()).toBe('Invoice A-0101');
    expect(section.getAttribute('aria-labelledby')).toBe(heading.id);
    const values = [...section.querySelectorAll('dd')].map((dd) =>
      dd.textContent?.trim(),
    );
    expect(values).toEqual(['Client A', 'Paid', '2026-03-02', '120.00']);
  });
});
