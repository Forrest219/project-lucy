import { describe, expect, it } from "vitest";
import {
  assertAnalyticalReadOnlySql,
  ClickhouseReadonlyViolationError,
  DuckdbReadonlyViolationError,
  isAnalyticalReadOnlySql
} from "../proxy/analytical-readonly-guard";

describe("analytical readonly guard — allowed shapes", () => {
  const cases: Array<[("clickhouse" | "duckdb"), string]> = [
    ["clickhouse", "SELECT * FROM orders"],
    ["duckdb", "SELECT * FROM orders"],
    ["clickhouse", "  select 1 -- comment"],
    ["duckdb", "  select 1 -- comment"],
    ["clickhouse", "/* c */ SELECT amount FROM orders"],
    ["duckdb", "/* c */ SELECT amount FROM orders"],
    ["clickhouse", "SELECT 'a;b' FROM orders"],
    ["duckdb", "SELECT 'a;b' FROM orders"],
    ["clickhouse", "WITH t AS (SELECT 1) SELECT * FROM t"],
    ["duckdb", "WITH t AS (SELECT 1) SELECT * FROM t"],
    // ClickHouse scalar CTE (no parentheses around the body).
    ["clickhouse", "WITH 1 AS x SELECT x + 1"],
    ["clickhouse", "WITH toDateTime('2026-01-01') AS start SELECT * FROM orders WHERE created_at >= start"],
    // DuckDB table-first FROM inside a CTE body stays allowed.
    ["duckdb", "WITH t AS (SELECT 1) SELECT * FROM t"],
    ["clickhouse", "WITH t(a, b) AS (SELECT 1, 2) SELECT a, b FROM t"],
    ["duckdb", "WITH t(a, b) AS (SELECT 1, 2) SELECT a, b FROM t"],
    // Readonly EXPLAIN variants must not be over-blocked.
    ["clickhouse", "EXPLAIN SELECT * FROM orders"],
    ["duckdb", "EXPLAIN SELECT * FROM orders"],
    ["clickhouse", "EXPLAIN PLAN SELECT * FROM orders"],
    ["clickhouse", "EXPLAIN SYNTAX SELECT * FROM orders"],
    ["clickhouse", "EXPLAIN AST SELECT * FROM orders"],
    ["clickhouse", "EXPLAIN PIPELINE SELECT * FROM orders"],
    ["clickhouse", "EXPLAIN ESTIMATE SELECT * FROM orders"],
    ["clickhouse", "EXPLAIN WITH t AS (SELECT 1) SELECT * FROM t"],
    // A block comment must not glue adjacent tokens together.
    ["clickhouse", "SELECT/* c */ amount FROM orders"],
    ["duckdb", "SELECT/* nested /* inner */ still */ amount FROM orders"],
    // A bare identifier that merely starts with a keyword must not trip the
    // statement-shape or table-function scanners.
    ["duckdb", "SELECT amount FROM readings"],
    ["duckdb", "SELECT glob_stats FROM metrics"]
  ];
  for (const [driver, sql] of cases) {
    it(`allows (${driver}): ${sql}`, () => {
      expect(isAnalyticalReadOnlySql(driver, sql)).toBe(true);
    });
  }
});

describe("analytical readonly guard — multi statement", () => {
  it("rejects multi statements on both drivers", () => {
    expect(isAnalyticalReadOnlySql("clickhouse", "SELECT 1; SELECT 2")).toBe(false);
    expect(isAnalyticalReadOnlySql("duckdb", "SELECT 1; SELECT 2")).toBe(false);
    expect(isAnalyticalReadOnlySql("clickhouse", "SELECT 1; DROP TABLE orders")).toBe(false);
    expect(isAnalyticalReadOnlySql("duckdb", "SELECT 1; DROP TABLE orders")).toBe(false);
  });

  it("still accepts a single statement with a trailing semicolon", () => {
    expect(isAnalyticalReadOnlySql("clickhouse", "SELECT 1;")).toBe(true);
    expect(isAnalyticalReadOnlySql("duckdb", "SELECT 1;")).toBe(true);
  });
});

describe("analytical readonly guard — DuckDB violations", () => {
  const denied: string[] = [
    "INSERT INTO orders VALUES (1)",
    "UPDATE orders SET amount = 1",
    "DELETE FROM orders",
    "CREATE TABLE evil(a int)",
    "ALTER TABLE orders ADD COLUMN x int",
    "DROP TABLE orders",
    "ATTACH 'x.db' AS x",
    "DETACH x",
    "COPY orders TO '/tmp/out.csv'",
    "EXPORT DATABASE 'dir'",
    "IMPORT DATABASE 'dir'",
    "INSTALL httpfs",
    "LOAD httpfs",
    "PRAGMA journal_mode=WAL",
    "SET memory_limit='1GB'",
    "CALL duckdb_secrets()",
    "PIVOT orders ON region",
    "UNPIVOT orders ON amount",
    "SUMMARIZE orders",
    "VACUUM",
    "CHECKPOINT",
    // Replacement Scan.
    "SELECT * FROM '/etc/passwd'",
    "FROM '/etc/passwd'",
    "SELECT * FROM '/etc/passwd' AS t",
    "SELECT * FROM orders JOIN '/etc/passwd'",
    "SELECT * FROM read_csv('/etc/passwd')",
    "SELECT * FROM read_csv_auto('/etc/passwd')",
    "SELECT * FROM read_parquet('/tmp/x.parquet')",
    "SELECT read_json('/tmp/x.json')",
    "SELECT read_text('/etc/passwd')",
    "SELECT read_blob('/etc/passwd')",
    "SELECT read_xlsx('/tmp/x.xlsx')",
    "SELECT sniff_csv('/etc/passwd')",
    "SELECT st_read('/tmp/x.geo')",
    "SELECT glob('/etc/*')",
    "SELECT * FROM csv_scan('/etc/passwd')",
    "SELECT * FROM parquet_metadata('/tmp/x.parquet')",
    "SELECT * FROM sqlite_scan('x.db', 't')",
    "SELECT * FROM sqlite_attach('x.db')",
    "SELECT * FROM postgres_scan('dbname=…', 'public', 't')",
    "SELECT * FROM mysql_scan('…', 'db', 't')",
    "SELECT * FROM iceberg_scan('s3://bucket/t')",
    "SELECT * FROM delta_scan('/tmp/delta')",
    "SELECT duckdb_secrets()",
    "SELECT getenv('HOME')",
    "SELECT * FROM query_table('orders')",
    // Function name hidden in a quoted identifier.
    'SELECT "read_text"("/etc/passwd")',
    'SELECT "glob"("*")',
    // Literal/comment tricks must not smuggle a second statement.
    "SELECT '\\'; INSERT INTO orders VALUES (1); --'",
    "SELECT $tag$; DROP TABLE orders; $tag$",
    "SELECT 1 /* /* nested */ still comment */; SELECT 2"
  ];
  for (const sql of denied) {
    it(`rejects (duckdb): ${sql}`, () => {
      expect(isAnalyticalReadOnlySql("duckdb", sql)).toBe(false);
      expect(() => assertAnalyticalReadOnlySql("duckdb", sql)).toThrowError(DuckdbReadonlyViolationError);
    });
  }
});

describe("analytical readonly guard — DuckDB lexer fidelity", () => {
  it("does not let a plain backslash quote over-consume and hide a write", () => {
    // Plain DuckDB strings do not honor \' — the string ends at the second
    // quote, so the INSERT would really execute upstream.
    expect(isAnalyticalReadOnlySql("duckdb", "SELECT '\\'; INSERT INTO orders VALUES (1)")).toBe(false);
  });

  it("honors E'' escape literals so an escaped quote cannot split a string", () => {
    expect(isAnalyticalReadOnlySql("duckdb", "SELECT E'\\'; INSERT INTO orders VALUES (1)' FROM orders")).toBe(true);
  });

  it("handles nested block comments without losing statements", () => {
    expect(isAnalyticalReadOnlySql("duckdb", "SELECT /* /* inner */ still */ 1 FROM orders")).toBe(true);
  });

  it("rejects dollar quotes whose body smuggles a statement separator", () => {
    expect(isAnalyticalReadOnlySql("duckdb", "SELECT $$; DROP TABLE orders;$$ AS note FROM orders")).toBe(false);
    expect(isAnalyticalReadOnlySql("clickhouse", "SELECT $$; DROP TABLE orders;$$ AS note FROM orders")).toBe(false);
  });
});

describe("analytical readonly guard — ClickHouse violations", () => {
  const denied: string[] = [
    "INSERT INTO orders VALUES (1)",
    "ALTER TABLE orders ADD COLUMN x String",
    "DROP TABLE orders",
    "CREATE TABLE evil(a Int32) ENGINE = MergeTree",
    "TRUNCATE TABLE orders",
    "RENAME TABLE a TO b",
    "OPTIMIZE TABLE orders FINAL",
    "SYSTEM SHUTDOWN",
    "KILL QUERY WHERE query_id = 'x'",
    "GRANT SELECT ON orders TO u",
    "REVOKE SELECT ON orders FROM u",
    "SET max_threads = 1",
    "EXCHANGE TABLES a AND b",
    "BACKUP TABLE orders TO 'bak'",
    "RESTORE TABLE orders FROM 'bak'",
    "ATTACH TABLE orders",
    "DETACH TABLE orders",
    "MOVE PARTITION 1 TO TABLE t",
    "FETCH PARTITION 1 FROM 'zoo'",
    "WATCH orders",
    "SELECT * FROM orders INTO OUTFILE '/tmp/x'",
    "SELECT * FROM orders SETTINGS max_threads = 1",
    "SELECT * FROM file('/etc/passwd')",
    "SELECT * FROM fileCluster('c', '/etc/passwd')",
    "SELECT * FROM url('http://evil.example/x')",
    "SELECT * FROM urlCluster('c', 'http://evil.example/x')",
    "SELECT * FROM remote('127.0.0.1', orders)",
    "SELECT * FROM remoteSecure('127.0.0.1', orders)",
    "SELECT * FROM cluster('c', 'orders')",
    "SELECT * FROM clusterAllReplicas('c', 'orders')",
    "SELECT * FROM s3('https://bucket/x.parquet')",
    "SELECT * FROM s3Cluster('c', 'https://bucket/x.parquet')",
    "SELECT * FROM hdfs('hdfs://h/x')",
    "SELECT * FROM hdfsCluster('c', 'hdfs://h/x')",
    "SELECT * FROM azureBlobStorage('a', 'b')",
    "SELECT * FROM gcs('b', 'k')",
    "SELECT * FROM oss('b', 'k')",
    "SELECT * FROM cosn('b', 'k')",
    "SELECT * FROM deltaLake('s3://d')",
    "SELECT * FROM iceberg('s3://i')",
    "SELECT * FROM hudi('s3://h')",
    "SELECT * FROM mysql('h:3306', 'db', 't', 'u', 'p')",
    "SELECT * FROM postgresql('h:5432', 'db', 't', 'u', 'p')",
    "SELECT * FROM mongodb('h', 'db', 't', 'u', 'p')",
    "SELECT * FROM redis('h', 'k')",
    "SELECT * FROM sqlite('x.db', 't')",
    "SELECT * FROM jdbc('jdbc:x', 'db', 't')",
    "SELECT * FROM odbc('DSN=x', 't')",
    "SELECT * FROM executable('script.sh')",
    "SELECT * FROM executablePool('script.sh')",
    "SELECT * FROM dictionary('dict')",
    "SELECT * FROM input()",
    "SELECT $tag$; DROP TABLE orders; $tag$"
  ];
  for (const sql of denied) {
    it(`rejects (clickhouse): ${sql}`, () => {
      expect(isAnalyticalReadOnlySql("clickhouse", sql)).toBe(false);
      expect(() => assertAnalyticalReadOnlySql("clickhouse", sql)).toThrowError(ClickhouseReadonlyViolationError);
    });
  }

  it("honors backslash-escaped quotes so an escaped quote cannot split a string", () => {
    // ClickHouse \' IS an escape: the whole tail is one literal and the
    // statement stays a single allowed SELECT.
    expect(isAnalyticalReadOnlySql("clickhouse", "SELECT '\\'; INSERT INTO orders VALUES (1)' FROM orders")).toBe(true);
    // Same tail without a closing quote: the escaped quote still opens one
    // literal, the trailing `--` comments out the dangling `'`, and the
    // statement degenerates to `SELECT '<text>'` — a harmless single SELECT.
    expect(isAnalyticalReadOnlySql("clickhouse", "SELECT '\\'; INSERT INTO orders VALUES (1); --'")).toBe(true);
  });
});
