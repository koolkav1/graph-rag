import { expect, test } from '@playwright/test';
import { mockApi } from './support/mock-api';

test('invoicing.invoices.2d9d: Look up an existing invoice', async ({
  page,
}) => {
  // Given an invoice exists with the requested id
  await mockApi(page, [
    {
      method: 'getInvoice',
      args: { id: 'rq-paid-1' },
      resolve: {
        id: 'rq-paid-1',
        number: 'A-0201',
        customer: 'Client A',
        issuedOn: '2026-03-04',
        status: 'Paid',
        total: 150,
        lines: [
          { description: 'Support plan', amount: 100 },
          { description: 'Setup fee', amount: 50 },
        ],
      },
    },
  ]);
  await page.goto('/resolve-a-billing-query');
  // When the client requests the invoice by id
  await page.getByRole('searchbox', { name: 'Invoice id' }).fill('rq-paid-1');
  await page.getByRole('button', { name: 'Look up' }).click();
  // Then the invoice is returned
  const invoice = page.getByRole('region', { name: 'Invoice A-0201' });
  await expect(invoice.getByRole('row', { name: /Setup fee/ })).toContainText(
    '50.00',
  );
  await expect(invoice).toContainText('Total 150.00');
});

test('invoicing.invoices.faed: Look up a missing invoice', async ({ page }) => {
  // Given no invoice exists with the requested id
  await mockApi(page, [
    {
      method: 'getInvoice',
      args: { id: 'rq-missing-2' },
      reject: { status: 404, body: { title: 'Not Found' } },
    },
  ]);
  await page.goto('/resolve-a-billing-query');
  // When the client requests the invoice by id
  await page
    .getByRole('searchbox', { name: 'Invoice id' })
    .fill('rq-missing-2');
  await page.getByRole('button', { name: 'Look up' }).click();
  // Then the request fails with "No invoice with that id"
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(
    'No invoice with that id',
  );
});

test('invoicing.credit-notes.b7cc: Issue a credit note against a paid invoice', async ({
  page,
}) => {
  // Given an invoice with status "Paid"
  // And a user with the "Finance.Write" role
  await mockApi(page, [
    {
      method: 'getInvoice',
      args: { id: 'rq-paid-3' },
      resolve: {
        id: 'rq-paid-3',
        number: 'A-0203',
        customer: 'Client A',
        issuedOn: '2026-03-05',
        status: 'Paid',
        total: 90,
        lines: [{ description: 'Support plan', amount: 90 }],
      },
    },
    {
      method: 'issueCreditNote',
      args: { id: 'rq-paid-3', body: { amount: 30 } },
      resolve: null,
    },
  ]);
  await page.goto('/resolve-a-billing-query');
  await page.getByRole('searchbox', { name: 'Invoice id' }).fill('rq-paid-3');
  await page.getByRole('button', { name: 'Look up' }).click();
  // When the user submits a credit note amount
  await page.getByRole('spinbutton', { name: 'Amount' }).fill('30');
  await page.getByRole('button', { name: 'Credit' }).click();
  // Then the credit note is added to the invoice
  await expect(page.getByRole('main').getByRole('status')).toHaveText(
    'Credit note of 30.00 added to invoice A-0203',
  );
});

test('invoicing.credit-notes.394d: Reject a credit note for an unpaid invoice', async ({
  page,
}) => {
  // Given an invoice whose status is not "Paid"
  await mockApi(page, [
    {
      method: 'getInvoice',
      args: { id: 'rq-open-4' },
      resolve: {
        id: 'rq-open-4',
        number: 'A-0204',
        customer: 'Client A',
        issuedOn: '2026-03-06',
        status: 'Open',
        total: 80,
        lines: [{ description: 'Support plan', amount: 80 }],
      },
    },
    {
      method: 'issueCreditNote',
      args: { id: 'rq-open-4', body: { amount: 80 } },
      reject: {
        status: 400,
        body: { title: 'Only paid invoices can be credited' },
      },
    },
  ]);
  await page.goto('/resolve-a-billing-query');
  await page.getByRole('searchbox', { name: 'Invoice id' }).fill('rq-open-4');
  await page.getByRole('button', { name: 'Look up' }).click();
  // When the user submits a credit note amount
  await page.getByRole('spinbutton', { name: 'Amount' }).fill('80');
  await page.getByRole('button', { name: 'Credit' }).click();
  // Then the request is rejected with "Only paid invoices can be credited"
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(
    'The credit note was refused: Only paid invoices can be credited',
  );
});

test('invoicing.credit-notes.1cde: Reject a credit note larger than the invoice total', async ({
  page,
}) => {
  // Given an invoice with status "Paid"
  await mockApi(page, [
    {
      method: 'getInvoice',
      args: { id: 'rq-paid-5' },
      resolve: {
        id: 'rq-paid-5',
        number: 'A-0205',
        customer: 'Client A',
        issuedOn: '2026-03-07',
        status: 'Paid',
        total: 60,
        lines: [{ description: 'Support plan', amount: 60 }],
      },
    },
    {
      method: 'issueCreditNote',
      args: { id: 'rq-paid-5', body: { amount: 75 } },
      reject: {
        status: 400,
        body: { title: 'Credit note exceeds invoice total' },
      },
    },
  ]);
  await page.goto('/resolve-a-billing-query');
  await page.getByRole('searchbox', { name: 'Invoice id' }).fill('rq-paid-5');
  await page.getByRole('button', { name: 'Look up' }).click();
  // When the user submits an amount above the invoice total
  await page.getByRole('spinbutton', { name: 'Amount' }).fill('75');
  await page.getByRole('button', { name: 'Credit' }).click();
  // Then the request is rejected with "Credit note exceeds invoice total"
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(
    'The credit note was refused: Credit note exceeds invoice total',
  );
});
