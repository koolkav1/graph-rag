import { useState } from "react";
import { CreditForm } from "./credit-form";
import { InvoiceDetails } from "./invoice-details";
import { LookupForm } from "./lookup-form";
import {
  lookupError,
  reasonOf,
  useResolveABillingQuery,
} from "./use-resolve-a-billing-query";

export function ResolveABillingQuery() {
  const [id, setId] = useState("");
  const { invoice, credit } = useResolveABillingQuery(id);
  return (
    <>
      <h1 className="text-2xl font-semibold">Billing queries</h1>
      <p className="mt-2 text-text-muted">
        Find the invoice a customer asks about, then credit part or all of it.
      </p>
      <LookupForm
        busy={invoice.isFetching}
        onLookUp={(next) => {
          credit.reset();
          setId(next);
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
      {invoice.data && (
        <InvoiceDetails invoice={invoice.data}>
          <CreditForm
            busy={credit.isPending}
            onCredit={(amount) => credit.mutate(amount)}
          />
        </InvoiceDetails>
      )}
      {invoice.data && credit.isSuccess && (
        <p role="status" className="mt-4">
          Credit note of {credit.variables.toFixed(2)} added to invoice{" "}
          {invoice.data.number}
        </p>
      )}
      {credit.isError && (
        <p role="alert" className="mt-4 text-status-bug">
          The credit note was refused: {reasonOf(credit.error)}
        </p>
      )}
    </>
  );
}
