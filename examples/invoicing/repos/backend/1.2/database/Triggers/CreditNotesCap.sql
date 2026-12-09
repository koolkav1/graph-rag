CREATE TRIGGER dbo.trg_CreditNotes_Cap
ON dbo.CreditNotes
AFTER INSERT, UPDATE
AS
BEGIN
  IF EXISTS (
    SELECT 1
    FROM dbo.Invoices i
    WHERE i.Id IN (SELECT InvoiceId FROM inserted)
      AND (SELECT SUM(c.Amount) FROM dbo.CreditNotes c WHERE c.InvoiceId = i.Id) > i.Total
  )
    THROW 50001, 'Credit notes would exceed the invoice total', 1;
END
