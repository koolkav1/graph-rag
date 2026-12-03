import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Field } from "../ui/field";
import { reasonOf, useCloseTheMonth } from "./use-close-the-month";

/** The id typed into a form's "id" field, trimmed. */
export function idFrom(form: HTMLFormElement): string {
  return String(new FormData(form).get("id") ?? "").trim();
}

// The brief lists only the lock endpoint, so the month picker and the table
// of the month's invoices in the design have nothing to show: the person
// locks each invoice by its id.
export function CloseTheMonth() {
  const lock = useCloseTheMonth();
  return (
    <>
      <h1 className="text-2xl font-semibold">Close the month</h1>
      <p className="mt-2 text-text-muted">
        Lock each invoice of the month by its id. A locked invoice no longer
        changes; correct it with a credit note.
      </p>
      <form
        className="mt-4 flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const id = idFrom(event.currentTarget);
          if (id) lock.mutate(id);
        }}
      >
        <Field label="Invoice id">
          <input
            name="id"
            type="text"
            className="rounded-control border border-border-subtle bg-surface-page px-2 py-1 text-text-body"
          />
        </Field>
        <Button busy={lock.isPending}>Lock</Button>
      </form>
      {lock.isSuccess && (
        <p role="status" className="mt-4">
          Invoice {lock.variables} is <Badge>Locked</Badge>
        </p>
      )}
      {lock.isError && (
        <p role="alert" className="mt-4 text-status-bug">
          The invoice could not be locked: {reasonOf(lock.error)}
        </p>
      )}
    </>
  );
}
