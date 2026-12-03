import {
  ChangeDetectionStrategy,
  Component,
  input,
} from '@angular/core';

/** A visible label above the control projected beside it; `control` is that control's id. */
@Component({
  selector: 'app-field',
  templateUrl: './field.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Field {
  readonly label = input.required<string>();
  readonly control = input.required<string>();
}
