import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Field } from '../ui/field';
import { CloseTheMonthStore } from './close-the-month.store';

// The brief lists only the lock endpoint, so the month picker and the table
// of the month's invoices in the design have nothing to show: the person
// locks each invoice by its id.
@Component({
  selector: 'app-close-the-month',
  imports: [Badge, Button, Field],
  templateUrl: './close-the-month.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [CloseTheMonthStore],
})
export class CloseTheMonth {
  protected readonly store = inject(CloseTheMonthStore);

  protected lock(event: Event, id: string): void {
    event.preventDefault();
    const invoice = id.trim();
    if (invoice) void this.store.lock(invoice);
  }
}
