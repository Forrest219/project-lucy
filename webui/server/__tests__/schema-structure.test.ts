import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SqlResult } from "../ktx";
import type { ConnectionInfo } from "../model";
import { buildMinimalSchemaManifest, previewSchemaStructure, readSchemaColumns } from "../schema-structure";
import { parse } from "yaml";

const mysqlConn: ConnectionInfo = {
  id: "demo",
  driver: "mysql",
  engine: "mysql",
  wireProtocol: "mysql",
  schemas: ["dataforai"],
  enabledTables: []
};

function sqlResult(overrides: Partial<SqlResult> = {}): SqlResult {
  return {
    ok: true,
    exitCode: 0,
    stdout: "",
    stderr: "",
    latencyMs: 1,
    command: "ktx sql",
    args: [],
    json: { rows: [] },
    ...overrides
  };
}

function preview(runSqlImpl: typeof import("../ktx").runSql) {
  return previewSchemaStructure("/project", "demo", "dataforai", {
    readConnectionsImpl: async () => [mysqlConn],
    runSqlImpl
  });
}

function nameQuery(rows: unknown[][], fail = false) {
  return vi.fn(async (_root: string, _connectionId: string, sql: string) => {
    if (!sql.includes("FROM information_schema.tables") || !sql.includes("table_schema = 'dataforai'")) {
      return sqlResult({ ok: false, exitCode: 1, stderr: `unexpected ${sql}`, json: null });
    }
    if (fail) return sqlResult({ ok: false, exitCode: 1, stderr: "name read failed", json: null });
    return sqlResult({ json: { rows } });
  });
}

function isSchemaWideColumnsSql(sql: string): boolean {
  return (
    sql.includes("FROM information_schema.columns")
    && sql.includes("table_schema = 'dataforai'")
    && !sql.includes("table_name = '")
  );
}

describe("previewSchemaStructure", () => {
  it("lists plain MySQL table names without reading columns", async () => {
    const runSqlImpl = nameQuery([["orders"], ["people"]]);

    const result = await preview(runSqlImpl);

    expect(result.namesOnly).toBe(true);
    expect(result.tableCount).toBe(2);
    expect(result.columnCount).toBe(0);
    expect(result.yaml).toContain("orders");
    expect(runSqlImpl).toHaveBeenCalledTimes(1);
    const sql = String(runSqlImpl.mock.calls[0][2]);
    expect(sql).toContain("FROM information_schema.tables");
    expect(sql).not.toContain("JOIN");
    expect(sql).not.toContain("table_name = '");
    expect(runSqlImpl).toHaveBeenCalledWith(
      "/project",
      "demo",
      expect.any(String),
      expect.objectContaining({ maxRows: 10_000, timeoutMs: 120_000 })
    );
  });

  it("SC-06: schema-wide mode reads columns with one Schema-wide query", async () => {
    const runSqlImpl = vi.fn(async (_root: string, _connectionId: string, sql: string) => {
      if (isSchemaWideColumnsSql(sql)) {
        return sqlResult({
          json: {
            rows: [
              ["orders", "id", "varchar", "YES", "", "订单"],
              ["people", "name", "varchar", "YES", "", ""]
            ]
          }
        });
      }
      return sqlResult({ ok: false, exitCode: 1, stderr: `unexpected ${sql}`, json: null });
    });

    const read = await readSchemaColumns("/project", "demo", "dataforai", {
      readConnectionsImpl: async () => [mysqlConn],
      runSqlImpl,
      mode: "schema-wide"
    });

    expect(read).toMatchObject({ status: "ok" });
    if (read.status !== "ok") throw new Error("expected ok");
    expect(read.columns).toHaveLength(2);
    expect(runSqlImpl).toHaveBeenCalledTimes(1);
    expect(runSqlImpl).toHaveBeenCalledWith(
      "/project",
      "demo",
      expect.stringContaining("FROM information_schema.columns"),
      expect.objectContaining({ maxRows: 10_000, timeoutMs: 120_000 })
    );
    const sql = String(runSqlImpl.mock.calls[0][2]);
    expect(sql).not.toContain("table_name = '");
    expect(sql).not.toContain("LOWER(table_name)");
  });

  it("reads a checked table with per-table MySQL queries", async () => {
    const runSqlImpl = vi.fn(async (_root: string, _connectionId: string, sql: string) => {
      if (sql.includes("FROM information_schema.tables") && sql.includes("LOWER(table_name) = 'orders'")) {
        return sqlResult({ json: { rows: [["orders"]] } });
      }
      if (sql.includes("FROM information_schema.columns") && sql.includes("table_name = 'orders'")) {
        return sqlResult({
          json: { rows: [["id", "varchar", "YES", "", "订单"]] }
        });
      }
      return sqlResult({ ok: false, exitCode: 1, stderr: `unexpected ${sql}`, json: null });
    });

    const result = await previewSchemaStructure("/project", "demo", "dataforai", {
      readConnectionsImpl: async () => [mysqlConn],
      runSqlImpl,
      tables: ["orders"]
    });

    expect(result.namesOnly).toBe(false);
    expect(result.tableCount).toBe(1);
    expect(result.columnCount).toBe(1);
    expect(result.yaml).toContain("orders:");
    expect(result.yaml).toContain("name: id");
    expect(runSqlImpl).toHaveBeenCalledTimes(2);
    expect(String(runSqlImpl.mock.calls[0][2])).toContain("LOWER(table_name)");
    expect(String(runSqlImpl.mock.calls[1][2])).toContain("table_name = 'orders'");
  });

  it("resolves a checked table case-insensitively on the per-table path", async () => {
    const runSqlImpl = vi.fn(async (_root: string, _connectionId: string, sql: string) => {
      if (sql.includes("FROM information_schema.tables") && sql.includes("LOWER(table_name) = 'ledger'")) {
        return sqlResult({ json: { rows: [["ledger"]] } });
      }
      if (sql.includes("FROM information_schema.columns") && sql.includes("table_name = 'ledger'")) {
        return sqlResult({ json: { rows: [["id", "int", "NO", "PRI", ""]] } });
      }
      return sqlResult({ ok: false, exitCode: 1, stderr: `unexpected ${sql}`, json: null });
    });

    const result = await previewSchemaStructure("/project", "demo", "dataforai", {
      readConnectionsImpl: async () => [mysqlConn],
      runSqlImpl,
      tables: ["Ledger"]
    });

    expect(result.columnCount).toBe(1);
    expect(result.yaml).toContain("Ledger:");
    expect(result.yaml).toContain("name: id");
    expect(runSqlImpl).toHaveBeenCalledTimes(2);
  });

  it("rejects a checked table when two physical tables differ only by case", async () => {
    const runSqlImpl = vi.fn(async (_root: string, _connectionId: string, sql: string) => {
      if (sql.includes("FROM information_schema.tables") && sql.includes("LOWER(table_name) = 'foo'")) {
        return sqlResult({ json: { rows: [["Foo"], ["foo"]] } });
      }
      return sqlResult({ ok: false, exitCode: 1, stderr: `unexpected ${sql}`, json: null });
    });

    await expect(previewSchemaStructure("/project", "demo", "dataforai", {
      readConnectionsImpl: async () => [mysqlConn],
      runSqlImpl,
      tables: ["Foo"]
    })).rejects.toMatchObject({
      code: "READ_FAILED",
      message: "表名「Foo」对应多张表，无法读取字段。"
    });
    expect(runSqlImpl).toHaveBeenCalledTimes(1);
    expect(String(runSqlImpl.mock.calls[0][2])).toContain("LOWER(table_name)");
    expect(String(runSqlImpl.mock.calls[0][2])).not.toContain("information_schema.columns");
  });

  it("rejects a checked table that is missing on the per-table path", async () => {
    const runSqlImpl = vi.fn(async (_root: string, _connectionId: string, sql: string) => {
      if (sql.includes("FROM information_schema.tables") && sql.includes("LOWER(table_name) = 'orders'")) {
        return sqlResult({ json: { rows: [] } });
      }
      return sqlResult({ ok: false, exitCode: 1, stderr: `unexpected ${sql}`, json: null });
    });

    await expect(previewSchemaStructure("/project", "demo", "dataforai", {
      readConnectionsImpl: async () => [mysqlConn],
      runSqlImpl,
      tables: ["orders"]
    })).rejects.toMatchObject({
      code: "READ_FAILED",
      message: "表「orders」没有读到字段。"
    });
    expect(runSqlImpl).toHaveBeenCalledTimes(1);
  });

  it("hides driver text when the name query fails", async () => {
    const runSqlImpl = nameQuery([], true);

    await expect(preview(runSqlImpl)).rejects.toMatchObject({
      name: "SchemaStructureError",
      code: "READ_FAILED",
      message: "读取表结构失败：无法列出 Schema「dataforai」下的表。",
      detail: expect.objectContaining({
        phase: "catalog-list-tables",
        schema: "dataforai"
      })
    });
    await expect(preview(runSqlImpl)).rejects.toSatisfy((error: unknown) => {
      const detail = (error as { detail?: Record<string, unknown> }).detail;
      const message = error instanceof Error ? error.message : "";
      return !message.includes("name read failed")
        && (!detail || (!("sql" in detail) && !("stderr" in detail)));
    });
    expect(runSqlImpl).toHaveBeenCalledTimes(2);
  });

  it("throws when the name query is not JSON rows", async () => {
    const runSqlImpl = vi.fn(async () => sqlResult({ ok: true, json: null }));

    await expect(preview(runSqlImpl)).rejects.toMatchObject({
      code: "READ_FAILED",
      message: "读取表结构失败：无法列出 Schema「dataforai」下的表。"
    });
  });

  it("SC-07: schema-wide mode fails closed at 10000 rows without falling back per table", async () => {
    const rows = Array.from({ length: 10_000 }, (_, index) => [
      `t${index % 10}`,
      `c${index}`,
      "varchar",
      "YES",
      "",
      ""
    ]);
    const runSqlImpl = vi.fn(async (_root: string, _connectionId: string, sql: string) => {
      if (isSchemaWideColumnsSql(sql)) {
        return sqlResult({ json: { rows } });
      }
      return sqlResult({ ok: false, exitCode: 1, stderr: `unexpected ${sql}`, json: null });
    });

    const read = await readSchemaColumns("/project", "demo", "dataforai", {
      readConnectionsImpl: async () => [mysqlConn],
      runSqlImpl,
      mode: "schema-wide"
    });
    expect(read).toEqual({ status: "too_large" });
    expect(runSqlImpl).toHaveBeenCalledTimes(1);
    const sql = String(runSqlImpl.mock.calls[0][2]);
    expect(sql).toContain("FROM information_schema.columns");
    expect(sql).not.toContain("table_name = '");
    expect(runSqlImpl).toHaveBeenCalledWith(
      "/project",
      "demo",
      expect.any(String),
      expect.objectContaining({ maxRows: 10_000, timeoutMs: 120_000 })
    );
  });

  it("returns tableCount 0 when the schema has no base tables", async () => {
    const runSqlImpl = nameQuery([]);

    const result = await preview(runSqlImpl);

    expect(result.tableCount).toBe(0);
    expect(result.columnCount).toBe(0);
    expect(result.namesOnly).toBe(false);
    expect(runSqlImpl).toHaveBeenCalledTimes(1);
  });
});

describe("previewSchemaStructure source-name allocation (P1-64)", () => {
  let root: string | undefined;

  afterEach(async () => {
    if (root) await rm(root, { recursive: true, force: true });
    root = undefined;
  });

  const odsConn: ConnectionInfo = {
    id: "hive-1",
    driver: "mysql",
    engine: "mysql",
    wireProtocol: "mysql",
    schemas: ["ods", "weather"],
    enabledTables: []
  };

  it.each([false, true])("R2: uppercase physical names use allocated keys (namesOnly=%s)", (namesOnly) => {
    const registry = {
      connectionId: "hive-1",
      manifests: [{ schema: "weather", targetPath: "hive-1/_schema/weather.yaml", tables: { city: { table: "weather.city" } } }]
    };
    const result = buildMinimalSchemaManifest(
      "ods",
      namesOnly ? [] : [{ table: "City", column: "id", dataType: "int", nullable: false, primaryKey: true, comment: "" }],
      namesOnly ? ["City"] : [],
      { registry }
    );
    const doc = parse(result.yaml);
    expect(doc.tables.ods_City.table).toBe("ods.City");
    expect(doc.tables.City).toBeUndefined();
  });

  it("R2: case-distinct physical tables remain separate with unique semantic names", () => {
    const result = buildMinimalSchemaManifest("ods", [], ["City", "city"], {
      registry: { connectionId: "hive-1", manifests: [] }
    });
    const entries = Object.entries(parse(result.yaml).tables) as Array<[string, { table: string }]>;
    expect(entries.map(([, definition]) => definition.table).sort()).toEqual(["ods.City", "ods.city"].sort());
    expect(new Set(entries.map(([source]) => source.toLowerCase())).size).toBe(2);
  });

  async function projectWithWeatherCity(): Promise<string> {
    root = await mkdtemp(path.join(os.tmpdir(), "lucy-schema-snr-"));
    const schemaDir = path.join(root, "config", "semantic-layer", "hive-1", "_schema");
    await mkdir(schemaDir, { recursive: true });
    await writeFile(
      path.join(schemaDir, "weather.yaml"),
      "tables:\n  city:\n    table: weather.city\n",
      "utf8"
    );
    return root;
  }

  function odsCityColumnsSql() {
    return vi.fn(async (_projectRoot: string, _connectionId: string, sql: string) => {
      if (sql.includes("FROM information_schema.tables") && sql.includes("LOWER(table_name) = 'city'")) {
        return sqlResult({ json: { rows: [["city"]] } });
      }
      if (sql.includes("FROM information_schema.columns") && sql.includes("table_name = 'city'")) {
        return sqlResult({ json: { rows: [["id", "int", "NO", "PRI", ""]] } });
      }
      return sqlResult({ ok: false, exitCode: 1, stderr: `unexpected ${sql}`, json: null });
    });
  }

  it("allocates ods_city when weather already owns city; rescan stays stable", async () => {
    const projectRoot = await projectWithWeatherCity();
    const runSqlImpl = odsCityColumnsSql();

    const first = await previewSchemaStructure(projectRoot, "hive-1", "ods", {
      readConnectionsImpl: async () => [odsConn],
      runSqlImpl,
      tables: ["city"]
    });

    const firstDoc = parse(first.yaml) as { tables?: Record<string, { table?: string }> };
    expect(firstDoc.tables?.ods_city?.table).toBe("ods.city");
    expect(firstDoc.tables?.city).toBeUndefined();

    // Persist the allocated preview as the target Manifest, then rescan.
    await writeFile(
      path.join(projectRoot, "config", "semantic-layer", "hive-1", "_schema", "ods.yaml"),
      first.yaml,
      "utf8"
    );

    const second = await previewSchemaStructure(projectRoot, "hive-1", "ods", {
      readConnectionsImpl: async () => [odsConn],
      runSqlImpl,
      tables: ["city"]
    });
    const secondDoc = parse(second.yaml) as { tables?: Record<string, { table?: string }> };
    expect(secondDoc.tables?.ods_city?.table).toBe("ods.city");
    expect(Object.keys(secondDoc.tables ?? {})).toEqual(["ods_city"]);
  });
});

describe("REQ-0196 SC-05: SQL Server schema-structure", () => {
  const sqlserverConn: ConnectionInfo = {
    id: "sql-dw",
    driver: "sqlserver",
    engine: "sqlserver",
    wireProtocol: "sqlserver",
    schemas: ["dbo"],
    enabledTables: []
  };

  it("supports list-names (BASE TABLE + VIEW), EXISTS PK + type mapping + MS_Description enrichment, and 2-part Manifest with zero bind warnings", async () => {
    const listNamesSql = vi.fn(async (_root: string, _id: string, _sql: string) =>
      sqlResult({ json: { rows: [["orders"], ["v_orders"]] } })
    );
    const namesPreview = await previewSchemaStructure("/project", "sql-dw", "dbo", {
      readConnectionsImpl: async () => [sqlserverConn],
      runSqlImpl: listNamesSql
    });
    expect(namesPreview.namesOnly).toBe(true);
    expect(namesPreview.tableCount).toBe(2);
    const listNamesQuery = String(listNamesSql.mock.calls[0]?.[2] ?? "");
    expect(listNamesQuery).toContain("INFORMATION_SCHEMA.TABLES");
    expect(listNamesQuery).toContain("'VIEW'");
    expect(listNamesQuery).not.toMatch(/\bORDER BY\b/i);

    const perTableSql = vi.fn(async (_root: string, _id: string, sql: string) => {
      if (sql.includes("INFORMATION_SCHEMA.COLUMNS")) {
        return sqlResult({
          json: {
            rows: [
              ["orders", "order_id", "int", "NO", "PRI", ""],
              ["orders", "amount", "money", "NO", "", ""],
              ["orders", "small_amt", "smallmoney", "YES", "", ""],
              ["orders", "created_at", "datetime2", "NO", "", ""],
              ["orders", "local_ts", "smalldatetime", "YES", "", ""],
              ["orders", "tz_ts", "datetimeoffset", "YES", "", ""],
              ["orders", "region", "nvarchar", "YES", "", ""],
              ["orders", "code", "nchar", "YES", "", ""],
              ["orders", "memo", "ntext", "YES", "", ""],
              ["orders", "uid", "uniqueidentifier", "YES", "", ""],
              ["orders", "payload", "xml", "YES", "", ""]
            ]
          }
        });
      }
      if (sql.includes("sys.extended_properties")) {
        return sqlResult({
          json: {
            rows: [
              ["orders", "order_id", "订单主键"],
              ["orders", "amount", "订单金额"]
            ]
          }
        });
      }
      return sqlResult({ ok: false, exitCode: 1, stderr: `unexpected ${sql}`, json: null });
    });

    const preview = await previewSchemaStructure("/project", "sql-dw", "dbo", {
      readConnectionsImpl: async () => [sqlserverConn],
      runSqlImpl: perTableSql,
      tables: ["orders"]
    });
    expect(preview.namesOnly).toBe(false);
    expect(preview.columnCount).toBe(11);
    expect(preview.downgraded).toEqual([]);
    expect(preview.mapped).toEqual({ number: 3, time: 3, string: 5 });
    const parsed = parse(preview.yaml) as {
      tables: Record<string, { table: string; columns: Array<Record<string, unknown>> }>;
    };
    expect(parsed.tables.orders.table).toBe("dbo.orders");
    const pkCol = parsed.tables.orders.columns.find((c) => c.name === "order_id");
    expect(pkCol).toMatchObject({
      type: "number",
      nullable: false,
      pk: true,
      descriptions: { db: "订单主键" }
    });
    const primarySql = String(perTableSql.mock.calls[0]?.[2] ?? "");
    expect(primarySql).toContain("EXISTS (");
    expect(primarySql).toContain("PRIMARY KEY");
    expect(primarySql).toContain("LOWER(c.TABLE_NAME) IN ('orders')");
    expect(primarySql).toMatch(/^SELECT TOP \(\d+\)\s/i);
    const extSql = String(perTableSql.mock.calls[1]?.[2] ?? "");
    expect(extSql).toContain("AS table_name");
    expect(extSql).toContain("AS column_name");
    expect(extSql).toContain("AS column_comment");

    const { detectL1QueryBindWarnings } = await import("../semantic-query-bind");
    const warnings = detectL1QueryBindWarnings({
      identity: { connectionId: "sql-dw", schema: "dbo", table: "orders" },
      manifestTable: parsed.tables.orders as Record<string, unknown>,
      overlay: null,
      driver: "sqlserver"
    });
    expect(warnings).toEqual([]);
  });

  it("degrades silently when sys.extended_properties fails and preserves missing rejections on per-table read", async () => {
    const runSqlImpl = vi.fn(async (_root: string, _id: string, sql: string) => {
      if (sql.includes("INFORMATION_SCHEMA.COLUMNS")) {
        return sqlResult({
          json: {
            rows: [["orders", "order_id", "bigint", "NO", "PRI", ""]]
          }
        });
      }
      if (sql.includes("sys.extended_properties")) {
        return sqlResult({
          ok: false,
          exitCode: 1,
          stderr: "VIEW DEFINITION permission was denied on object 'extended_properties'",
          json: null
        });
      }
      return sqlResult({ ok: false, exitCode: 1, stderr: `unexpected ${sql}`, json: null });
    });

    const read = await readSchemaColumns("/project", "sql-dw", "dbo", {
      readConnectionsImpl: async () => [sqlserverConn],
      runSqlImpl,
      mode: "per-table",
      tables: ["orders", "ghost_table"]
    });
    expect(read.status).toBe("ok");
    if (read.status !== "ok") throw new Error("expected ok");
    expect(read.columns).toEqual([
      {
        table: "orders",
        column: "order_id",
        dataType: "bigint",
        nullable: false,
        primaryKey: true,
        comment: ""
      }
    ]);
    expect(read.tables).toEqual(["orders"]);
    expect(read.rejections).toEqual([{ table: "ghost_table", reason: "missing" }]);
  });
});
