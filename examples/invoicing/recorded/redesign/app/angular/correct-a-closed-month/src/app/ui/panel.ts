import {
  ChangeDetectionStrategy,
  Component,
  input,
} from '@angular/core';

let panels = 0;

/** A titled section of a screen; its title names it for assistive technology. */
@Component({
  selector: 'app-panel',
  templateUrl: './panel.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Panel {
  readonly title = input.required<string>();
  protected readonly heading = `app-panel-${++panels}`;
}
