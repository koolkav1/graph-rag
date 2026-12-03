import { useState } from "react";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Field } from "../ui/field";
import { Panel } from "../ui/panel";
import { reasonOf, useCorrectAClosedMonth } from "./use-correct-a-closed-month";

const INPUT =
  "rounded-control border border-border-subtle bg-surface-page px-2 py-1 text-text-body";

/** A positive amount typed into a form's "amount" field, or null. */
export function amountFrom(form: HTMLFormElement): number | null {
  const amount = Number(new FormData(form).get("amount"));
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

// The brief lists no read endpoint for this screen, so the invoice is named
// by its id rather than shown, and CreditNoteRequest has no reason field:
// the design's reason box is left out.
export function CorrectAClosedMonth() {
  const [id, setId] = useState("");
  const { lock, credit, lockInvoice, issueCreditNote } =
    useCorrectAClosedMonth();
  const invoice = id.trim();
  return (
    <>
      <h1 className="text-2xl font-semibold">Correct a closed month</h1>
      <p className="mt-2 text-text-muted">
        An invoice in a closed month is locked and never edited: correct it with
        a credit note.
      </p>
      <div className="mt-4 max-w-xs">
        <Field label="Invoice id">
          <input
            type="text"
            value={id}
            onChange={(event) => setId(event.target.value)}
            className={INPUT}
          />
        </Field>
      </div>
      <Panel title="Lock the invoice">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (invoice) lockInvoice(invoice);
          }}
        >
          <Button busy={lock.isPending}>Lock</Button>
        </form>
      </Panel>
      <Panel title="Issue a credit note">
        <form
          className="flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const amount = amountFrom(event.currentTarget);
            if (invoice && amount !== null)
              issueCreditNote({ id: invoice, amount });
          }}
        >
          <Field label="Amount">
            <input
              name="amount"
              type="number"
              min="0"
              step="0.01"
              className={INPUT}
            />
          </Field>
          <Button busy={credit.isPending}>Issue credit note</Button>
        </form>
      </Panel>
      {lock.isSuccess && (
        <p role="status" className="mt-4">
          Invoice {lock.variables} is <Badge>Locked</Badge>
        </p>
      )}
      {credit.isSuccess && (
        <p role="status" className="mt-4">
          Credit note of {credit.variables.amount.toFixed(2)} added to invoice{" "}
          {credit.variables.id}
        </p>
      )}
      {lock.isError && (
        <p role="alert" className="mt-4 text-status-bug">
          The invoice could not be locked: {reasonOf(lock.error)}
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
