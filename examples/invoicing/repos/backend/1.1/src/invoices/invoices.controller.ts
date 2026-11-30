import { Body, Controller, Get, NotFound, Param, Post, Roles } from '../framework';
import { CreditNoteRequest } from './credit-note.request';
import { InvoiceService } from './invoice.service';

@Controller('api/invoices')
export class InvoicesController {
  constructor(private readonly invoices: InvoiceService) {}

  @Get(':id')
  async getInvoice(@Param('id') id: string) {
    const invoice = await this.invoices.find(id);
    if (!invoice) {
      throw new NotFound('No invoice with that id');
    }
    return invoice;
  }

  @Post(':id/credit-notes')
  @Roles('Finance.Write')
  async issueCreditNote(@Param('id') id: string, @Body() body: CreditNoteRequest) {
    return this.invoices.issueCreditNote(id, body.amount);
  }

  @Post(':id/lock')
  @Roles('Finance.Admin')
  async lockInvoice(@Param('id') id: string) {
    return this.invoices.lock(id);
  }
}
