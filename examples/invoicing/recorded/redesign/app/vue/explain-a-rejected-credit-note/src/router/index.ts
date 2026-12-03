import { createRouter, createWebHistory } from 'vue-router';
import { previewRoutes } from '../redesign-env';
import StartView from '../views/StartView.vue';

/**
 * One route per approved screen (redesign/screens/decision.json), at
 * /<screen key>, in the decision's order. A route with meta.title is listed
 * in the navigation. previewRoutes is the chat designs preview (D36), which
 * the settings module hands over only when REDESIGN_PREVIEW_CHAT is true;
 * keep it last.
 */
export const routes = [
  { path: '/', name: 'start', component: StartView },
  {
    path: '/close-the-month',
    name: 'close-the-month',
    meta: { title: 'Close the month' },
    component: () => import('../app/close-the-month/CloseTheMonthView.vue'),
  },
  {
    path: '/correct-a-closed-month',
    name: 'correct-a-closed-month',
    meta: { title: 'Correct a closed month' },
    component: () =>
      import('../app/correct-a-closed-month/CorrectAClosedMonthView.vue'),
  },
  {
    path: '/resolve-a-billing-query',
    name: 'resolve-a-billing-query',
    meta: { title: 'Billing queries' },
    component: () =>
      import('../app/resolve-a-billing-query/ResolveABillingQueryView.vue'),
  },
  {
    path: '/check-an-invoice',
    name: 'check-an-invoice',
    meta: { title: 'Check an invoice' },
    component: () => import('../app/check-an-invoice/CheckAnInvoiceView.vue'),
  },
  {
    path: '/explain-a-rejected-credit-note',
    name: 'explain-a-rejected-credit-note',
    meta: { title: 'Rejected credit notes' },
    component: () =>
      import(
        '../app/explain-a-rejected-credit-note/ExplainARejectedCreditNoteView.vue'
      ),
  },
  ...previewRoutes,
];

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
});

export default router;
