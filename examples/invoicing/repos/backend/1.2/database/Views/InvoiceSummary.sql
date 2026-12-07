CREATE VIEW dbo.InvoiceSummary
AS
SELECT
  i.Id AS id,
  i.Number AS number,
  i.Customer AS customer,
  i.IssuedOn AS issuedOn,
  i.Status AS status,
  i.Total AS total,
  (SELECT COALESCE(SUM(c.Amount), 0) FROM dbo.CreditNotes c WHERE c.InvoiceId = i.Id) AS creditedAmount
FROM dbo.Invoices i;
