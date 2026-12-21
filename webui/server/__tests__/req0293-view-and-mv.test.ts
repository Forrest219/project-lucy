/**
 * REQ-0293 — Views & Materialized Views as first-class onboarding sources (Tier-1 five connectors).
 *
 * Covers SC-01..SC-10:
 * - Unified ObjectType & per-driver whitelists (no UNKNOWN → BASE TABLE folding)
 * - Real SQLite DB: BASE TABLE + VIEW + virtual/shadow table (UNKNOWN / type_unsupported)
 * - PostgreSQL / MySQL / SQL Server / External Catalog SQL whitelists & structure reads
 * - Existence probes (PG 5-branch, MySQL error + grants + unexpanded role, MSSQL OBJECT_ID + schema perms,
 *   SQLite sqlite_master, External Catalog, batch 50-object / 10s budget truncation)
 * - Sidecar `.ktx-ui/object-types.json` atomic writes, stale generation discard, 24h TTL, corruption, unknown ratio
 * - Continuous discovery diffTableLists / computeReconciliation / reconcileConnection `unknown` suppression
 * - Rejection wire contract (`type_unsupported`, `unknown`)
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import {
  buildObjectTypeEvidence,
  isViewLikeObjectType,
  normalizeObjectType,
  objectTypeWhitelist
} from "../object-types";
import {
  readObjectTypeFromSidecar,
  recordObjectTypes,
  findObjectTypeInConnectionSidecar,
  shouldDegradeUnknownRatio,
  OBJECT_TYPES_SIDECAR_REL
} from "../object-types-sidecar";
import {
  classifyMysqlError,
  hasMysqlSchemaOrGlobalGrant,
  KTX_QUERY_DEADLINE_RE,
  probeObjectExistence,
  probeObjectsExistenceBatch
} from "../object-existence-probe";
import {
  countSqliteUserTables,
  readSqliteTables
} from "../sqlite-metadata";
import { readSchemaColumns } from "../schema-structure";
import { readMysqlTablesBatch } from "../schema-structure-batch";
import {
  computeReconciliation,
  diffTableLists,
  reconcileConnection,
  saveDiscoveryConfig,
  loadChangeEvents,
  writeSnapshotPair
} from "../live-table-discovery";
import { readSchemaTableRejection } from "../../shared/schema-table-rejection";
import type { ConnectionInfo } from "../model";
import type { SqlResult } from "../ktx";

function okSql(rows: unknown[][]): SqlResult {
  return {
    ok: true,
    exitCode: 0,
    stdout: "",
    stderr: "",
    latencyMs: 5,
    command: "ktx sql",
    args: [],
    json: { headers: [], rows }
  };
}

function errSql(stderr: string): SqlResult {
  return {
    ok: false,
    exitCode: 1,
    stdout: "",
    stderr,
    latencyMs: 5,
    command: "ktx sql",
    args: [],
    json: null
  };
}

describe("REQ-0293 — ObjectType model & whitelists (D1/D2)", () => {
  it("exposes single-source-of-truth whitelists for Tier-1 drivers", () => {
    expect(objectTypeWhitelist("mysql").sqlTableTypeIn).toBe("('BASE TABLE', 'VIEW')");
    expect(objectTypeWhitelist("postgres").pgRelkindIn).toBe("('r', 'p', 'v', 'm')");
    expect(objectTypeWhitelist("sqlserver").sqlTableTypeIn).toBe("('BASE TABLE', 'VIEW')");
    expect(objectTypeWhitelist("sqlite").sqliteTypeIn).toBe("('table', 'view')");
  });

  it("never folds unknown or unrecognized tokens into BASE TABLE", () => {
    expect(normalizeObjectType("r", "postgres")).toBe("BASE TABLE");
    expect(normalizeObjectType("p", "postgres")).toBe("BASE TABLE");
    expect(normalizeObjectType("v", "postgres")).toBe("VIEW");
    expect(normalizeObjectType("m", "postgres")).toBe("MATERIALIZED VIEW");
    expect(normalizeObjectType("f", "postgres")).toBe("UNKNOWN");
    expect(normalizeObjectType("virtual", "sqlite")).toBe("UNKNOWN");
    expect(normalizeObjectType("shadow", "sqlite")).toBe("UNKNOWN");
    expect(normalizeObjectType("SYSTEM_INTERNAL", "mysql")).toBe("UNKNOWN");
    expect(normalizeObjectType("", "mysql")).toBe("UNKNOWN");
    expect(normalizeObjectType(null)).toBe("UNKNOWN");
    expect(isViewLikeObjectType("VIEW")).toBe(true);
    expect(isViewLikeObjectType("MATERIALIZED VIEW")).toBe(true);
    expect(isViewLikeObjectType("BASE TABLE")).toBe(false);
    expect(isViewLikeObjectType("UNKNOWN")).toBe(false);
  });

  it("accepts type_unsupported and unknown in SchemaTableRejection wire contract", () => {
    expect(
      readSchemaTableRejection({ scope: "table", table: "fts_docs", reason: "type_unsupported" })
    ).toEqual({ scope: "table", table: "fts_docs", reason: "type_unsupported" });
    expect(
      readSchemaTableRejection({ scope: "table", table: "v_sales", reason: "unknown" })
    ).toEqual({ scope: "table", table: "v_sales", reason: "unknown" });
  });
});

describe("REQ-0293 — Real SQLite DB: BASE TABLE + VIEW + virtual table (SC-01/SC-02/SC-03)", () => {
  let tmpDir: string;
  let dbPath: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "req0293-sqlite-"));
    const dataDir = path.join(tmpDir, "data");
    await fs.mkdir(dataDir, { recursive: true });
    dbPath = path.join(dataDir, "sample.db");
    const db = new Database(dbPath);
    db.exec(`
      CREATE TABLE orders (id INTEGER PRIMARY KEY, region TEXT NOT NULL, amount REAL);
      INSERT INTO orders VALUES (1, 'SG', 100.5), (2, 'MY', 200.0);
      CREATE VIEW v_orders_sg AS SELECT id, region, amount FROM orders WHERE region = 'SG';
      CREATE VIRTUAL TABLE fts_notes USING fts5(title, body);
    `);
    db.close();
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("discovers BASE TABLE and VIEW while classifying virtual/shadow as UNKNOWN", () => {
    const db = new Database(dbPath, { readonly: true });
    try {
      const entries = readSqliteTables(db);
      const byName = new Map(entries.map((e) => [e.table, e]));
      expect(byName.get("orders")?.tableType).toBe("BASE TABLE");
      expect(byName.get("v_orders_sg")?.tableType).toBe("VIEW");
      expect(byName.get("fts_notes")?.tableType).toBe("UNKNOWN");
      expect(byName.get("fts_notes")?.objectTypeEvidence?.detail).toContain("sqlite:virtual");
      // countSqliteUserTables counts supported BASE TABLE + VIEW only
      expect(countSqliteUserTables(db)).toBe(2);
    } finally {
      db.close();
    }
  });

  it("reads columns for SQLite VIEW and rejects virtual table as type_unsupported", async () => {
    const conn: ConnectionInfo = {
      id: "sqlite_local",
      driver: "sqlite",
      database: "data/sample.db",
      schemas: ["main"],
      enabledTables: []
    };
    const read = await readSchemaColumns(tmpDir, "sqlite_local", "main", {
      readConnectionsImpl: async () => [conn],
      tables: ["orders", "v_orders_sg", "fts_notes"],
      mode: "per-table"
    });
    expect(read.status).toBe("ok");
    if (read.status !== "ok") return;
    expect(read.tables).toEqual(["orders", "v_orders_sg"]);
    expect(read.columns.filter((c) => c.table === "v_orders_sg").map((c) => c.column)).toEqual([
      "id",
      "region",
      "amount"
    ]);
    expect(read.rejections).toEqual([{ table: "fts_notes", reason: "type_unsupported" }]);
  });

  it("probes SQLite object existence accurately for tables, views, and missing objects", async () => {
    const conn: ConnectionInfo = {
      id: "sqlite_local",
      driver: "sqlite",
      database: "data/sample.db",
      schemas: ["main"],
      enabledTables: []
    };
    expect(await probeObjectExistence(tmpDir, conn, "main", "orders")).toEqual({ state: "exists" });
    expect(await probeObjectExistence(tmpDir, conn, "main", "v_orders_sg")).toEqual({ state: "exists" });
    expect(await probeObjectExistence(tmpDir, conn, "main", "no_such_view")).toEqual({ state: "missing" });
  });
});

describe("REQ-0293 — MySQL / PostgreSQL / MSSQL structure SQL & existence probes (SC-01..SC-05)", () => {
  it("PostgreSQL schema-wide read includes relkind ('r', 'p', 'v', 'm')", async () => {
    let capturedSql = "";
    const conn: ConnectionInfo = {
      id: "pg_main",
      driver: "postgres",
      wireProtocol: "postgres",
      schemas: ["public"],
      enabledTables: []
    };
    const read = await readSchemaColumns("/tmp", "pg_main", "public", {
      readConnectionsImpl: async () => [conn],
      mode: "schema-wide",
      runSqlImpl: async (_root, _id, sql) => {
        capturedSql = sql;
        return okSql([
          ["mv_daily_sales", "day", "date", "NO", "", ""],
          ["v_active_users", "user_id", "bigint", "NO", "", ""]
        ]);
      }
    });
    expect(capturedSql).toContain("c.relkind IN ('r', 'p', 'v', 'm')");
    expect(read.status).toBe("ok");
    if (read.status !== "ok") return;
    expect(read.columns.map((c) => c.table)).toEqual(["mv_daily_sales", "v_active_users"]);
  });

  it("MySQL batch structure read uses ('BASE TABLE', 'VIEW') whitelist", async () => {
    const seenSql: string[] = [];
    const batch = await readMysqlTablesBatch(
      async (sql) => {
        seenSql.push(sql);
        if (sql.includes("FROM information_schema.tables")) {
          return { rows: [["v_revenue"]], truncated: false };
        }
        return {
          rows: [["v_revenue", "region", "varchar", "YES", "", ""]],
          truncated: false
        };
      },
      "analytics",
      ["v_revenue"],
      { rowLimit: 1000, timeoutMs: 5000, now: () => 0 }
    );
    expect(seenSql[0]).toContain("table_type IN ('BASE TABLE', 'VIEW')");
    expect(batch.rejections).toEqual([]);
    expect(batch.columns).toHaveLength(1);
    expect(batch.columns[0]!.table).toBe("v_revenue");
  });

  it("MySQL error classifier and SHOW GRANTS parser prevent false missing on permissions or unexpanded roles", () => {
    expect(classifyMysqlError("ERROR 1142 (42000): SELECT command denied")).toBe("permission_denied");
    expect(classifyMysqlError("ERROR 1356 (HY000): View 'db.v' references invalid table(s)")).toBe("probe_error");
    expect(classifyMysqlError("ERROR 1146 (42S02): Table 'db.v' doesn't exist")).toBe("missing");
    expect(
      hasMysqlSchemaOrGlobalGrant(
        ["GRANT USAGE ON *.* TO `ro`@`%`", "GRANT SELECT ON `analytics`.* TO `ro`@`%`"],
        "analytics"
      )
    ).toBe(true);
    expect(
      hasMysqlSchemaOrGlobalGrant(
        ["GRANT USAGE ON *.* TO `ro`@`%`", "GRANT `bi_role`@`%` TO `ro`@`%`"],
        "analytics"
      )
    ).toBe(false);
  });

  it("MySQL probe returns unknown(permission_denied) when SHOW GRANTS fails or has no schema grant", async () => {
    const conn: ConnectionInfo = {
      id: "mysql_main",
      driver: "mysql",
      wireProtocol: "mysql",
      schemas: ["analytics"],
      enabledTables: []
    };
    const res = await probeObjectExistence("/tmp", conn, "analytics", "v_secret", {
      controlTable: "orders",
      runSqlImpl: async (_root, _id, sql) => {
        if (sql.includes("SHOW GRANTS")) {
          return okSql([["GRANT USAGE ON *.* TO `ro`@`%`"]]);
        }
        if (sql.includes("`orders`")) {
          return okSql([["orders", "CREATE TABLE orders (id INT)"]]);
        }
        return errSql("ERROR 1146 (42S02): Table 'analytics.v_secret' doesn't exist");
      }
    });
    expect(res).toEqual({ state: "unknown", reason: "permission_denied", detail: "mysql:object_or_role_grant_only" });
  });

  it("PostgreSQL probe returns exists for visible object and unknown when namespace not visible", async () => {
    const conn: ConnectionInfo = {
      id: "pg_main",
      driver: "postgres",
      wireProtocol: "postgres",
      schemas: ["finance"],
      enabledTables: []
    };
    const mvExists = await probeObjectExistence("/tmp", conn, "finance", "mv_pnl", {
      runSqlImpl: async () => okSql([[true, true, true, true]])
    });
    expect(mvExists).toEqual({ state: "exists" });

    const nsHidden = await probeObjectExistence("/tmp", conn, "finance", "v_hidden", {
      runSqlImpl: async () => okSql([[false, false, false, false]])
    });
    expect(nsHidden.state).toBe("unknown");
  });

  it("SQL Server probe requires schema VIEW DEFINITION before concluding missing", async () => {
    const conn: ConnectionInfo = {
      id: "mssql_main",
      driver: "sqlserver",
      wireProtocol: "sqlserver",
      schemas: ["dbo"],
      enabledTables: []
    };
    const noPerm = await probeObjectExistence("/tmp", conn, "dbo", "v_orders", {
      runSqlImpl: async () => okSql([[null, 0]])
    });
    expect(noPerm).toEqual({ state: "unknown", reason: "permission_denied" });

    const confirmedMissing = await probeObjectExistence("/tmp", conn, "dbo", "v_dropped", {
      runSqlImpl: async () => okSql([[null, 1]])
    });
    expect(confirmedMissing).toEqual({ state: "missing" });
  });

  it("recognizes the KTX canonical read-query deadline error (query exceeded Ns) as timeout on PG, MySQL and SQL Server probes", async () => {
    expect(KTX_QUERY_DEADLINE_RE.test("query exceeded 1s")).toBe(true);
    expect(KTX_QUERY_DEADLINE_RE.test("│  Using existing ktx daemon: http://127.0.0.1:44629\nquery exceeded 1s")).toBe(true);
    expect(KTX_QUERY_DEADLINE_RE.test("query exceeded 30s")).toBe(true);
    expect(KTX_QUERY_DEADLINE_RE.test("query exceeded")).toBe(false);
    expect(KTX_QUERY_DEADLINE_RE.test("Command failed: ktx sql -c pg_main --json --max-rows 50 SELECT 1")).toBe(false);

    // MySQL classifier: KTX maps errno 3024 to the canonical message, raw 57014-style text never reaches the probe.
    expect(classifyMysqlError("query exceeded 1s")).toBe("timeout");
    expect(classifyMysqlError("│  Using existing ktx daemon: http://127.0.0.1:44629\nquery exceeded 1s")).toBe("timeout");

    const pgConn: ConnectionInfo = {
      id: "pg_main",
      driver: "postgres",
      wireProtocol: "postgres",
      schemas: ["dataforai"],
      enabledTables: []
    };
    const pgTimeout = await probeObjectExistence("/tmp", pgConn, "dataforai", "superstore_orders", {
      runSqlImpl: async () => errSql("│  Using existing ktx daemon: http://127.0.0.1:44629\nquery exceeded 1s")
    });
    expect(pgTimeout).toEqual({ state: "unknown", reason: "timeout" });

    // PG raw statement timeout text stays classified as timeout; unrelated failures stay probe_error.
    const pgRawTimeout = await probeObjectExistence("/tmp", pgConn, "dataforai", "superstore_orders", {
      runSqlImpl: async () => errSql("ERROR: canceling statement due to statement timeout")
    });
    expect(pgRawTimeout).toEqual({ state: "unknown", reason: "timeout" });
    const pgOtherError = await probeObjectExistence("/tmp", pgConn, "dataforai", "superstore_orders", {
      runSqlImpl: async () => errSql("Command failed: ktx sql -c pg_main --json")
    });
    expect(pgOtherError).toEqual({ state: "unknown", reason: "probe_error" });

    const mssqlConn: ConnectionInfo = {
      id: "mssql_main",
      driver: "sqlserver",
      wireProtocol: "sqlserver",
      schemas: ["dbo"],
      enabledTables: []
    };
    const mssqlTimeout = await probeObjectExistence("/tmp", mssqlConn, "dbo", "v_orders", {
      runSqlImpl: async () => errSql("query exceeded 1s")
    });
    expect(mssqlTimeout).toEqual({ state: "unknown", reason: "timeout" });
  });

  it("batch probe enforces 50-object cap and marks excess as unknown(truncated)", async () => {
    const conn: ConnectionInfo = {
      id: "pg_main",
      driver: "postgres",
      wireProtocol: "postgres",
      schemas: ["public"],
      enabledTables: []
    };
    const tables = Array.from({ length: 55 }, (_, i) => `v_${i}`);
    let calls = 0;
    const results = await probeObjectsExistenceBatch("/tmp", conn, "public", tables, {
      runSqlImpl: async () => {
        calls += 1;
        return okSql([[true, true, false, false]]);
      }
    });
    expect(calls).toBe(50);
    expect(results.get("v_0")).toEqual({ state: "missing" });
    expect(results.get("v_50")).toEqual({ state: "unknown", reason: "truncated" });
    expect(results.get("v_54")).toEqual({ state: "unknown", reason: "truncated" });
  });
});

describe("REQ-0293 — Sidecar `.ktx-ui/object-types.json` & observability (D5/D11)", () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "req0293-sidecar-"));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("records atomically, discards stale generation, handles TTL expiry and JSON corruption", async () => {
    const t0 = Date.parse("2026-12-21T00:00:00Z");
    const ev = buildObjectTypeEvidence("catalog", "high", new Date(t0).toISOString(), "pg:relkind=m");
    const w1 = await recordObjectTypes(
      tmpDir,
      "pg_main",
      "public",
      [{ table: "mv_sales", objectType: "MATERIALIZED VIEW", evidence: ev }],
      2,
      { now: () => t0 }
    );
    expect(w1).toEqual({ written: true, discardedAsStale: false });

    // Stale generation write (1 < 2) must be discarded
    const wStale = await recordObjectTypes(
      tmpDir,
      "pg_main",
      "public",
      [{ table: "mv_sales", objectType: "BASE TABLE", evidence: ev }],
      1,
      { now: () => t0 + 1000 }
    );
    expect(wStale).toEqual({ written: false, discardedAsStale: true });

    // Fresh lookup
    const fresh = await readObjectTypeFromSidecar(tmpDir, "pg_main", "public", "mv_sales", {
      expectedGeneration: 2,
      now: () => t0 + 1000
    });
    expect(fresh.objectType).toBe("MATERIALIZED VIEW");
    expect(fresh.stale).toBe(false);

    // Cross-schema helper
    expect(await findObjectTypeInConnectionSidecar(tmpDir, "pg_main", "mv_sales", { now: () => t0 + 1000 })).toBe(
      "MATERIALIZED VIEW"
    );

    // Expired (>24h) returns UNKNOWN, never BASE TABLE
    const expired = await readObjectTypeFromSidecar(tmpDir, "pg_main", "public", "mv_sales", {
      now: () => t0 + 25 * 60 * 60 * 1000
    });
    expect(expired.objectType).toBe("UNKNOWN");
    expect(expired.stale).toBe(true);

    // Corrupted JSON degrades to UNKNOWN without throwing
    await fs.writeFile(path.join(tmpDir, OBJECT_TYPES_SIDECAR_REL), "{not valid json", "utf8");
    const corrupted = await readObjectTypeFromSidecar(tmpDir, "pg_main", "public", "mv_sales", {
      now: () => t0 + 1000
    });
    expect(corrupted.objectType).toBe("UNKNOWN");
    expect(corrupted.corrupted).toBe(true);
  });

  it("triggers unknown ratio degradation only after 3 consecutive >20% windows", () => {
    expect(
      shouldDegradeUnknownRatio([
        { totalObjects: 10, unknownNonPermissionObjects: 3 },
        { totalObjects: 10, unknownNonPermissionObjects: 3 }
      ])
    ).toBe(false);
    expect(
      shouldDegradeUnknownRatio([
        { totalObjects: 10, unknownNonPermissionObjects: 3 },
        { totalObjects: 10, unknownNonPermissionObjects: 1 },
        { totalObjects: 10, unknownNonPermissionObjects: 3 }
      ])
    ).toBe(false);
    expect(
      shouldDegradeUnknownRatio([
        { totalObjects: 10, unknownNonPermissionObjects: 3 },
        { totalObjects: 10, unknownNonPermissionObjects: 4 },
        { totalObjects: 10, unknownNonPermissionObjects: 3 }
      ])
    ).toBe(true);
  });
});

describe("REQ-0293 — Three-state diff, reconciliation & reconciler unknown suppression (SC-05)", () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "req0293-reconcile-"));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("keeps unknown objects out of missing and notInLibrary", () => {
    const diff = diffTableLists(
      "public",
      [
        { table: "v_kept", tableType: "VIEW", columnCount: 3 },
        { table: "v_denied", tableType: "VIEW", columnCount: 4 },
        { table: "v_dropped", tableType: "VIEW", columnCount: 2 }
      ],
      [{ table: "v_kept", tableType: "VIEW", columnCount: 3 }],
      {
        confirmedStates: new Map([
          ["v_denied", "unknown"],
          ["v_dropped", "missing"]
        ])
      }
    );
    expect(diff.missing).toEqual(["public.v_dropped"]);
    expect(diff.unknown).toEqual(["public.v_denied"]);

    const rec = computeReconciliation(
      "public",
      ["public.v_kept"],
      ["public.v_kept", "public.v_denied", "public.v_dropped"],
      ["public.v_kept", "public.v_denied"],
      {
        confirmedStates: new Map([
          ["v_denied", { state: "unknown", reason: "permission_denied" }],
          ["v_dropped", { state: "missing" }]
        ])
      }
    );
    expect(rec.notInLibrary).toEqual(["public.v_dropped"]);
    expect(rec.unknownObjects).toEqual([{ table: "public.v_denied", reason: "permission_denied" }]);
  });

  it("reconcileConnection never emits missing change event when existence probe returns unknown", async () => {
    const conn: ConnectionInfo = {
      id: "pg_main",
      driver: "postgres",
      wireProtocol: "postgres",
      schemas: ["public"],
      enabledTables: []
    };
    await saveDiscoveryConfig(tmpDir, {
      connectionId: "pg_main",
      enabled: true,
      intervalMs: 3_600_000,
      generation: 1,
      revision: 1,
      schemas: {}
    });
    await writeSnapshotPair(tmpDir, "pg_main", "public", {
      connectionId: "pg_main",
      schema: "public",
      generation: 1,
      provider: "ktx_sql",
      fetchedAt: "2026-12-21T00:00:00.000Z",
      tables: [
        { table: "orders", tableType: "BASE TABLE", columnCount: 5 },
        { table: "v_secret", tableType: "VIEW", columnCount: 3 },
        { table: "v_gone", tableType: "VIEW", columnCount: 2 }
      ]
    });

    await reconcileConnection(tmpDir, "pg_main", {
      readConnectionsImpl: async () => [conn],
      currentGeneration: () => 1,
      readTables: async () => ({
        status: "ok",
        fetchedAt: "2026-12-21T01:00:00.000Z",
        tables: [{ table: "orders", tableType: "BASE TABLE", columnCount: 5 }],
        provider: "ktx_sql"
      }),
      probeExistence: async () =>
        new Map([
          ["v_secret", { state: "unknown", reason: "permission_denied" }],
          ["v_gone", { state: "missing" }]
        ])
    });

    const events = (await loadChangeEvents(tmpDir)).pg_main ?? [];
    expect(events).toHaveLength(1);
    expect(events[0]!.kind).toBe("missing");
    expect(events[0]!.tables).toEqual(["public.v_gone"]);
  });
});
