import { Suspense } from 'react';
import { Lookup, type SearchParams } from './lookup';
import { LookupForm } from './lookup-form';

export default function CheckAnInvoicePage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  return (
    <>
      <h1 className="text-2xl font-semibold">Check an invoice</h1>
      <p className="mt-2 text-text-muted">
        Look an invoice up by its id to tell a customer where it stands.
      </p>
      <LookupForm />
      <Suspense fallback={null}>
        <Lookup searchParams={searchParams} />
      </Suspense>
    </>
  );
}
