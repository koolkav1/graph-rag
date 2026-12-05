import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Button } from '../ui/button';
import { Field } from '../ui/field';
import { Panel } from '../ui/panel';
import { ExplainARejectedCreditNoteStore } from './explain-a-rejected-credit-note.store';

// This screen has only the credit-note endpoint, so it issues the credit
// note a customer asked for and explains a refusal in plain words. There is
// no endpoint to read a refused credit note, so the invoice is named by its id.
@Component({
  selector: 'app-explain-a-rejected-credit-note',
  imports: [Button, Field, Panel],
  templateUrl: './explain-a-rejected-credit-note.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [ExplainARejectedCreditNoteStore],
})
export class ExplainARejectedCreditNote {
  protected readonly store = inject(ExplainARejectedCreditNoteStore);

  protected issueCreditNote(event: Event, id: string, amount: number): void {
    event.preventDefault();
    const invoice = id.trim();
    if (invoice && Number.isFinite(amount) && amount > 0)
      void this.store.issueCreditNote({ id: invoice, amount });
  }
}
