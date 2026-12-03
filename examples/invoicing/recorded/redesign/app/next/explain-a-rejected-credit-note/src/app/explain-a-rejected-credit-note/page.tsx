import { Attempt } from './attempt';

// The brief lists no read endpoint for this screen, so the invoice is named
// by its id: the person types the credit note asked for, and the screen
// tries it to learn why the backend refuses it.
export default function ExplainARejectedCreditNotePage() {
  return (
    <>
      <h1 className="text-2xl font-semibold">Rejected credit notes</h1>
      <p className="mt-2 text-text-muted">
        Enter the credit note a customer asked for to see why it did not go
        through.
      </p>
      <Attempt />
    </>
  );
}
