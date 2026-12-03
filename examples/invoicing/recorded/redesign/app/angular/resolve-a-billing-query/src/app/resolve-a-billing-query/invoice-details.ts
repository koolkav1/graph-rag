import {
  ChangeDetectionStrategy,
  Component,
  input,
} from '@angular/core';
import type { Invoice } from '../api';
import { Badge } from '../ui/badge';
import { Panel } from '../ui/panel';

/** The invoice a customer asks about: its lines and total, then what to do about it (projected). */
@Component({
  selector: 'app-invoice-details',
  imports: [Badge, Panel],
  templateUrl: './invoice-details.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InvoiceDetails {
  readonly invoice = input.required<Invoice>();
}
