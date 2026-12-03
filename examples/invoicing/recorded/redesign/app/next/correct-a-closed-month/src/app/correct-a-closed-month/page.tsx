import { Correction } from './correction';

// The brief lists no read endpoint for this screen, so the invoice is named
// by its id rather than shown, and CreditNoteRequest has no reason field:
// the design's reason box is left out.
export default function CorrectAClosedMonthPage() {
  return (
    <>
      <h1 className="text-2xl font-semibold">Correct a closed month</h1>
      <p className="mt-2 text-text-muted">
        An invoice in a closed month is locked and never edited: correct it with
        a credit note.
      </p>
      <Correction />
    </>
  );
}
