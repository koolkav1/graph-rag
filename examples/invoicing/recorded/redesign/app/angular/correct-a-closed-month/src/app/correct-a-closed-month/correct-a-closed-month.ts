import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Field } from '../ui/field';
import { Panel } from '../ui/panel';
import { CorrectAClosedMonthStore } from './correct-a-closed-month.store';

// The brief lists no read endpoint for this screen, so the invoice is named
// by its id rather than shown, and CreditNoteRequest has no reason field:
// the design's reason box is left out.
@Component({
  selector: 'app-correct-a-closed-month',
  imports: [Badge, Button, Field, Panel],
  templateUrl: './correct-a-closed-month.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [CorrectAClosedMonthStore],
})
export class CorrectAClosedMonth {
  protected readonly store = inject(CorrectAClosedMonthStore);

  protected lock(event: Event, id: string): void {
    event.preventDefault();
    const invoice = id.trim();
    if (invoice) void this.store.lock(invoice);
  }

  protected issueCreditNote(event: Event, id: string, amount: number): void {
    event.preventDefault();
    const invoice = id.trim();
    if (invoice && Number.isFinite(amount) && amount > 0)
      void this.store.issueCreditNote({ id: invoice, amount });
  }
}
