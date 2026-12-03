'use client';

/** When the backend cannot be reached at all; its refusals show on the page. */
export default function ResolveABillingQueryError({ reset }: { reset: () => void }) {
  return (
    <>
      <h1 className="text-2xl font-semibold">Billing queries</h1>
      <p role="alert" className="mt-4 text-status-bug">
        The invoice could not be looked up: the backend could not be reached
      </p>
      <button
        type="button"
        onClick={reset}
        className="mt-4 rounded-control bg-brand-primary px-3 py-1 font-semibold text-surface-panel"
      >
        Try again
      </button>
    </>
  );
}
