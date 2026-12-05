import { Suspense } from 'react';
import { lookUpInvoice, lookupError } from './data';
import { InvoiceSummary } from './invoice-summary';

/** The page's search parameters, as Next.js hands them over. */
export type SearchParams = Promise<
  Record<string, string | string[] | undefined>
>;

/** The id in the address (`?id=`), trimmed; empty when there is none. */
export function idOf(
  params: Record<string, string | string[] | undefined>,
): string {
  const id = params['id'];
  return (Array.isArray(id) ? (id[0] ?? '') : (id ?? '')).trim();
}

/** The invoice the address names, or why it cannot be shown. */
export async function InvoiceResult({ id }: { id: string }) {
  const lookup = await lookUpInvoice(id);
  if (!lookup.found)
    return (
      <p role="alert" className="mt-4 text-status-bug">
        {lookupError(lookup)}
      </p>
    );
  return <InvoiceSummary invoice={lookup.invoice} />;
}

/** Looks up the invoice the address names; each new id shows its own loading state. */
export async function Lookup({ searchParams }: { searchParams: SearchParams }) {
  const id = idOf(await searchParams);
  if (!id) return null;
  return (
    <Suspense
      key={id}
      fallback={
        <p role="status" className="mt-4 text-text-muted">
          Looking up the invoice
        </p>
      }
    >
      <InvoiceResult id={id} />
    </Suspense>
  );
}
