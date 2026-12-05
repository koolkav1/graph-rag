'use client';

import { startTransition, useActionState } from 'react';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Field } from '../ui/field';
import { lockInvoice, type LockOutcome } from './actions';

const IDLE: LockOutcome = { kind: 'idle' };

/** The id typed into a form's "id" field, trimmed. */
export function idFrom(form: HTMLFormElement): string {
  return String(new FormData(form).get('id') ?? '').trim();
}

/** Locks an invoice by the id typed in, and says how that went. */
export function LockForm() {
  const [outcome, lock, busy] = useActionState(lockInvoice, IDLE);
  return (
    <>
      <form
        className="mt-4 flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const id = idFrom(event.currentTarget);
          if (id) startTransition(() => lock(id));
        }}
      >
        <Field label="Invoice id">
          <input
            name="id"
            type="text"
            className="rounded-control border border-border-subtle bg-surface-page px-2 py-1 text-text-body"
          />
        </Field>
        <Button busy={busy}>Lock</Button>
      </form>
      {outcome.kind === 'locked' && (
        <p role="status" className="mt-4">
          Invoice {outcome.id} is <Badge>Locked</Badge>
        </p>
      )}
      {outcome.kind === 'refused' && (
        <p role="alert" className="mt-4 text-status-bug">
          {`The invoice could not be locked: ${outcome.reason}`}
        </p>
      )}
    </>
  );
}
