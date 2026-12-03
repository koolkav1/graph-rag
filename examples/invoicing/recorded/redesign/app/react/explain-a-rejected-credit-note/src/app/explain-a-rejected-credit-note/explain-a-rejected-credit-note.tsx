import { Button } from "../ui/button";
import { Field } from "../ui/field";
import { Panel } from "../ui/panel";
import {
  type CreditNote,
  inPlainWords,
  reasonOf,
  useExplainARejectedCreditNote,
} from "./use-explain-a-rejected-credit-note";

const INPUT =
  "rounded-control border border-border-subtle bg-surface-page px-2 py-1 text-text-body";

/** The invoice id and a positive amount from the form, or null. */
export function creditNoteFrom(form: HTMLFormElement): CreditNote | null {
  const data = new FormData(form);
  const id = String(data.get("id") ?? "").trim();
  const amount = Number(data.get("amount"));
  return id && Number.isFinite(amount) && amount > 0 ? { id, amount } : null;
}

// The brief lists no read endpoint for this screen, so the invoice is named
// by its id: the person types the credit note asked for, and the screen
// tries it to learn why the backend refuses it.
export function ExplainARejectedCreditNote() {
  const attempt = useExplainARejectedCreditNote();
  const reason = attempt.isError ? reasonOf(attempt.error) : "";
  return (
    <>
      <h1 className="text-2xl font-semibold">Rejected credit notes</h1>
      <p className="mt-2 text-text-muted">
        Enter the credit note a customer asked for to see why it did not go
        through.
      </p>
      <form
        className="mt-4 flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const note = creditNoteFrom(event.currentTarget);
          if (note) attempt.mutate(note);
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
        <Button busy={attempt.isPending}>Try the credit note</Button>
      </form>
      {attempt.isSuccess && (
        <p role="status" className="mt-4">
          The credit note went through, so there is nothing to explain.
        </p>
      )}
      {attempt.isError && (
        <Panel title="Why the credit note was refused">
          <p>
            Invoice {attempt.variables.id}, credit note of{" "}
            {attempt.variables.amount.toFixed(2)}
          </p>
          <p className="font-semibold">{inPlainWords(reason)}</p>
          <p className="text-text-muted">The backend said: {reason}</p>
        </Panel>
      )}
    </>
  );
}
