import { Route } from '@angular/router';
import { previewRoutes } from '../redesign-env';
import { Start } from './start';

/**
 * One route per approved screen (redesign/screens/decision.json), at
 * /<screen key>, in the decision's order. A route with a title is listed in
 * the navigation. previewRoutes is the chat designs preview (D36), which
 * the settings module hands over only when REDESIGN_PREVIEW_CHAT is true;
 * keep it last.
 */
export const appRoutes: Route[] = [
  { path: '', component: Start },
  {
    path: 'close-the-month',
    title: 'Close the month',
    loadComponent: () =>
      import('./close-the-month/close-the-month').then((m) => m.CloseTheMonth),
  },
  {
    path: 'correct-a-closed-month',
    title: 'Correct a closed month',
    loadComponent: () =>
      import('./correct-a-closed-month/correct-a-closed-month').then(
        (m) => m.CorrectAClosedMonth,
      ),
  },
  {
    path: 'resolve-a-billing-query',
    title: 'Billing queries',
    loadComponent: () =>
      import('./resolve-a-billing-query/resolve-a-billing-query').then(
        (m) => m.ResolveABillingQuery,
      ),
  },
  {
    path: 'check-an-invoice',
    title: 'Check an invoice',
    loadComponent: () =>
      import('./check-an-invoice/check-an-invoice').then((m) => m.CheckAnInvoice),
  },
  {
    path: 'explain-a-rejected-credit-note',
    title: 'Rejected credit notes',
    loadComponent: () =>
      import('./explain-a-rejected-credit-note/explain-a-rejected-credit-note').then(
        (m) => m.ExplainARejectedCreditNote,
      ),
  },
  ...previewRoutes,
];
