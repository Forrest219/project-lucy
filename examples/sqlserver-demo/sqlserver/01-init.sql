IF DB_ID(N'lucy_demo') IS NULL
BEGIN
  CREATE DATABASE [lucy_demo];
END;
GO

IF SUSER_ID(N'lucy_ro') IS NULL
BEGIN
  CREATE LOGIN [lucy_ro]
    WITH PASSWORD = N'$(LUCY_RO_PASSWORD)',
         CHECK_POLICY = OFF,
         DEFAULT_DATABASE = [lucy_demo];
END
ELSE
BEGIN
  ALTER LOGIN [lucy_ro]
    WITH PASSWORD = N'$(LUCY_RO_PASSWORD)',
         CHECK_POLICY = OFF,
         DEFAULT_DATABASE = [lucy_demo];
END;
GO

USE [lucy_demo];
GO

IF USER_ID(N'lucy_ro') IS NULL
BEGIN
  CREATE USER [lucy_ro] FOR LOGIN [lucy_ro] WITH DEFAULT_SCHEMA = [dbo];
END;
GO

IF IS_ROLEMEMBER(N'db_datareader', N'lucy_ro') <> 1
BEGIN
  ALTER ROLE [db_datareader] ADD MEMBER [lucy_ro];
END;
GO

IF SCHEMA_ID(N'empty_stage') IS NULL
BEGIN
  EXEC(N'CREATE SCHEMA [empty_stage]');
END;
GO

IF OBJECT_ID(N'dbo.orders', N'U') IS NULL
BEGIN
  CREATE TABLE [dbo].[orders] (
    [order_id] INT NOT NULL CONSTRAINT [PK_dbo_orders] PRIMARY KEY,
    [customer_id] INT NOT NULL,
    [region] NVARCHAR(32) NOT NULL,
    [amount] DECIMAL(10, 2) NOT NULL,
    [order_date] DATETIME2 NOT NULL
  );
END;
GO

IF NOT EXISTS (SELECT 1 FROM [dbo].[orders])
BEGIN
  INSERT INTO [dbo].[orders] ([order_id], [customer_id], [region], [amount], [order_date])
  VALUES
    (1, 101, N'East',  100.00, '2026-12-01T08:00:00'),
    (2, 102, N'East',  100.00, '2026-12-02T09:00:00'),
    (3, 103, N'East',  100.00, '2026-12-03T10:00:00'),
    (4, 104, N'West',  100.00, '2026-12-04T11:00:00'),
    (5, 105, N'West',  100.00, '2026-12-05T12:00:00'),
    (6, 106, N'North', 100.00, '2026-12-06T13:00:00');
END;
GO

IF NOT EXISTS (
  SELECT 1
  FROM sys.extended_properties ep
  JOIN sys.objects o ON o.object_id = ep.major_id
  JOIN sys.columns c ON c.object_id = ep.major_id AND c.column_id = ep.minor_id
  WHERE o.name = N'orders' AND c.name = N'amount' AND ep.name = N'MS_Description'
)
BEGIN
  EXEC sys.sp_addextendedproperty
    @name = N'MS_Description',
    @value = N'Order amount in CNY',
    @level0type = N'SCHEMA', @level0name = N'dbo',
    @level1type = N'TABLE',  @level1name = N'orders',
    @level2type = N'COLUMN', @level2name = N'amount';
END;
GO

IF OBJECT_ID(N'dbo.people', N'U') IS NULL
BEGIN
  CREATE TABLE [dbo].[people] (
    [region] NVARCHAR(32) NOT NULL CONSTRAINT [PK_dbo_people] PRIMARY KEY,
    [manager] NVARCHAR(64) NOT NULL
  );
END;
GO

IF NOT EXISTS (SELECT 1 FROM [dbo].[people])
BEGIN
  INSERT INTO [dbo].[people] ([region], [manager])
  VALUES
    (N'East',  N'Alice'),
    (N'West',  N'Bob'),
    (N'North', N'Carol');
END;
GO
