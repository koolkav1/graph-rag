import { lazy, type ReactNode, Suspense } from "react";
import { previewRoutes } from "../redesign-env";
import { Start } from "./start";

const CloseTheMonth = lazy(() =>
  import("./close-the-month/close-the-month").then((m) => ({
    default: m.CloseTheMonth,
  })),
);
const CorrectAClosedMonth = lazy(() =>
  import("./correct-a-closed-month/correct-a-closed-month").then((m) => ({
    default: m.CorrectAClosedMonth,
  })),
);
const ResolveABillingQuery = lazy(() =>
  import("./resolve-a-billing-query/resolve-a-billing-query").then((m) => ({
    default: m.ResolveABillingQuery,
  })),
);
const CheckAnInvoice = lazy(() =>
  import("./check-an-invoice/check-an-invoice").then((m) => ({
    default: m.CheckAnInvoice,
  })),
);
const ExplainARejectedCreditNote = lazy(() =>
  import("./explain-a-rejected-credit-note/explain-a-rejected-credit-note").then(
    (m) => ({ default: m.ExplainARejectedCreditNote }),
  ),
);

const loading = <p role="status">Loading</p>;

export interface AppRoute {
  path: string;
  /** Listed in the navigation when set. */
  title?: string;
  element: ReactNode;
}

/**
 * One route per approved screen (redesign/screens/decision.json), at
 * /<screen key>, in the decision's order. previewRoutes is the chat designs
 * preview (D36), which the settings module hands over only when
 * REDESIGN_PREVIEW_CHAT is true; keep it last.
 */
export const routes: AppRoute[] = [
  { path: "/", element: <Start /> },
  {
    path: "/close-the-month",
    title: "Close the month",
    element: (
      <Suspense fallback={loading}>
        <CloseTheMonth />
      </Suspense>
    ),
  },
  {
    path: "/correct-a-closed-month",
    title: "Correct a closed month",
    element: (
      <Suspense fallback={loading}>
        <CorrectAClosedMonth />
      </Suspense>
    ),
  },
  {
    path: "/resolve-a-billing-query",
    title: "Billing queries",
    element: (
      <Suspense fallback={loading}>
        <ResolveABillingQuery />
      </Suspense>
    ),
  },
  {
    path: "/check-an-invoice",
    title: "Check an invoice",
    element: (
      <Suspense fallback={loading}>
        <CheckAnInvoice />
      </Suspense>
    ),
  },
  {
    path: "/explain-a-rejected-credit-note",
    title: "Rejected credit notes",
    element: (
      <Suspense fallback={loading}>
        <ExplainARejectedCreditNote />
      </Suspense>
    ),
  },
  ...previewRoutes,
];
