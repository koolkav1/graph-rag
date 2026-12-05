'use client';

import { startTransition, useActionState } from 'react';
import { Button } from '../ui/button';
import { Field } from '../ui/field';
import { creditInvoice, type CreditOutcome } from './actions';

const IDLE: CreditOutcome = { kind: 'idle' };

/** A positive amount typed into a form's "amount" field, or null. */
export function amountFrom(form: HTMLFormElement): number | null {
  const amount = Number(new FormData(form).get('amount'));
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

/** Credits part or all of the invoice shown, and says how that went. */
export function CreditForm({ id, number }: { id: string; number: string }) {
  const [outcome, credit, busy] = useActionState(creditInvoice, IDLE);
  return (
    <>
      <form
        className="flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const amount = amountFrom(event.currentTarget);
          if (amount !== null) startTransition(() => credit({ id, amount }));
        }}
      >
        <Field label="Amount">
          <input
            name="amount"
            type="number"
            min="0"
            step="0.01"
            className="rounded-control border border-border-subtle bg-surface-page px-2 py-1 text-text-body"
          />
        </Field>
        <Button busy={busy}>Credit</Button>
      </form>
      {outcome.kind === 'credited' && (
        <p role="status">
          {`Credit note of ${outcome.amount.toFixed(2)} added to invoice ${number}`}
        </p>
      )}
      {outcome.kind === 'refused' && (
        <p role="alert" className="text-status-bug">
          {`The credit note was refused: ${outcome.reason}`}
        </p>
      )}
    </>
  );
}
