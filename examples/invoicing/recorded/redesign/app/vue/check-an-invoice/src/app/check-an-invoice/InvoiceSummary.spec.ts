import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { Invoice } from '../api';
import InvoiceSummary from './InvoiceSummary.vue';

const invoice: Invoice = {
  id: 'inv-1',
  number: 'A-0001',
  customer: 'Client A',
  issuedOn: '2026-03-02',
  status: 'Paid',
  total: 120,
  lines: [],
};

describe('InvoiceSummary', () => {
  it("shows the invoice's customer, status, date and total", () => {
    const wrapper = mount(InvoiceSummary, { props: { invoice } });
    expect(wrapper.get('h2').text()).toBe('Invoice A-0001');
    expect(wrapper.findAll('dd').map((dd) => dd.text())).toEqual([
      'Client A',
      'Paid',
      '2026-03-02',
      '120.00',
    ]);
  });
});
