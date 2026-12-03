import { expect, test } from '@playwright/test';
import { mockApi } from './support/mock-api';

test('invoicing.locking.c23d: Lock an invoice', async ({ page }) => {
  // Given a user with the "Finance.Admin" role
  await mockApi(page, [
    { method: 'lockInvoice', args: { id: 'cm-open-1' }, resolve: null },
  ]);
  await page.goto('/close-the-month');
  // When the user locks an invoice by id
  await page.getByRole('textbox', { name: 'Invoice id' }).fill('cm-open-1');
  await page.getByRole('button', { name: 'Lock' }).click();
  // Then the invoice status is set to "Locked"
  await expect(page.getByRole('main').getByRole('status')).toHaveText(
    'Invoice cm-open-1 is Locked',
  );
});
