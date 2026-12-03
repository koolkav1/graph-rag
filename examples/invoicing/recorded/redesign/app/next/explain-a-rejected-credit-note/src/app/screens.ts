/**
 * The navigation: one entry per approved screen
 * (redesign/screens/decision.json), in the decision's order. Each screen is
 * the page at src/app/<screen key>/page.tsx.
 */
export const screens: { href: string; title: string }[] = [
  { href: '/close-the-month', title: 'Close the month' },
  { href: '/correct-a-closed-month', title: 'Correct a closed month' },
  { href: '/resolve-a-billing-query', title: 'Billing queries' },
  { href: '/check-an-invoice', title: 'Check an invoice' },
  { href: '/explain-a-rejected-credit-note', title: 'Rejected credit notes' },
];
