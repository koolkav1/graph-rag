import { expect, test } from '@playwright/test';
import { mockApi } from './support/mock-api';

test('invoicing.credit-notes.394d: Reject a credit note for an unpaid invoice', async ({
  page,
}) => {
  // Given an invoice whose status is not "Paid"
  await mockApi(page, [
    {
      method: 'issueCreditNote',
      args: { id: 'ex-open-1', body: { amount: 50 } },
      reject: {
        status: 400,
        body: { title: 'Only paid invoices can be credited' },
      },
    },
  ]);
  await page.goto('/explain-a-rejected-credit-note');
  // When the user submits a credit note amount
  await page.getByRole('textbox', { name: 'Invoice id' }).fill('ex-open-1');
  await page.getByRole('spinbutton', { name: 'Amount' }).fill('50');
  await page.getByRole('button', { name: 'Try the credit note' }).click();
  // Then the request is rejected with "Only paid invoices can be credited"
  const why = page.getByRole('region', {
    name: 'Why the credit note was refused',
  });
  await expect(why).toContainText('Invoice ex-open-1, credit note of 50.00');
  await expect(why).toContainText('The invoice has not been paid yet.');
  await expect(why).toContainText('Only paid invoices can be credited');
});

test('invoicing.credit-notes.1cde: Reject a credit note larger than the invoice total', async ({
  page,
}) => {
  // Given an invoice with status "Paid"
  await mockApi(page, [
    {
      method: 'issueCreditNote',
      args: { id: 'ex-paid-2', body: { amount: 500 } },
      reject: {
        status: 400,
        body: { title: 'Credit note exceeds invoice total' },
      },
    },
  ]);
  await page.goto('/explain-a-rejected-credit-note');
  // When the user submits an amount above the invoice total
  await page.getByRole('textbox', { name: 'Invoice id' }).fill('ex-paid-2');
  await page.getByRole('spinbutton', { name: 'Amount' }).fill('500');
  await page.getByRole('button', { name: 'Try the credit note' }).click();
  // Then the request is rejected with "Credit note exceeds invoice total"
  const why = page.getByRole('region', {
    name: 'Why the credit note was refused',
  });
  await expect(why).toContainText('Invoice ex-paid-2, credit note of 500.00');
  await expect(why).toContainText(
    'The credit note is larger than the invoice total.',
  );
  await expect(why).toContainText('Credit note exceeds invoice total');
});
