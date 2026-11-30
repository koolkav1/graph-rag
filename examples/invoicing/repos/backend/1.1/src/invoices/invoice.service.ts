import { BadRequest } from '../framework';
import { InvoiceRepository } from './invoice.repository';

export class InvoiceService {
  constructor(private readonly repo: InvoiceRepository) {}

  find(id: string) {
    return this.repo.findById(id);
  }

  async issueCreditNote(id: string, amount: number) {
    const invoice = await this.repo.findById(id);
    if (invoice.status !== 'Paid') {
      throw new BadRequest('Only paid invoices can be credited');
    }
    if (amount > invoice.total) {
      throw new BadRequest('Credit note exceeds invoice total');
    }
    return this.repo.addCreditNote(id, amount);
  }

  lock(id: string) {
    return this.repo.setStatus(id, 'Locked');
  }
}
