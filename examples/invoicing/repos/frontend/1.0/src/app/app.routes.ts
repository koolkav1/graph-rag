import { Routes } from '@angular/router';
import { CreditNoteComponent } from './invoices/credit-note.component';

export const routes: Routes = [
  { path: 'invoices/:id/credit', component: CreditNoteComponent },
];
