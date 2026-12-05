import { ChangeDetectionStrategy, Component } from '@angular/core';

/** A short label beside a value, such as an invoice's status. */
@Component({
  selector: 'app-badge',
  templateUrl: './badge.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Badge {}
