import { expect, test } from '@playwright/test';
import { mockApi } from './support/mock-api';

test('invoicing.invoices.2d9d: Look up an existing invoice', async ({
  page,
}) => {
  // Given an invoice exists with the requested id
  await mockApi(page, [
    {
      method: 'getInvoice',
      args: { id: 'ci-paid-1' },
      resolve: {
        id: 'ci-paid-1',
        number: 'A-0101',
        customer: 'Client A',
        issuedOn: '2026-03-02',
        status: 'Paid',
        total: 120,
        lines: [{ description: 'Support plan', amount: 120 }],
      },
    },
  ]);
  await page.goto('/check-an-invoice');
  // When the client requests the invoice by id
  await page.getByRole('searchbox', { name: 'Invoice id' }).fill('ci-paid-1');
  await page.getByRole('button', { name: 'Look up' }).click();
  // Then the invoice is returned
  const invoice = page.getByRole('region', { name: 'Invoice A-0101' });
  await expect(invoice).toContainText('Paid');
  await expect(invoice).toContainText('2026-03-02');
  await expect(invoice).toContainText('120.00');
});

test('invoicing.invoices.faed: Look up a missing invoice', async ({ page }) => {
  // Given no invoice exists with the requested id
  await mockApi(page, [
    {
      method: 'getInvoice',
      args: { id: 'ci-missing-1' },
      reject: { status: 404, body: { title: 'Not Found' } },
    },
  ]);
  await page.goto('/check-an-invoice');
  // When the client requests the invoice by id
  await page
    .getByRole('searchbox', { name: 'Invoice id' })
    .fill('ci-missing-1');
  await page.getByRole('button', { name: 'Look up' }).click();
  // Then the request fails with "No invoice with that id"
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(
    'No invoice with that id',
  );
});
