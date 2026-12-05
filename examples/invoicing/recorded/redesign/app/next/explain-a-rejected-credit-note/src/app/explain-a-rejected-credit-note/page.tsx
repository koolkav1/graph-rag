import { Attempt } from './attempt';

// The brief lists only the credit-note endpoint for this screen, so it issues
// the credit note a customer asked for and explains a refusal in plain words;
// there is no endpoint to read a refused credit note.
export default function ExplainARejectedCreditNotePage() {
  return (
    <>
      <h1 className="text-2xl font-semibold">Rejected credit notes</h1>
      <p className="mt-2 text-text-muted">
        Issue the credit note a customer asked for. If the backend refuses it,
        this page says why in plain words.
      </p>
      <Attempt />
    </>
  );
}
