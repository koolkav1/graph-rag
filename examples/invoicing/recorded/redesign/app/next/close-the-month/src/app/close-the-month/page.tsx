import { LockForm } from './lock-form';

// The brief lists only the lock endpoint, so the month picker and the table
// of the month's invoices in the design have nothing to show: the person
// locks each invoice by its id.
export default function CloseTheMonthPage() {
  return (
    <>
      <h1 className="text-2xl font-semibold">Close the month</h1>
      <p className="mt-2 text-text-muted">
        Lock each invoice of the month by its id. A locked invoice no longer
        changes; correct it with a credit note.
      </p>
      <LockForm />
    </>
  );
}
