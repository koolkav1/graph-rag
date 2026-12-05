import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { CheckAnInvoiceStore } from './check-an-invoice.store';
import { InvoiceSummary } from './invoice-summary';
import { LookupForm } from './lookup-form';

@Component({
  selector: 'app-check-an-invoice',
  imports: [InvoiceSummary, LookupForm],
  templateUrl: './check-an-invoice.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [CheckAnInvoiceStore],
})
export class CheckAnInvoice {
  protected readonly store = inject(CheckAnInvoiceStore);
}
