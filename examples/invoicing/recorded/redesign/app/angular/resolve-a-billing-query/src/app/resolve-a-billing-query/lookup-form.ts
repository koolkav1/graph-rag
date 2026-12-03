import {
  ChangeDetectionStrategy,
  Component,
  input,
  output,
} from '@angular/core';
import { Button } from '../ui/button';
import { Field } from '../ui/field';

/** A search box for an invoice id; hands over the id, trimmed, when it is not empty. */
@Component({
  selector: 'app-resolve-a-billing-query-lookup-form',
  imports: [Button, Field],
  templateUrl: './lookup-form.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LookupForm {
  readonly busy = input(false);
  readonly lookUp = output<string>();

  protected submit(event: Event, id: string): void {
    event.preventDefault();
    const invoice = id.trim();
    if (invoice) this.lookUp.emit(invoice);
  }
}
