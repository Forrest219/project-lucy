import { describe, expect, it } from "vitest";
import {
  isSqlServerReadOnlySql,
  SqlServerReadonlyViolationError,
  assertSqlServerReadOnlySql,
  stripSqlServerCommentsAndLiterals
} from "../proxy/sqlserver-readonly-guard";

describe("REQ-0191 D4 sqlserver readonly statement guard", () => {
  const cases: Array<[string, boolean]> = [
    // SC-09 positives: legal bracketed business column names must pass.
    ["SELECT [enable], [save], [send], [begin] FROM dbo.orders", true],
    ["SELECT [set], [use] FROM dbo.orders", true],
    ['SELECT "enable", "save" FROM dbo.orders', true],
    ["SELECT CASE WHEN [enable] = 1 THEN [begin] ELSE [send] END FROM dbo.orders", true],
    ["SELECT 1 UNION ALL SELECT 2", true],
    ["SELECT 1 UNION SELECT 2", true],
    ["SELECT 1 INTERSECT SELECT 2", true],
    ["SELECT 1 EXCEPT SELECT 2", true],
    ["WITH c AS (SELECT 1 AS n) SELECT n FROM c", true],
    ["WITH c AS (SELECT 1), d AS (SELECT 2) SELECT * FROM c JOIN d ON c.n = d.n", true],
    ["SELECT * FROM dbo.orders WHERE region = 'East' -- comment", true],
    ["/* outer /* nested */ still comment */ SELECT 1", true],
    ["SELECT N'East' AS region, 'it''s' AS note FROM dbo.orders", true],
    ["SELECT COUNT(*) FROM dbo.orders", true],
    ["WITH \"c\" AS (SELECT 1) SELECT * FROM \"c\"", true],
    ["WITH [c] AS (SELECT 1) SELECT * FROM [c]", true],
    ["SELECT 1;", true],
    ["  select 1", true],
    // A bare identifier that merely starts with a keyword must not be
    // mistaken for a second top-level SELECT or a forbidden verb.
    ["SELECT * FROM selection WHERE selects > 1", true],
    ["SELECT inserted, deleted_hint FROM dbo.log_trial", true],

    // DML / DDL / EXEC family.
    ["INSERT INTO dbo.orders VALUES (1)", false],
    ["UPDATE dbo.orders SET amount = 1", false],
    ["DELETE FROM dbo.orders", false],
    ["MERGE INTO dbo.orders USING dbo.people ON 1 = 1 WHEN MATCHED THEN UPDATE SET amount = 1", false],
    ["DROP TABLE dbo.orders", false],
    ["CREATE TABLE t (a INT)", false],
    ["ALTER TABLE dbo.orders ADD c INT", false],
    ["TRUNCATE TABLE dbo.orders", false],
    ["EXEC sp_who", false],
    ["EXECUTE sp_who", false],
    ["EXEC dbo.usp_x @p = 1", false],
    ["DECLARE @s NVARCHAR(MAX) = N'SELECT 1'; EXEC SP_EXECUTESQL @s", false],
    ["EXEC XP_CMDSHELL 'dir'", false],
    ["SELECT * FROM OPENROWSET('SQLNCLI', 'x', 'y')", false],
    ["SELECT * FROM OPENDATASOURCE('SQLNCLI', 'x')...dbo.orders", false],
    ["SELECT * FROM OPENQUERY(x, 'y')", false],
    ["DECLARE @doc XML; SELECT * FROM OPENXML(@doc, '/r', 1)", false],
    ["BULK INSERT dbo.orders FROM 'x.csv'", false],
    ["BACKUP DATABASE lucy TO DISK = 'x.bak'", false],
    ["RESTORE DATABASE lucy FROM DISK = 'x.bak'", false],
    ["GRANT SELECT ON dbo.orders TO lucy_ro", false],
    ["REVOKE SELECT ON dbo.orders FROM lucy_ro", false],
    ["DENY SELECT ON dbo.orders TO lucy_ro", false],
    ["COMMIT", false],
    ["ROLLBACK", false],
    ["WAITFOR DELAY '0:0:10'; SELECT 1", false],
    ["DECLARE @x INT", false],
    ["DBCC CHECKDB", false],
    ["SHUTDOWN", false],
    ["RECONFIGURE", false],
    ["KILL 55", false],
    ["CHECKPOINT", false],
    ["WRITETEXT dbo.orders.note 'x'", false],
    ["UPDATETEXT dbo.orders.note @ptr 0 'x'", false],
    ["READTEXT dbo.orders.note @ptr 0", false],

    // SELECT ... INTO incl. temp tables.
    ["SELECT * INTO #tmp FROM dbo.orders", false],
    ["SELECT * INTO ##tmp FROM dbo.orders", false],
    ["SELECT * INTO dbo.archive FROM dbo.orders", false],

    // WITH ... write verbs.
    ["WITH c AS (SELECT 1) DELETE FROM dbo.orders", false],
    ["WITH c AS (SELECT 1) INSERT INTO dbo.orders VALUES (1)", false],
    ["WITH c AS (SELECT 1) UPDATE dbo.orders SET amount = 1", false],
    ["WITH c AS (SELECT 1) MERGE INTO dbo.orders USING c ON 1 = 0 WHEN NOT MATCHED THEN INSERT VALUES (1)", false],

    // Statement control-flow position verbs.
    ["USE master", false],
    ["USE lucy; SELECT 1", false],
    ["SET @x = 1", false],
    ["SET NOCOUNT ON; SELECT 1", false],
    ["SAVE TRAN t1", false],
    ["BEGIN TRAN", false],
    ["BEGIN", false],
    ["BEGIN TRAN; SELECT 1", false],
    ["BEGIN TRY SELECT 1 END TRY BEGIN CATCH SELECT 2 END CATCH", false],
    ["RECEIVE * FROM q", false],
    ["SEND ON CONVERSATION @h MESSAGE TYPE t", false],
    ["ENABLE TRIGGER trg ON dbo.orders", false],
    ["DISABLE TRIGGER trg ON dbo.orders", false],

    // Batches and multi-statement.
    ["GO", false],
    ["SELECT 1\nGO\nSELECT 2", false],
    ["SELECT 1\n go 5 \nSELECT 2", false],
    ["SELECT 1; SELECT 2", false],
    ["SELECT 1;", true],
    ["SELECT 1 SELECT * FROM dbo.people", false],
    ["SELECT 1 UNION ALL SELECT 2 SELECT * FROM dbo.people", false],
    ["SELECT 1 UNION ALL SELECT 2; SELECT 3", false],
    ["SELECT (SELECT 1) AS x; SELECT 2", false],
    ["SELECT * FROM dbo.orders; DROP TABLE dbo.orders", false],

    // Bracket-escape injection must not split or smuggle verbs.
    ["SELECT [a]]; DROP TABLE dbo.orders; --] FROM dbo.orders", false],
    ["SELECT 1; INSERT INTO dbo.orders VALUES (1)", false],
    ["SELECT 1 --; DROP TABLE dbo.orders\nSELECT 2", false]
  ];
  for (const [sql, expected] of cases) {
    it(`${expected ? "allows" : "rejects"}: ${sql}`, () => {
      expect(isSqlServerReadOnlySql(sql)).toBe(expected);
    });
  }

  it("throws SqlServerReadonlyViolationError with stable rejection code", () => {
    expect(() => assertSqlServerReadOnlySql("DROP TABLE dbo.orders")).toThrowError(
      SqlServerReadonlyViolationError
    );
    try {
      assertSqlServerReadOnlySql("SELECT 1; SELECT 2");
      expect.unreachable();
    } catch (error) {
      expect((error as SqlServerReadonlyViolationError).code).toBe("SQLSERVER_READONLY_VIOLATION");
      expect((error as SqlServerReadonlyViolationError).statusCode).toBe(400);
    }
  });

  it("neutralizes quoted identifiers into __IDENT__ outside call position", () => {
    expect(stripSqlServerCommentsAndLiterals("SELECT [enable], [save] FROM t")).toContain("__IDENT__");
    expect(stripSqlServerCommentsAndLiterals("SELECT [enable], [save] FROM t")).not.toContain("enable");
  });

  it("keeps call-position bracketed identifiers inspectable for forbidden functions", () => {
    expect(isSqlServerReadOnlySql("SELECT [xp_cmdshell]('dir')")).toBe(false);
    expect(isSqlServerReadOnlySql('SELECT "exec"(@s)')).toBe(false);
  });
});
