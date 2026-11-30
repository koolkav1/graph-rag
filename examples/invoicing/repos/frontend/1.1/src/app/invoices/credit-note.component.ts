import { Component, inject, input } from '@angular/core';
import { InvoiceApiService } from './invoice-api.service';

@Component({
  selector: 'app-credit-note',
  templateUrl: './credit-note.component.html',
})
export class CreditNoteComponent {
  private readonly api = inject(InvoiceApiService);
  readonly invoiceId = input.required<string>();

  submit(amount: number) {
    this.api.issueCreditNote(this.invoiceId(), amount).subscribe();
  }
}
