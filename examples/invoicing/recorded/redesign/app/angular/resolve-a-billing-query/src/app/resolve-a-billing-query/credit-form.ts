import {
  ChangeDetectionStrategy,
  Component,
  input,
  output,
} from '@angular/core';
import { Button } from '../ui/button';
import { Field } from '../ui/field';

/** An amount to credit; hands it over when it is a positive number. */
@Component({
  selector: 'app-credit-form',
  imports: [Button, Field],
  templateUrl: './credit-form.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CreditForm {
  readonly busy = input(false);
  readonly credit = output<number>();

  protected submit(event: Event, amount: number): void {
    event.preventDefault();
    if (Number.isFinite(amount) && amount > 0) this.credit.emit(amount);
  }
}
