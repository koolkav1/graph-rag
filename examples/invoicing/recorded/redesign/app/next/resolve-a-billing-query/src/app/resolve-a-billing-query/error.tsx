'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { LookupForm } from './lookup-form';

/**
 * Anything the page could not show. The backend's refusals and a backend
 * that cannot be reached show on the page itself, so this is for the rest.
 * It keeps the look-up form; "Try again" uses `retry`, which (Next.js 16)
 * refreshes the route and reads again, where `reset` only re-renders what
 * failed. Next.js clears the boundary only when the path changes, so a new
 * `?id=` clears it here.
 */
export default function ResolveABillingQueryError({
  retry,
  reset,
}: {
  retry: () => void;
  reset: () => void;
}) {
  const id = useSearchParams().get('id');
  const [failedFor] = useState(id);
  useEffect(() => {
    if (id !== failedFor) reset();
  }, [id, failedFor, reset]);
  return (
    <>
      <h1 className="text-2xl font-semibold">Billing queries</h1>
      <LookupForm />
      <p role="alert" className="mt-4 text-status-bug">
        The invoice could not be shown: something went wrong
      </p>
      <button
        type="button"
        onClick={retry}
        className="mt-4 rounded-control bg-brand-primary px-3 py-1 font-semibold text-surface-panel"
      >
        Try again
      </button>
    </>
  );
}
