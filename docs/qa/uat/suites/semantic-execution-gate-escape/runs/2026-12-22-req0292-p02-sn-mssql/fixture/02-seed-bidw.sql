-- REQ-0292 P0-2 isolated SQL Server fixture (path B).
-- Creates database BIDW + dbo.dwd_cost_gpu_server_price_info_dtl with sn/dt and
-- grants read-only login lucy_ro db_datareader on BIDW. Synthetic rows only.
IF DB_ID(N'BIDW') IS NULL
BEGIN
  CREATE DATABASE [BIDW];
END;
GO

USE [BIDW];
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

IF OBJECT_ID(N'dbo.dwd_cost_gpu_server_price_info_dtl', N'U') IS NULL
BEGIN
  CREATE TABLE [dbo].[dwd_cost_gpu_server_price_info_dtl] (
    [dt] DATE NOT NULL,
    [sever_id] NVARCHAR(64) NOT NULL,
    [sn] NVARCHAR(64) NOT NULL,
    [asset_number] NVARCHAR(64) NULL,
    [purchase_price] DECIMAL(12, 2) NULL,
    CONSTRAINT [PK_dwd_cost_gpu_server_price_info_dtl] PRIMARY KEY ([dt], [sever_id])
  );
END;
GO

IF NOT EXISTS (SELECT 1 FROM [dbo].[dwd_cost_gpu_server_price_info_dtl])
BEGIN
  INSERT INTO [dbo].[dwd_cost_gpu_server_price_info_dtl]
    ([dt], [sever_id], [sn], [asset_number], [purchase_price])
  VALUES
    ('2026-12-09', N'GPU-0001', N'SN-SYNTH-0001', N'AST-0001', 12345.67),
    ('2026-12-09', N'GPU-0002', N'SN-SYNTH-0002', N'AST-0002', 23456.78),
    ('2026-12-09', N'GPU-0003', N'SN-SYNTH-0003', N'AST-0003', 34567.89),
    ('2026-12-08', N'GPU-0004', N'SN-SYNTH-0004', N'AST-0004', 45678.90);
END;
GO
