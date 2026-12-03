import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Button } from '../ui/button';
import { Field } from '../ui/field';
import { Panel } from '../ui/panel';
import { ExplainARejectedCreditNoteStore } from './explain-a-rejected-credit-note.store';

// The brief lists no read endpoint for this screen, so the invoice is named
// by its id: the person types the credit note asked for, and the screen
// tries it to learn why the backend refuses it.
@Component({
  selector: 'app-explain-a-rejected-credit-note',
  imports: [Button, Field, Panel],
  templateUrl: './explain-a-rejected-credit-note.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [ExplainARejectedCreditNoteStore],
})
export class ExplainARejectedCreditNote {
  protected readonly store = inject(ExplainARejectedCreditNoteStore);

  protected tryCreditNote(event: Event, id: string, amount: number): void {
    event.preventDefault();
    const invoice = id.trim();
    if (invoice && Number.isFinite(amount) && amount > 0)
      void this.store.tryCreditNote({ id: invoice, amount });
  }
}
