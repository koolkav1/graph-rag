import { Button } from '../ui/button';
import { Field } from '../ui/field';
import { Panel } from '../ui/panel';
import {
  type CreditNote,
  inPlainWords,
  isRefusal,
  reasonOf,
  useExplainARejectedCreditNote,
} from './use-explain-a-rejected-credit-note';

const INPUT =
  'rounded-control border border-border-subtle bg-surface-page px-2 py-1 text-text-body';

/** The invoice id and a positive amount from the form, or null. */
export function creditNoteFrom(form: HTMLFormElement): CreditNote | null {
  const data = new FormData(form);
  const id = String(data.get('id') ?? '').trim();
  const amount = Number(data.get('amount'));
  return id && Number.isFinite(amount) && amount > 0 ? { id, amount } : null;
}

// The brief lists only the credit-note endpoint for this screen, so it issues
// the credit note and explains a refusal; there is no endpoint to read a
// refused credit note.
export function ExplainARejectedCreditNote() {
  const issue = useExplainARejectedCreditNote();
  const reason = issue.isError ? reasonOf(issue.error) : '';
  return (
    <>
      <h1 className="text-2xl font-semibold">Rejected credit notes</h1>
      <p className="mt-2 text-text-muted">
        Issue the credit note a customer asked for. If the backend refuses it,
        this page says why in plain words.
      </p>
      <form
        className="mt-4 flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const note = creditNoteFrom(event.currentTarget);
          if (note && !issue.isPending) issue.mutate(note);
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
        <Button busy={issue.isPending}>Issue credit note</Button>
      </form>
      {issue.isSuccess && (
        <p role="status" className="mt-4">
          Credit note of {issue.variables.amount.toFixed(2)} issued against
          invoice {issue.variables.id}
        </p>
      )}
      {issue.isError && isRefusal(issue.error) && (
        <Panel title="Why the credit note was refused">
          <p>
            Invoice {issue.variables.id}, credit note of{' '}
            {issue.variables.amount.toFixed(2)}
          </p>
          <p className="font-semibold">{inPlainWords(reason)}</p>
          <p className="text-text-muted">The backend said: {reason}</p>
        </Panel>
      )}
      {issue.isError && !isRefusal(issue.error) && (
        <p role="alert" className="mt-4 text-status-bug">
          The credit note could not be issued: {reason}
        </p>
      )}
    </>
  );
}
