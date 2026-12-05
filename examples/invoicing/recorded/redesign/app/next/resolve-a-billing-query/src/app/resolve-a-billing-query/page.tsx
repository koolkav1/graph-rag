import { Suspense } from 'react';
import { Lookup, type SearchParams } from './lookup';
import { LookupForm } from './lookup-form';

export default function ResolveABillingQueryPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  return (
    <>
      <h1 className="text-2xl font-semibold">Billing queries</h1>
      <p className="mt-2 text-text-muted">
        Find the invoice a customer asks about, then credit part or all of it.
      </p>
      <LookupForm />
      <Suspense fallback={null}>
        <Lookup searchParams={searchParams} />
      </Suspense>
    </>
  );
}
