'use client';

import { startTransition, useActionState } from 'react';
import { Button } from '../ui/button';
import { Field } from '../ui/field';
import { Panel } from '../ui/panel';
import { type CreditNote, type IssueOutcome, issueNote } from './actions';

const IDLE: IssueOutcome = { kind: 'idle' };

const INPUT =
  'rounded-control border border-border-subtle bg-surface-page px-2 py-1 text-text-body';

const PLAIN: Record<string, string> = {
  'Only paid invoices can be credited':
    'The invoice has not been paid yet. Only a paid invoice can be credited.',
  'Credit note exceeds invoice total':
    'The credit note is larger than the invoice total. Ask for at most the total.',
};

/** The backend's reason in plain words. */
export function inPlainWords(reason: string): string {
  return (
    PLAIN[reason] ?? 'The backend gave a reason this screen does not know.'
  );
}

/** The invoice id and a positive amount from the form, or null. */
export function creditNoteFrom(form: HTMLFormElement): CreditNote | null {
  const data = new FormData(form);
  const id = String(data.get('id') ?? '').trim();
  const amount = Number(data.get('amount'));
  return id && Number.isFinite(amount) && amount > 0 ? { id, amount } : null;
}

/** Issues the credit note typed in and explains a refusal in plain words. */
export function Attempt() {
  const [outcome, issue, busy] = useActionState(issueNote, IDLE);
  return (
    <>
      <form
        className="mt-4 flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const note = creditNoteFrom(event.currentTarget);
          if (note) startTransition(() => issue(note));
        }}
      >
        <Field label="Invoice id">
          <input name="id" type="text" className={INPUT} />
        </Field>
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
      {outcome.kind === 'issued' && (
        <p role="status" className="mt-4">
          {`Credit note of ${outcome.amount.toFixed(2)} issued against invoice ${outcome.id}`}
        </p>
      )}
      {outcome.kind === 'failed' && (
        <p role="alert" className="mt-4 text-status-bug">
          {`The credit note could not be issued: ${outcome.reason}`}
        </p>
      )}
      {outcome.kind === 'refused' && (
        <Panel title="Why the credit note was refused">
          <p>{`Invoice ${outcome.id}, credit note of ${outcome.amount.toFixed(2)}`}</p>
          <p className="font-semibold">{inPlainWords(outcome.reason)}</p>
          <p className="text-text-muted">{`The backend said: ${outcome.reason}`}</p>
        </Panel>
      )}
    </>
  );
}
