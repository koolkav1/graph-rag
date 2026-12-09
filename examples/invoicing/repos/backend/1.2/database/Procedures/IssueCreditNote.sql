CREATE PROCEDURE dbo.IssueCreditNote
  @InvoiceId uniqueidentifier,
  @Amount decimal(12, 2)
AS
BEGIN
  SET NOCOUNT ON;
  DECLARE @Total decimal(12, 2), @Credited decimal(12, 2);
  SELECT @Total = Total FROM dbo.Invoices WHERE Id = @InvoiceId;
  SELECT @Credited = COALESCE(SUM(Amount), 0) FROM dbo.CreditNotes WHERE InvoiceId = @InvoiceId;
  IF @Credited + @Amount > @Total
    THROW 50001, 'Credit notes would exceed the invoice total', 1;
  INSERT INTO dbo.CreditNotes (InvoiceId, Amount) VALUES (@InvoiceId, @Amount);
END
