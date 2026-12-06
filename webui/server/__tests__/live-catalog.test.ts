import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearLiveCatalogCache,
  listLiveSchemas,
  LiveCatalogConnectionNotFoundError,
  LIVE_CATALOG_TTL_MS,
  peekLiveSchemasCache
} from "../live-catalog";
import type { ConnectionInfo } from "../model";
import type { SqlResult } from "../ktx";
import { KtxCliError } from "../ktx";

const mysqlConn: ConnectionInfo = {
  id: "mysql-aliyun",
  driver: "mysql",
  engine: "mysql",
  wireProtocol: "mysql",
  schemas: ["dataforai"],
  enabledTables: ["dataforai.superstore_orders"]
};

function okSql(rows: Array<[string, number]>): SqlResult {
  return {
    ok: true,
    exitCode: 0,
    stdout: JSON.stringify({
      connectionId: "mysql-aliyun",
      headers: ["schema_name", "table_count"],
      rows
    }),
    stderr: "",
    latencyMs: 12,
    command: "ktx sql ...",
    args: [],
    json: {
      connectionId: "mysql-aliyun",
      headers: ["schema_name", "table_count"],
      rows
    }
  };
}

afterEach(() => {
  clearLiveCatalogCache();
});

describe("listLiveSchemas", () => {
  it("aggregates mysql schemas and filters system schemas", async () => {
    const runSqlImpl = vi.fn(async (_root: string, _connectionId: string, _sql: string) =>
      okSql([
        ["information_schema", 100],
        ["dataforai", 28],
        ["openclaw_db", 9],
        ["mysql", 50]
      ])
    );

    const result = await listLiveSchemas(
      "/project",
      "mysql-aliyun",
      {},
      {
        readConnectionsImpl: async () => [mysqlConn],
        runSqlImpl,
        now: () => 1_000_000
      }
    );

    expect(result.status).toBe("ok");
    expect(result.cached).toBe(false);
    expect(result.schemas).toEqual([
      { schema: "dataforai", tableCount: 28 },
      { schema: "openclaw_db", tableCount: 9 }
    ]);
    expect(runSqlImpl).toHaveBeenCalledOnce();
    const sql = String(runSqlImpl.mock.calls[0]?.[2] ?? "");
    expect(sql).toContain("information_schema.tables");
    expect(sql).toContain("BASE TABLE");
  });

  // catalog-scan-read-path SC-11：无点号库名不得进入直连 SHOW 分支
  it("keeps chatbi on information_schema and never calls catalog SHOW", async () => {
    const chatbi: ConnectionInfo = {
      id: "doris-main",
      driver: "mysql",
      engine: "mysql",
      wireProtocol: "mysql",
      database: "chatbi",
      schemas: ["chatbi"],
      enabledTables: []
    };
    const runSqlImpl = vi.fn<typeof import("../ktx").runSql>(async () => okSql([["chatbi", 12]]));
    const openExternalCatalogSessionImpl = vi.fn();

    const result = await listLiveSchemas("/project", "doris-main", { refresh: true }, {
      readConnectionsImpl: async () => [chatbi],
      runSqlImpl,
      openExternalCatalogSessionImpl,
      now: () => 1_000_000
    });

    expect(result.status).toBe("ok");
    expect(result.schemas).toEqual([{ schema: "chatbi", tableCount: 12 }]);
    expect(openExternalCatalogSessionImpl).not.toHaveBeenCalled();
    expect(runSqlImpl).toHaveBeenCalledOnce();
    const sql = String(runSqlImpl.mock.calls[0]?.[2] ?? "");
    expect(sql).toContain("information_schema.tables");
    expect(sql).not.toMatch(/\bSHOW\b/i);
  });

  // REQ-0173 T05：外部目录探测会话打开失败走既有错误反馈，不写缓存
  it("surfaces an external probe session open failure and caches nothing", async () => {
    const hiveConn: ConnectionInfo = {
      id: "hive-1",
      driver: "mysql",
      wireProtocol: "mysql",
      database: "hive.dw",
      schemas: ["dw"],
      enabledTables: []
    };
    const openExternalCatalogSessionImpl = vi.fn(async () => {
      throw new Error("Catalog password file is missing");
    });
    const result = await listLiveSchemas(
      "/project",
      "hive-1",
      { refresh: true },
      {
        readConnectionsImpl: async () => [hiveConn],
        runSqlImpl: async () => okSql([]),
        openExternalCatalogSessionImpl,
        generation: 7,
        now: () => 1_000_000
      }
    );
    expect(result.status).toBe("error");
    expect(result.reason).toBe("Catalog password file is missing");
    expect(openExternalCatalogSessionImpl).toHaveBeenCalledOnce();
    expect(peekLiveSchemasCache("/project", "hive-1", 7, () => 1_000_000)).toBeNull();
  });

  it("returns cached payload within TTL and refresh bypasses cache", async () => {
    let now = 1_000_000;
    const runSqlImpl = vi.fn(async () => okSql([["dataforai", 3]]));
    const deps = {
      readConnectionsImpl: async () => [mysqlConn],
      runSqlImpl,
      now: () => now,
      ttlMs: LIVE_CATALOG_TTL_MS
    };

    const first = await listLiveSchemas("/project", "mysql-aliyun", {}, deps);
    expect(first.cached).toBe(false);
    expect(runSqlImpl).toHaveBeenCalledTimes(1);

    now += 60_000;
    const second = await listLiveSchemas("/project", "mysql-aliyun", {}, deps);
    expect(second.cached).toBe(true);
    expect(second.schemas).toEqual(first.schemas);
    expect(runSqlImpl).toHaveBeenCalledTimes(1);

    const refreshed = await listLiveSchemas("/project", "mysql-aliyun", { refresh: true }, deps);
    expect(refreshed.cached).toBe(false);
    expect(runSqlImpl).toHaveBeenCalledTimes(2);
  });

  it("returns status error when ktx sql fails without throwing", async () => {
    const result = await listLiveSchemas(
      "/project",
      "mysql-aliyun",
      {},
      {
        readConnectionsImpl: async () => [mysqlConn],
        runSqlImpl: async () => ({
          ok: false,
          exitCode: 1,
          stdout: "",
          stderr: "Access denied for user",
          latencyMs: 5,
          command: "ktx sql",
          args: [],
          json: null
        })
      }
    );
    expect(result.status).toBe("error");
    expect(result.schemas).toEqual([]);
    expect(result.reason).toContain("Access denied");
  });

  it("returns status error when ktx CLI is missing", async () => {
    const result = await listLiveSchemas(
      "/project",
      "mysql-aliyun",
      {},
      {
        readConnectionsImpl: async () => [mysqlConn],
        runSqlImpl: async () => {
          throw new KtxCliError("ktx CLI was not found in PATH");
        }
      }
    );
    expect(result.status).toBe("error");
    expect(result.reason).toContain("ktx CLI was not found");
  });

  it("throws CONNECTION_NOT_FOUND for unknown connection", async () => {
    await expect(
      listLiveSchemas(
        "/project",
        "missing",
        {},
        {
          readConnectionsImpl: async () => [mysqlConn],
          runSqlImpl: async () => okSql([])
        }
      )
    ).rejects.toBeInstanceOf(LiveCatalogConnectionNotFoundError);
  });

  it("uses postgres catalog SQL when wireProtocol is postgres", async () => {
    const runSqlImpl = vi.fn(async (_root: string, _connectionId: string, _sql: string) =>
      okSql([
        ["public", 4],
        ["pg_catalog", 99]
      ])
    );
    const result = await listLiveSchemas(
      "/project",
      "demo-postgres",
      {},
      {
        readConnectionsImpl: async () => [
          {
            id: "demo-postgres",
            driver: "postgres",
            wireProtocol: "postgres",
            schemas: ["public"],
            enabledTables: []
          }
        ],
        runSqlImpl
      }
    );
    expect(result.status).toBe("ok");
    expect(result.schemas).toEqual([{ schema: "public", tableCount: 4 }]);
    expect(String(runSqlImpl.mock.calls[0]?.[2] ?? "")).toContain("pg_catalog.pg_class");
  });

  it("uses SQL Server catalog SQL when wireProtocol is sqlserver", async () => {
    const runSqlImpl = vi.fn(async (_root: string, _connectionId: string, _sql: string) =>
      okSql([["dbo", 7]])
    );
    const result = await listLiveSchemas(
      "/project",
      "demo-sqlserver",
      {},
      {
        readConnectionsImpl: async () => [
          {
            id: "demo-sqlserver",
            driver: "sqlserver",
            engine: "sqlserver",
            wireProtocol: "sqlserver",
            schemas: ["dbo"],
            enabledTables: []
          }
        ],
        runSqlImpl
      }
    );
    expect(result.status).toBe("ok");
    expect(result.wireProtocol).toBe("sqlserver");
    expect(result.schemas).toEqual([{ schema: "dbo", tableCount: 7 }]);
    const sql = String(runSqlImpl.mock.calls[0]?.[2] ?? "");
    expect(sql).toContain("INFORMATION_SCHEMA.TABLES");
    expect(sql).toContain("'BASE TABLE'");
    expect(sql).toContain("'VIEW'");
    expect(sql).not.toMatch(/\bORDER BY\b/i);
  });

  it("uses Oracle catalog SQL when wireProtocol is oracle", async () => {
    const runSqlImpl = vi.fn(async (_root: string, _connectionId: string, _sql: string) =>
      okSql([["APP", 5]])
    );
    const result = await listLiveSchemas(
      "/project",
      "demo-oracle",
      {},
      {
        readConnectionsImpl: async () => [
          {
            id: "demo-oracle",
            driver: "oracle",
            engine: "oracle",
            wireProtocol: "oracle",
            schemas: ["APP"],
            enabledTables: []
          }
        ],
        runSqlImpl
      }
    );
    expect(result.status).toBe("ok");
    expect(result.wireProtocol).toBe("oracle");
    expect(result.schemas).toEqual([{ schema: "APP", tableCount: 5 }]);
    expect(String(runSqlImpl.mock.calls[0]?.[2] ?? "")).toContain("all_tables");
  });

  it("returns status error when ktx sql JSON cannot be parsed", async () => {
    const result = await listLiveSchemas(
      "/project",
      "mysql-aliyun",
      {},
      {
        readConnectionsImpl: async () => [mysqlConn],
        runSqlImpl: async () => ({
          ok: true,
          exitCode: 0,
          stdout: "not-json",
          stderr: "",
          latencyMs: 3,
          command: "ktx sql",
          args: [],
          json: null
        })
      }
    );
    expect(result.status).toBe("error");
    expect(result.schemas).toEqual([]);
    expect(result.reason).toMatch(/无法解析/);
  });

  it("returns status error for unknown wire protocol", async () => {
    const result = await listLiveSchemas(
      "/project",
      "weird-conn",
      {},
      {
        readConnectionsImpl: async () => [
          {
            id: "weird-conn",
            driver: "odbc",
            wireProtocol: "unknown",
            schemas: [],
            enabledTables: []
          }
        ],
        runSqlImpl: async () => okSql([])
      }
    );
    expect(result.status).toBe("error");
    expect(result.reason).toMatch(/wire protocol/);
  });
});

describe("Spec 174 T5 — live-schemas config generation guard (SC-09)", () => {
  it("never stores or serves a result across connection config generations", async () => {
    let generation = 1;
    const runSqlImpl = vi.fn(async () => {
      generation = 2; // config changed while the probe was running
      return okSql([["dataforai", 3]]);
    });
    const deps = { readConnectionsImpl: async () => [mysqlConn], runSqlImpl, generation: 1, currentGeneration: () => generation };
    const stale = await listLiveSchemas("/project", "mysql-aliyun", { refresh: true }, deps);
    expect(stale.status).toBe("ok");
    expect(peekLiveSchemasCache("/project", "mysql-aliyun", 1)).toBeNull();
    expect(peekLiveSchemasCache("/project", "mysql-aliyun", 2)).toBeNull();

    const fresh = vi.fn(async () => okSql([["dataforai", 4]]));
    await listLiveSchemas("/project", "mysql-aliyun", { refresh: true }, { readConnectionsImpl: async () => [mysqlConn], runSqlImpl: fresh, generation: 2, currentGeneration: () => 2 });
    expect(peekLiveSchemasCache("/project", "mysql-aliyun", 2)?.cached).toBe(true);
    expect(peekLiveSchemasCache("/project", "mysql-aliyun", 3)).toBeNull();
  });
});

describe("REQ-0173 T05 — absolute probe deadline covers the connection list read", () => {
  const hiveConn: ConnectionInfo = {
    id: "hive-1",
    driver: "mysql",
    wireProtocol: "mysql",
    database: "hive.dw",
    schemas: ["dw"],
    enabledTables: []
  };

  it("bounds a connection list read that never settles and never opens a probe session", async () => {
    vi.useFakeTimers();
    try {
      const openExternalCatalogSessionImpl = vi.fn();
      const pending = listLiveSchemas("/project", "hive-1", { refresh: true }, {
        readConnectionsImpl: () => new Promise<ConnectionInfo[]>(() => {}),
        openExternalCatalogSessionImpl
      });
      const assertion = expect(pending).resolves.toMatchObject({
        status: "error",
        reason: "Catalog connection/query timed out",
        wireProtocol: "unknown"
      });
      await vi.advanceTimersByTimeAsync(120_000);
      await assertion;
      expect(openExternalCatalogSessionImpl).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects an external probe whose list read callback arrives past the deadline", async () => {
    const clockState = { current: 0 };
    let resolveRead!: (value: ConnectionInfo[]) => void;
    const openExternalCatalogSessionImpl = vi.fn();
    const pending = listLiveSchemas("/project", "hive-1", { refresh: true }, {
      readConnectionsImpl: () => new Promise<ConnectionInfo[]>((resolve) => {
        resolveRead = resolve;
      }),
      openExternalCatalogSessionImpl,
      monotonicNow: () => clockState.current
    });
    clockState.current = 121_000; // 回调在绝对截止后到达（其定时器尚未处理）
    resolveRead([hiveConn]);
    const result = await pending;
    expect(result.status).toBe("error");
    expect(result.reason).toBe("Catalog connection/query timed out");
    expect(openExternalCatalogSessionImpl).not.toHaveBeenCalled();
    expect(peekLiveSchemasCache("/project", "hive-1", 0)).toBeNull();
  });
});
