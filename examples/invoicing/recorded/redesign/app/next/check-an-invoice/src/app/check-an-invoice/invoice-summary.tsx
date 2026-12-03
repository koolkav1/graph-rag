import type { Invoice } from "../api";
import { Badge } from "../ui/badge";
import { Panel } from "../ui/panel";

/** What a person on the phone needs: who, the status, the date and the total. */
export function InvoiceSummary({ invoice }: { invoice: Invoice }) {
  return (
    <Panel title={`Invoice ${invoice.number}`}>
      <dl className="grid grid-cols-2 gap-2">
        <dt className="text-text-muted">Customer</dt>
        <dd>{invoice.customer}</dd>
        <dt className="text-text-muted">Status</dt>
        <dd>
          <Badge>{invoice.status}</Badge>
        </dd>
        <dt className="text-text-muted">Issued on</dt>
        <dd>{invoice.issuedOn}</dd>
        <dt className="text-text-muted">Total</dt>
        <dd className="font-semibold">{invoice.total.toFixed(2)}</dd>
      </dl>
    </Panel>
  );
}
