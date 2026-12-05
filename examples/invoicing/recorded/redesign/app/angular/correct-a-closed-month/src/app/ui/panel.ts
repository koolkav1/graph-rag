import {
  ChangeDetectionStrategy,
  Component,
  input,
} from '@angular/core';

let panels = 0;

/** A section of a screen; its heading names it for assistive technology. */
@Component({
  selector: 'app-panel',
  templateUrl: './panel.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Panel {
  readonly heading = input.required<string>();
  protected readonly headingId = `app-panel-${++panels}`;
}
