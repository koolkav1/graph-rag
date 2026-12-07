import sql from 'mssql';
import { pool } from '../database';
import { BadRequest } from '../framework';
import { Invoice } from './invoice';

export class InvoiceRepository {
  async findById(id: string): Promise<Invoice | undefined> {
    const result = await pool
      .request()
      .input('Id', sql.UniqueIdentifier, id)
      .query<Invoice>('SELECT * FROM dbo.InvoiceSummary WHERE id = @Id');
    return result.recordset[0];
  }

  async addCreditNote(id: string, amount: number) {
    try {
      await pool
        .request()
        .input('InvoiceId', sql.UniqueIdentifier, id)
        .input('Amount', sql.Decimal(12, 2), amount)
        .execute('dbo.IssueCreditNote');
    } catch (err) {
      if ((err as { number?: number }).number === 50001) {
        throw new BadRequest((err as Error).message);
      }
      throw err;
    }
  }

  async setStatus(id: string, status: string) {
    await pool
      .request()
      .input('Id', sql.UniqueIdentifier, id)
      .input('Status', sql.NVarChar(20), status)
      .execute('dbo.SetInvoiceStatus');
  }
}
