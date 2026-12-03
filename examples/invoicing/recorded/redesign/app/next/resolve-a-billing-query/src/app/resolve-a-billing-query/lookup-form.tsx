'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { Button } from '../ui/button';
import { Field } from '../ui/field';

/** The id typed into a form's "id" field, trimmed. */
export function idFrom(form: HTMLFormElement): string {
  return String(new FormData(form).get('id') ?? '').trim();
}

/** A search box for an invoice id: puts the id in the address, which the page reads. */
export function LookupForm() {
  const router = useRouter();
  const [busy, startTransition] = useTransition();
  return (
    <form
      role="search"
      className="mt-4 flex items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const id = idFrom(event.currentTarget);
        if (id)
          startTransition(() =>
            router.push(
              `/resolve-a-billing-query?id=${encodeURIComponent(id)}`,
            ),
          );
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
