CREATE TABLE dbo.Invoices (
  Id uniqueidentifier NOT NULL CONSTRAINT PK_Invoices PRIMARY KEY,
  Number nvarchar(20) NOT NULL CONSTRAINT UQ_Invoices_Number UNIQUE,
  Customer nvarchar(200) NOT NULL,
  IssuedOn date NOT NULL,
  Status nvarchar(20) NOT NULL CONSTRAINT DF_Invoices_Status DEFAULT 'Open'
    CONSTRAINT CK_Invoices_Status CHECK (Status IN ('Open', 'Paid', 'Locked')),
  Total decimal(12, 2) NOT NULL
);
