import { useState } from 'react';
import { InvoiceSummary } from './invoice-summary';
import { LookupForm } from './lookup-form';
import { lookupError, useCheckAnInvoice } from './use-check-an-invoice';

export function CheckAnInvoice() {
  const [id, setId] = useState('');
  const invoice = useCheckAnInvoice(id);
  return (
    <>
      <h1 className="text-2xl font-semibold">Check an invoice</h1>
      <p className="mt-2 text-text-muted">
        Look an invoice up by its id to tell a customer where it stands.
      </p>
      <LookupForm
        busy={invoice.isFetching}
        onLookUp={(next) => {
          // The same id again reads again, so a failed look-up can be retried.
          if (next === id) void invoice.refetch();
          else setId(next);
        }}
      />
      {invoice.isFetching && (
        <p role="status" className="mt-4 text-text-muted">
          Looking up the invoice
        </p>
      )}
      {invoice.isError && (
        <p role="alert" className="mt-4 text-status-bug">
          {lookupError(invoice.error)}
        </p>
      )}
      {invoice.isSuccess && <InvoiceSummary invoice={invoice.data} />}
    </>
  );
}
