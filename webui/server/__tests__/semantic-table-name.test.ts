import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConnectionInfo } from "../model";
import type { SqlResult } from "../ktx";
import {
  assertProposedSourceGates,
  clearKnownSchemasCache,
  resolveConnectionEngine,
  resolveKnownSchemas,
  runSourceWriteGates,
  SQLSERVER_AMBIGUOUS_TWO_PART,
  SQLSERVER_OBJECT_NAME_INVALID,
  SQLSERVER_PHYSICAL_TABLE_REQUIRED,
  SQLSERVER_SCHEMA_SEGMENT_MISSING,
  SQLSERVER_SCHEMA_VERIFICATION_UNAVAILABLE,
  SqlServerTableIdentityError,
  validateSqlServerTableIdentity,
  type KnownSchemasResolution
} from "../semantic-table-name";
import { StarRocksIdentifierQuoteError } from "../starrocks-identifier-scan";

function conn(partial: Partial<ConnectionInfo> & { id: string }): ConnectionInfo {
  return {
    schemas: [],
    enabledTables: [],
    ...partial
  } as ConnectionInfo;
}

function sqlResult(rows: string[][]): SqlResult {
  return {
    ok: true,
    exitCode: 0,
    stdout: "",
    stderr: "",
    latencyMs: 1,
    command: "ktx sql",
    args: [],
    json: { rows }
  };
}

function failedSql(): SqlResult {
  return {
    ok: false,
    exitCode: 1,
    stdout: "",
    stderr: "login failed",
    latencyMs: 1,
    command: "ktx sql",
    args: [],
    json: null
  };
}

function known(overrides: Partial<KnownSchemasResolution> = {}): KnownSchemasResolution {
  return {
    schemas: new Set(["dbo", "sys", "information_schema", "guest", "bidw"]),
    explicit: new Set(),
    live: new Set(["dbo", "bidw"]),
    unavailable: false,
    ...overrides
  };
}

afterEach(() => {
  clearKnownSchemasCache();
  vi.restoreAllMocks();
});

describe("REQ-0246 D1 — resolveConnectionEngine", () => {
  it("prefers explicit engine/dialect/database_engine", () => {
    expect(resolveConnectionEngine({ engine: "sqlserver", driver: "mysql" })).toBe("sqlserver");
    expect(resolveConnectionEngine({ dialect: "StarRocks" })).toBe("starrocks");
    expect(resolveConnectionEngine({ database_engine: "doris" })).toBe("doris");
  });

  it("normalizes mssql→sqlserver and starrocks-mysql→starrocks", () => {
    expect(resolveConnectionEngine({ driver: "mssql" })).toBe("sqlserver");
    expect(resolveConnectionEngine({ driver: "sqlserver" })).toBe("sqlserver");
    expect(resolveConnectionEngine({ driver: "starrocks-mysql" })).toBe("starrocks");
    expect(resolveConnectionEngine({ driver: "starrocks" })).toBe("starrocks");
    expect(resolveConnectionEngine({ driver: "apache-doris" })).toBe("doris");
    expect(resolveConnectionEngine({ driver: "postgres" })).toBe("postgres");
  });

  it("returns undefined for empty connection", () => {
    expect(resolveConnectionEngine(null)).toBeUndefined();
    expect(resolveConnectionEngine({})).toBeUndefined();
  });
});

describe("REQ-0246 D1 — SQL Server dotted-name matrix (SC-01)", () => {
  it("passes a two-part name whose head is a known schema with an ambiguous warning", () => {
    const verdict = validateSqlServerTableIdentity("dbo.orders", known());
    expect(verdict.ok).toBe(true);
    expect(verdict.ok && verdict.warning?.code).toBe(SQLSERVER_AMBIGUOUS_TWO_PART);
  });

  it("rejects a dirty two-part name with SQLSERVER_SCHEMA_SEGMENT_MISSING + three-part suggestion", () => {
    const verdict = validateSqlServerTableIdentity("BIDM.dm_app_test_voucher_sum", known());
    expect(verdict).toMatchObject({ ok: false, code: SQLSERVER_SCHEMA_SEGMENT_MISSING });
    expect(verdict.ok === false && verdict.nextSteps.join("\n")).toContain(
      "BIDM.dbo.dm_app_test_voucher_sum"
    );
  });

  it("fail-closes when enumeration is unavailable and there is no explicit whitelist", () => {
    const verdict = validateSqlServerTableIdentity(
      "BIDM.dm_x",
      known({ unavailable: true, schemas: new Set(["dbo", "sys", "information_schema", "guest"]) })
    );
    expect(verdict).toMatchObject({ ok: false, code: SQLSERVER_SCHEMA_VERIFICATION_UNAVAILABLE });
  });

  it("passes an unavailable enumeration when the head is explicitly whitelisted", () => {
    const verdict = validateSqlServerTableIdentity(
      "BIDM.dm_x",
      known({
        unavailable: true,
        schemas: new Set(["dbo", "sys", "information_schema", "guest", "bidm"]),
        explicit: new Set(["bidm"])
      })
    );
    expect(verdict.ok).toBe(true);
    expect(verdict.ok && verdict.warning?.code).toBe(SQLSERVER_AMBIGUOUS_TWO_PART);
  });

  it("passes three-part dotted names without a reverse warning", () => {
    expect(validateSqlServerTableIdentity("BIDM.dbo.t", known())).toEqual({ ok: true });
  });

  it("rejects single/four-part/temp/bracket/empty/slash/control names as SQLSERVER_OBJECT_NAME_INVALID", () => {
    for (const ref of ["orders", "srv.BIDM.dbo.t", "#temp", "##temp", "[BIDM].[dbo].[t]", "a..b", "a/b", "a\\b", "a\tb"]) {
      const verdict = validateSqlServerTableIdentity(ref, known());
      expect(verdict, ref).toMatchObject({ ok: false, code: SQLSERVER_OBJECT_NAME_INVALID });
    }
  });
});

describe("REQ-0246 D1 — knownSchemas authority (SC-06)", () => {
  it("merges live sys.schemas with builtin fallback", async () => {
    const runSqlImpl = vi.fn(async () => sqlResult([["dbo"], ["bidw"], ["custom_schema"]]));
    const resolution = await resolveKnownSchemas("/tmp/project", "sql_server", {
      runSqlImpl,
      readCatalogYamlImpl: async () => ({ connections: {} })
    });
    expect(resolution.unavailable).toBe(false);
    expect([...resolution.schemas].sort()).toEqual(
      ["bidw", "custom_schema", "dbo", "guest", "information_schema", "sys"].sort()
    );
    expect(runSqlImpl).toHaveBeenCalledTimes(1);
  });

  it("never derives knownSchemas from conn.schemas or enabled_tables (white-list self-poisoning)", async () => {
    const runSqlImpl = vi.fn(async () => sqlResult([["dbo"]]));
    const resolution = await resolveKnownSchemas("/tmp/project", "sql_server", {
      runSqlImpl,
      readCatalogYamlImpl: async () => ({
        connections: {
          sql_server: {
            driver: "sqlserver",
            schemas: ["BIDM"],
            enabled_tables: ["BIDM.dm_x"]
          }
        }
      })
    });
    expect(resolution.schemas.has("bidm")).toBe(false);

    const verdict = validateSqlServerTableIdentity("BIDM.dm_x", resolution);
    expect(verdict).toMatchObject({ ok: false, code: SQLSERVER_SCHEMA_SEGMENT_MISSING });
  });

  it("accepts an explicit ktx.yaml known_schemas whitelist", async () => {
    const resolution = await resolveKnownSchemas("/tmp/project", "sql_server", {
      runSqlImpl: async () => sqlResult([["dbo"]]),
      readCatalogYamlImpl: async () => ({
        connections: { sql_server: { driver: "sqlserver", known_schemas: ["BIDM"] } }
      })
    });
    expect(resolution.schemas.has("bidm")).toBe(true);
  });

  it("falls back to config/known-schemas.yaml when ktx.yaml declares none", async () => {
    const resolution = await resolveKnownSchemas("/tmp/project", "sql_server", {
      runSqlImpl: async () => sqlResult([["dbo"]]),
      readCatalogYamlImpl: async (filePath: string) => {
        if (filePath.endsWith("ktx.yaml")) return { connections: { sql_server: { driver: "sqlserver" } } };
        if (filePath.endsWith("config/known-schemas.yaml")) return { sql_server: ["WAREHOUSE"] };
        throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      }
    });
    expect(resolution.schemas.has("warehouse")).toBe(true);
  });

  it("marks enumeration unavailable when the probe fails, and caches the result for 60s", async () => {
    const runSqlImpl = vi.fn(async () => failedSql());
    const deps = { runSqlImpl, readCatalogYamlImpl: async () => ({ connections: {} }) };
    const first = await resolveKnownSchemas("/tmp/project", "sql_server", deps);
    expect(first.unavailable).toBe(true);
    expect(first.schemas.has("dbo")).toBe(true);
    const second = await resolveKnownSchemas("/tmp/project", "sql_server", deps);
    expect(second).toBe(first);
    expect(runSqlImpl).toHaveBeenCalledTimes(1);
  });

  it("rejects within the declared budget when the probe hangs", async () => {
    const runSqlImpl = vi.fn(() => new Promise<SqlResult>(() => {}));
    const started = Date.now();
    const resolution = await resolveKnownSchemas("/tmp/project", "sql_server", {
      runSqlImpl,
      readCatalogYamlImpl: async () => ({ connections: {} }),
      perQueryTimeoutMs: 20,
      totalBudgetMs: 60
    });
    expect(resolution.unavailable).toBe(true);
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});

describe("REQ-0246 D1/D4 — runSourceWriteGates", () => {
  const baseDeps = {
    readCatalogYamlImpl: async () => ({ connections: {} }),
    runSqlImpl: async () => sqlResult([["dbo", "sys", "information_schema", "guest"]])
  };

  it("skips every engine when the connection is unknown", async () => {
    const result = await runSourceWriteGates({
      projectRoot: "/tmp/project",
      connectionId: "missing",
      sourceName: "orders",
      manifestTable: { table: "orders" },
      deps: { ...baseDeps, readConnectionsImpl: async () => [] }
    });
    expect(result).toEqual({ warnings: [], starrocksIssues: [] });
  });

  it("rejects a missing explicit table: for SQL Server (SC-07)", async () => {
    await expect(
      runSourceWriteGates({
        projectRoot: "/tmp/project",
        connectionId: "sql_server",
        sourceName: "dm_x",
        manifestTable: { columns: [] },
        deps: { ...baseDeps, readConnectionsImpl: async () => [conn({ id: "sql_server", driver: "sqlserver" })] }
      })
    ).rejects.toMatchObject({ code: SQLSERVER_PHYSICAL_TABLE_REQUIRED, statusCode: 422 });
  });

  it("rejects a dirty two-part SQL Server name", async () => {
    await expect(
      runSourceWriteGates({
        projectRoot: "/tmp/project",
        connectionId: "sql_server",
        sourceName: "dm_x",
        manifestTable: { table: "BIDM.dm_x" },
        deps: { ...baseDeps, readConnectionsImpl: async () => [conn({ id: "sql_server", driver: "sqlserver" })] }
      })
    ).rejects.toBeInstanceOf(SqlServerTableIdentityError);
  });

  it("returns the ambiguous warning for a known two-part SQL Server name", async () => {
    const result = await runSourceWriteGates({
      projectRoot: "/tmp/project",
      connectionId: "sql_server",
      sourceName: "orders",
      manifestTable: { table: "dbo.orders" },
      deps: { ...baseDeps, readConnectionsImpl: async () => [conn({ id: "sql_server", driver: "sqlserver" })] }
    });
    expect(result.warnings.map((warning) => warning.code)).toEqual([SQLSERVER_AMBIGUOUS_TWO_PART]);
  });

  it("rejects StarRocks sources with unclosed backticks", async () => {
    await expect(
      runSourceWriteGates({
        projectRoot: "/tmp/project",
        connectionId: "sr",
        sourceName: "orders",
        manifestTable: { table: "sr.orders", columns: [{ name: "a", expr: "`中文" }] },
        deps: { ...baseDeps, readConnectionsImpl: async () => [conn({ id: "sr", driver: "starrocks" })] }
      })
    ).rejects.toBeInstanceOf(StarRocksIdentifierQuoteError);
  });

  it("leaves non-sqlserver/starrocks connections untouched", async () => {
    const result = await runSourceWriteGates({
      projectRoot: "/tmp/project",
      connectionId: "mysql",
      sourceName: "orders",
      manifestTable: { table: "orders" },
      deps: { ...baseDeps, readConnectionsImpl: async () => [conn({ id: "mysql", driver: "mysql" })] }
    });
    expect(result).toEqual({ warnings: [], starrocksIssues: [] });
  });
});

describe("REQ-0246 D1 — assertProposedSourceGates", () => {
  it("extracts the manifest table node + overlay from proposed files", async () => {
    await expect(
      assertProposedSourceGates({
        projectRoot: "/tmp/project",
        connectionId: "sql_server",
        sourceName: "dm_x",
        files: [
          {
            filePath: "semantic-layer/sql_server/_schema/BIDM.yaml",
            proposedYaml: "tables:\n  dm_x:\n    table: BIDM.dm_x\n"
          }
        ],
        deps: {
          readCatalogYamlImpl: async () => ({ connections: {} }),
          runSqlImpl: async () => sqlResult([["dbo"]]),
          readConnectionsImpl: async () => [conn({ id: "sql_server", driver: "sqlserver" })]
        }
      })
    ).rejects.toMatchObject({ code: SQLSERVER_SCHEMA_SEGMENT_MISSING });
  });
});
