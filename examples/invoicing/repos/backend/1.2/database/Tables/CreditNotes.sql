CREATE TABLE dbo.CreditNotes (
  Id int IDENTITY(1, 1) NOT NULL CONSTRAINT PK_CreditNotes PRIMARY KEY,
  InvoiceId uniqueidentifier NOT NULL
    CONSTRAINT FK_CreditNotes_Invoices REFERENCES dbo.Invoices (Id),
  Amount decimal(12, 2) NOT NULL CONSTRAINT CK_CreditNotes_Amount CHECK (Amount > 0),
  IssuedAt datetime2 NOT NULL CONSTRAINT DF_CreditNotes_IssuedAt DEFAULT SYSUTCDATETIME()
);
GO

CREATE INDEX IX_CreditNotes_InvoiceId ON dbo.CreditNotes (InvoiceId) INCLUDE (Amount);
