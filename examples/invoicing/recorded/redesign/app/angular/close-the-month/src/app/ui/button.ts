import {
  ChangeDetectionStrategy,
  Component,
  input,
} from '@angular/core';

/** The screens' action button: submits its form, and is disabled while busy. */
@Component({
  selector: 'app-button',
  templateUrl: './button.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Button {
  readonly busy = input(false);
}
