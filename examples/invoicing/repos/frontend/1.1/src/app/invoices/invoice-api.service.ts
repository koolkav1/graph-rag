import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../environments/environment';

@Injectable({ providedIn: 'root' })
export class InvoiceApiService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/api/invoices`;

  getInvoice(id: string) {
    return this.http.get(`${this.base}/${id}`);
  }

  issueCreditNote(id: string, amount: number) {
    return this.http.post(`${this.base}/${id}/credit-notes`, { amount });
  }
}
