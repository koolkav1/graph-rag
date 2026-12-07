CREATE PROCEDURE dbo.SetInvoiceStatus
  @Id uniqueidentifier,
  @Status nvarchar(20)
AS
  UPDATE dbo.Invoices SET Status = @Status WHERE Id = @Id;
