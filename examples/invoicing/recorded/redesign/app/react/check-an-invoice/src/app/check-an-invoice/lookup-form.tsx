import { Button } from '../ui/button';
import { Field } from '../ui/field';

/** A search box for an invoice id; hands over the id, trimmed, when it is not empty. */
export function LookupForm({
  busy,
  onLookUp,
}: {
  busy: boolean;
  onLookUp: (id: string) => void;
}) {
  return (
    <form
      role="search"
      className="mt-4 flex items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const id = String(
          new FormData(event.currentTarget).get('id') ?? '',
        ).trim();
        if (id) onLookUp(id);
      }}
    >
      <Field label="Invoice id">
        <input
          name="id"
          type="search"
          className="rounded-control border border-border-subtle bg-surface-page px-2 py-1 text-text-body"
        />
      </Field>
      <Button busy={busy}>Look up</Button>
    </form>
  );
}
