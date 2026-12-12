-- REQ-0246 UAT fixtures (SQL Server 2022, linux/amd64).
--
-- Runs after examples/sqlserver-demo/sqlserver/01-init.sql, which creates
-- lucy_demo, lucy_ro, dbo.orders (6 rows / 600.00) and dbo.people (3 rows).
--
-- These objects intentionally cover the production samples:
--   * BIDM.dm_app_test_voucher_sum  — two-part name, no schema `BIDM`
--   * BIODS.uss_instance_info        — two-part name, no schema `BIODS`
--   * BIDM.dbo.dm_app_test_voucher_sum — valid three-part name
--   * wl_demo.orders                  — two-part name whose first segment is
--                                       a real, readable schema (warning path)
--   * private_schema.secret_orders    — schema hidden from lucy_ro; only an
--                                       explicit known_schemas whitelist may
--                                       admit it
--
-- The `BIDM`/`BIODS` names are databases, not schemas in lucy_demo. Querying
-- `BIDM.dm_app_test_voucher_sum` from lucy_demo therefore reproduces the
-- production "Invalid object name" 208.

USE [master];
GO

IF DB_ID(N'BIDM') IS NULL
BEGIN
  CREATE DATABASE [BIDM];
END;
GO

IF DB_ID(N'BIODS') IS NULL
BEGIN
  CREATE DATABASE [BIODS];
END;
GO

USE [BIDM];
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

IF OBJECT_ID(N'dbo.dm_app_test_voucher_sum', N'U') IS NULL
BEGIN
  CREATE TABLE [dbo].[dm_app_test_voucher_sum] (
    [voucher_id] INT NOT NULL CONSTRAINT [PK_dm_app_test_voucher_sum] PRIMARY KEY,
    [region] NVARCHAR(32) NOT NULL,
    [amount] DECIMAL(18, 2) NOT NULL
  );
END;
GO

IF NOT EXISTS (SELECT 1 FROM [dbo].[dm_app_test_voucher_sum])
BEGIN
  INSERT INTO [dbo].[dm_app_test_voucher_sum] ([voucher_id], [region], [amount])
  VALUES
    (1, N'East', 120.00),
    (2, N'West', 80.00);
END;
GO

USE [BIODS];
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

IF OBJECT_ID(N'dbo.uss_instance_info', N'U') IS NULL
BEGIN
  CREATE TABLE [dbo].[uss_instance_info] (
    [instance_id] INT NOT NULL CONSTRAINT [PK_uss_instance_info] PRIMARY KEY,
    [instance_name] NVARCHAR(64) NOT NULL
  );
END;
GO

IF NOT EXISTS (SELECT 1 FROM [dbo].[uss_instance_info])
BEGIN
  INSERT INTO [dbo].[uss_instance_info] ([instance_id], [instance_name])
  VALUES (1, N'uss-instance-demo');
END;
GO

USE [lucy_demo];
GO

-- A real readable schema: `wl_demo.orders` is a legal two-part name and must
-- pass with SQLSERVER_AMBIGUOUS_TWO_PART.
IF SCHEMA_ID(N'wl_demo') IS NULL
BEGIN
  EXEC(N'CREATE SCHEMA [wl_demo]');
END;
GO

IF OBJECT_ID(N'wl_demo.orders', N'U') IS NULL
BEGIN
  CREATE TABLE [wl_demo].[orders] (
    [order_id] INT NOT NULL CONSTRAINT [PK_wl_demo_orders] PRIMARY KEY,
    [region] NVARCHAR(32) NOT NULL,
    [amount] DECIMAL(10, 2) NOT NULL
  );
END;
GO

IF NOT EXISTS (SELECT 1 FROM [wl_demo].[orders])
BEGIN
  INSERT INTO [wl_demo].[orders] ([order_id], [region], [amount])
  VALUES (1, N'East', 50.00), (2, N'West', 50.00);
END;
GO

-- Deliberately NOT granted to lucy_ro. `sys.schemas` should not expose it; only
-- ktx.yaml `known_schemas: [private_schema]` may admit the two-part name.
IF SCHEMA_ID(N'private_schema') IS NULL
BEGIN
  EXEC(N'CREATE SCHEMA [private_schema]');
END;
GO

IF OBJECT_ID(N'private_schema.secret_orders', N'U') IS NULL
BEGIN
  CREATE TABLE [private_schema].[secret_orders] (
    [order_id] INT NOT NULL CONSTRAINT [PK_private_schema_secret_orders] PRIMARY KEY,
    [amount] DECIMAL(10, 2) NOT NULL
  );
END;
GO
