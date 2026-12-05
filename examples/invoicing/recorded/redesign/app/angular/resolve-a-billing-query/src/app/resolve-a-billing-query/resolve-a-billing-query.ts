import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { CreditForm } from './credit-form';
import { InvoiceDetails } from './invoice-details';
import { LookupForm } from './lookup-form';
import { ResolveABillingQueryStore } from './resolve-a-billing-query.store';

@Component({
  selector: 'app-resolve-a-billing-query',
  imports: [CreditForm, InvoiceDetails, LookupForm],
  templateUrl: './resolve-a-billing-query.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [ResolveABillingQueryStore],
})
export class ResolveABillingQuery {
  protected readonly store = inject(ResolveABillingQueryStore);
}
