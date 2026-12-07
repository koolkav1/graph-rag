export type InvoiceStatus = 'Open' | 'Paid' | 'Locked';

export interface InvoiceLine {
  description: string;
  amount: number;
}

export interface Invoice {
  id: string;
  number: string;
  customer: string;
  issuedOn: string;
  status: InvoiceStatus;
  total: number;
  lines: InvoiceLine[];
  creditedAmount?: number;
}
