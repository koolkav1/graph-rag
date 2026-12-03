import { Button } from "../ui/button";
import { Field } from "../ui/field";

/** An amount to credit; hands it over when it is a positive number. */
export function CreditForm({
  busy,
  onCredit,
}: {
  busy: boolean;
  onCredit: (amount: number) => void;
}) {
  return (
    <form
      className="flex items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const amount = Number(new FormData(event.currentTarget).get("amount"));
        if (Number.isFinite(amount) && amount > 0) onCredit(amount);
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
  );
}
