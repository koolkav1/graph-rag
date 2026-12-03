import {
  ChangeDetectionStrategy,
  Component,
  input,
} from '@angular/core';
import type { Invoice } from '../api';
import { Badge } from '../ui/badge';
import { Panel } from '../ui/panel';

/** What a person on the phone needs: who, the status, the date and the total. */
@Component({
  selector: 'app-invoice-summary',
  imports: [Badge, Panel],
  templateUrl: './invoice-summary.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InvoiceSummary {
  readonly invoice = input.required<Invoice>();
}
