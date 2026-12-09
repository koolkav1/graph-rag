CREATE TABLE dbo.InvoiceLines (
  Id int IDENTITY(1, 1) NOT NULL CONSTRAINT PK_InvoiceLines PRIMARY KEY,
  InvoiceId uniqueidentifier NOT NULL
    CONSTRAINT FK_InvoiceLines_Invoices REFERENCES dbo.Invoices (Id) ON DELETE CASCADE,
  Description nvarchar(400) NOT NULL,
  Amount decimal(12, 2) NOT NULL
);
