import { expect, test } from '@playwright/test';
import { mockApi } from './support/mock-api';

test('invoicing.locking.c23d: Lock an invoice', async ({ page }) => {
  // Given a user with the "Finance.Admin" role
  await mockApi(page, [
    { method: 'lockInvoice', args: { id: 'cc-open-1' }, resolve: null },
  ]);
  await page.goto('/correct-a-closed-month');
  // When the user locks an invoice by id
  await page.getByRole('textbox', { name: 'Invoice id' }).fill('cc-open-1');
  await page.getByRole('button', { name: 'Lock' }).click();
  // Then the invoice status is set to "Locked"
  await expect(page.getByRole('main').getByRole('status')).toHaveText(
    'Invoice cc-open-1 is Locked',
  );
});

test('invoicing.credit-notes.b7cc: Issue a credit note against a paid invoice', async ({
  page,
}) => {
  // Given an invoice with status "Paid"
  // And a user with the "Finance.Write" role
  await mockApi(page, [
    {
      method: 'issueCreditNote',
      args: { id: 'cc-paid-2', body: { amount: 40 } },
      resolve: null,
    },
  ]);
  await page.goto('/correct-a-closed-month');
  // When the user submits a credit note amount
  await page.getByRole('textbox', { name: 'Invoice id' }).fill('cc-paid-2');
  await page.getByRole('spinbutton', { name: 'Amount' }).fill('40');
  await page.getByRole('button', { name: 'Issue credit note' }).click();
  // Then the credit note is added to the invoice
  await expect(page.getByRole('main').getByRole('status')).toHaveText(
    'Credit note of 40.00 added to invoice cc-paid-2',
  );
});
