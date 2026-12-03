import type { ReactNode } from 'react';
import type { Invoice } from '../api';
import { Badge } from '../ui/badge';
import { Panel } from '../ui/panel';

/** The invoice a customer asks about: its lines and total, then what to do about it. */
export function InvoiceDetails({
  invoice,
  children,
}: {
  invoice: Invoice;
  children: ReactNode;
}) {
  return (
    <Panel title={`Invoice ${invoice.number}`}>
      <p>
        {invoice.customer}, issued on {invoice.issuedOn}{' '}
        <Badge>{invoice.status}</Badge>
      </p>
      <table className="w-full text-left">
        <thead className="text-text-muted">
          <tr>
            <th scope="col">Description</th>
            <th scope="col">Amount</th>
          </tr>
        </thead>
        <tbody>
          {invoice.lines.map((line, index) => (
            <tr key={index} className="border-t border-border-subtle">
              <td>{line.description}</td>
              <td>{line.amount.toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="font-semibold">
        Total <span>{invoice.total.toFixed(2)}</span>
      </p>
      {children}
    </Panel>
  );
}
