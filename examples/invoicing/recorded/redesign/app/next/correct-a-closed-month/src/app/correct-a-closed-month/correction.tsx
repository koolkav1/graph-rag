'use client';

import { startTransition, useActionState, useState } from 'react';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Field } from '../ui/field';
import { Panel } from '../ui/panel';
import { type CorrectionOutcome, correctInvoice } from './actions';

const IDLE: CorrectionOutcome = { kind: 'idle' };

const INPUT =
  'rounded-control border border-border-subtle bg-surface-page px-2 py-1 text-text-body';

/** A positive amount typed into a form's "amount" field, or null. */
export function amountFrom(form: HTMLFormElement): number | null {
  const amount = Number(new FormData(form).get('amount'));
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

/** The outcome as the person reads it. */
function Outcome({ outcome }: { outcome: CorrectionOutcome }) {
  switch (outcome.kind) {
    case 'locked':
      return (
        <p role="status" className="mt-4">
          Invoice {outcome.id} is <Badge>Locked</Badge>
        </p>
      );
    case 'credited':
      return (
        <p role="status" className="mt-4">
          {`Credit note of ${outcome.amount.toFixed(2)} added to invoice ${outcome.id}`}
        </p>
      );
    case 'refused':
      return (
        <p role="alert" className="mt-4 text-status-bug">
          {outcome.correction === 'lock'
            ? `The invoice could not be locked: ${outcome.reason}`
            : `The credit note was refused: ${outcome.reason}`}
        </p>
      );
    case 'invalid':
      return (
        <p role="alert" className="mt-4 text-status-bug">
          The correction was refused: an invoice id, and for a credit note a
          positive amount, are needed
        </p>
      );
    default:
      return null;
  }
}

/**
 * One invoice id, then the two corrections a closed month allows. One runs at
 * a time: while either call runs both buttons are disabled and neither starts.
 */
export function Correction() {
  const [id, setId] = useState('');
  const [outcome, correct, busy] = useActionState(correctInvoice, IDLE);
  const invoice = id.trim();
  return (
    <>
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
            if (invoice && !busy)
              startTransition(() => correct({ kind: 'lock', id: invoice }));
          }}
        >
          <Button busy={busy}>Lock</Button>
        </form>
      </Panel>
      <Panel title="Issue a credit note">
        <form
          className="flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const amount = amountFrom(event.currentTarget);
            if (invoice && amount !== null && !busy)
              startTransition(() =>
                correct({ kind: 'credit', id: invoice, amount }),
              );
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
          <Button busy={busy}>Issue credit note</Button>
        </form>
      </Panel>
      <Outcome outcome={outcome} />
    </>
  );
}
