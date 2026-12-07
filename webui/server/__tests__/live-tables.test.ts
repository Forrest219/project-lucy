import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SqlResult } from "../ktx";
import { CATALOG_TABLE_NAME_LIMIT } from "../catalog-database";
import {
  classifyLiveTableFailure,
  clearLiveTablesCache,
  createSqlLiveTableProvider,
  liveTablesTtlMs,
  peekLiveTablesCache,
  readLiveTables,
  TABLE_LIST_MAX_ROWS
} from "../live-tables";
import { liveTableProbeFailureReason } from "../admin/live-discovery";
import { liveTableProbeScheduler } from "../live-table-queue";
import {
  ProbeGenerationInvalidatedError,
  ProbeQueueFullError,
  ProbeQueueTimeoutError
} from "../background-probes";
import { buildServer } from "../index";

/**
 * Spec 190 §7.1 / SC-1 ~ SC-10, SC-27, SC-28 — the Schema-level live table
 * list. The database boundary is the KTX CLI, so the suite mocks `runSql` and
 * drives a real temporary project root.
 */

const runSqlMock = vi.fn();

vi.mock("../ktx", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../ktx")>();
  return { ...actual, runSql: (...args: unknown[]) => runSqlMock(...args) };
});

const KTX_YAML = `connections:
  warehouse:
    driver: mysql
    engine: mysql
    wire_protocol: mysql
    schemas:
      - fin
    enabled_tables:
      - fin.ledger
`;

let projectRoot: string;
const previousEnv: Record<string, string | undefined> = {
  KTX_PROJECT_ROOT: process.env.KTX_PROJECT_ROOT,
  LUCY_CONTENT_ROOT: process.env.LUCY_CONTENT_ROOT
};

function okSql(rows: unknown[]): SqlResult {
  return {
    ok: true,
    exitCode: 0,
    stdout: JSON.stringify({ rows }),
    stderr: "",
    latencyMs: 9,
    command: "ktx sql ...",
    args: [],
    json: { rows }
  };
}

function failSql(stderr: string, exitCode = 1): SqlResult {
  return {
    ok: false,
    exitCode,
    stdout: "",
    stderr,
    latencyMs: 5,
    command: "ktx sql ...",
    args: [],
    json: null
  };
}

beforeEach(async () => {
  runSqlMock.mockReset();
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "ktx-spec-190-lt-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), KTX_YAML, "utf8");
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  clearLiveTablesCache();
  liveTableProbeScheduler.resetForTests();
});

afterEach(async () => {
  for (const [key, value] of Object.entries(previousEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  clearLiveTablesCache();
  liveTableProbeScheduler.resetForTests();
  if (projectRoot) await rm(projectRoot, { recursive: true, force: true });
  projectRoot = "";
});

describe("Spec 190 — live table provider", () => {
  it("SC-3/SC-4: reports an unusable protocol instead of guessing", async () => {
    const unknown = await createSqlLiveTableProvider({
      readConnectionsImpl: async () => [
        { id: "c1", driver: "unknown", schemas: [], enabledTables: [] }
      ]
    }).listTables({ projectRoot, connectionId: "c1", schema: "fin", generation: 0 });
    expect(unknown.status).toBe("error");
    expect(unknown.reason).toBe("PROTOCOL_UNSUPPORTED");

    const oracle = await createSqlLiveTableProvider({
      readConnectionsImpl: async () => [
        { id: "c1", driver: "oracle", wireProtocol: "oracle", schemas: [], enabledTables: [] }
      ]
    }).listTables({ projectRoot, connectionId: "c1", schema: "fin", generation: 0 });
    expect(oracle.status).toBe("error");
    expect(oracle.reason).toBe("TABLE_LIST_UNSUPPORTED");
    expect(runSqlMock).not.toHaveBeenCalled();
  });

  it("REQ-0196 SC-04: lists SQL Server BASE TABLE and VIEW and distinguishes empty schema from SCHEMA_NOT_FOUND via sys.schemas", async () => {
    const provider = createSqlLiveTableProvider({
      readConnectionsImpl: async () => [
        { id: "sql-dw", driver: "sqlserver", wireProtocol: "sqlserver", schemas: ["dbo"], enabledTables: [] }
      ]
    });

    // 1. Lists BASE TABLE + VIEW with safe literal schema and zero parameter markers
    runSqlMock.mockResolvedValueOnce(
      okSql([
        ["orders", "BASE TABLE", ""],
        ["v_orders", "VIEW", ""]
      ])
    );
    const listed = await provider.listTables({
      projectRoot,
      connectionId: "sql-dw",
      schema: "dbo",
      generation: 0
    });
    expect(listed.status).toBe("ok");
    expect(listed.wireProtocol).toBe("sqlserver");
    expect(listed.tables).toEqual([
      { table: "orders", tableType: "BASE TABLE", columnCount: 0 },
      { table: "v_orders", tableType: "VIEW", columnCount: 0 }
    ]);
    const listSql = String(runSqlMock.mock.calls[0]?.[2] ?? "");
    expect(listSql).toContain("INFORMATION_SCHEMA.TABLES");
    expect(listSql).toContain("'dbo'");
    expect(listSql).toContain("'BASE TABLE'");
    expect(listSql).toContain("'VIEW'");
    expect(listSql).toContain("AS table_comment");
    expect(listSql).not.toContain("@");
    expect(listSql).not.toMatch(/\bORDER BY\b/i);

    // 2. Empty existing schema -> secondary sys.schemas returns [[1]] -> status ok, tables []
    runSqlMock.mockResolvedValueOnce(okSql([]));
    runSqlMock.mockResolvedValueOnce(okSql([[1]]));
    const emptyExisting = await provider.listTables({
      projectRoot,
      connectionId: "sql-dw",
      schema: "empty_schema",
      generation: 0
    });
    expect(emptyExisting.status).toBe("ok");
    expect(emptyExisting.tables).toEqual([]);
    const existsSql = String(runSqlMock.mock.calls[2]?.[2] ?? "");
    expect(existsSql).toContain("sys.schemas");
    expect(existsSql).toContain("AS schema_exists");

    // 3. Non-existent schema -> secondary sys.schemas returns [] -> SCHEMA_NOT_FOUND
    runSqlMock.mockResolvedValueOnce(okSql([]));
    runSqlMock.mockResolvedValueOnce(okSql([]));
    const missingSchema = await provider.listTables({
      projectRoot,
      connectionId: "sql-dw",
      schema: "no_such_schema",
      generation: 0
    });
    expect(missingSchema.status).toBe("error");
    expect(missingSchema.reason).toBe("SCHEMA_NOT_FOUND");
    expect(missingSchema.wireProtocol).toBe("sqlserver");

    // 4. System schemas (sys / INFORMATION_SCHEMA / guest) -> SCHEMA_NOT_FOUND without query
    const callsBeforeSys = runSqlMock.mock.calls.length;
    for (const sysSchema of ["sys", "INFORMATION_SCHEMA", "guest"]) {
      const sysRes = await provider.listTables({
        projectRoot,
        connectionId: "sql-dw",
        schema: sysSchema,
        generation: 0
      });
      expect(sysRes.status).toBe("error");
      expect(sysRes.reason).toBe("SCHEMA_NOT_FOUND");
    }
    expect(runSqlMock.mock.calls.length).toBe(callsBeforeSys);
  });

  it("lists table names without reading columns", async () => {
    runSqlMock.mockResolvedValue(
      okSql([
        ["ledger", "BASE TABLE", "总账"],
        ["orders", "BASE TABLE", ""]
      ])
    );
    const provider = createSqlLiveTableProvider();
    const result = await provider.listTables({
      projectRoot,
      connectionId: "warehouse",
      schema: "fin",
      generation: 0
    });
    expect(result.status).toBe("ok");
    expect(result.tables).toEqual([
      { table: "ledger", tableType: "BASE TABLE", columnCount: 0, tableComment: "总账" },
      { table: "orders", tableType: "BASE TABLE", columnCount: 0 }
    ]);
    const sql = String(runSqlMock.mock.calls[0]?.[2] ?? "");
    expect(sql).toContain("information_schema.tables");
    expect(sql).toContain("'fin'");
    expect(sql).not.toContain("GROUP BY");
  });

  it("SC-5: a full page fails instead of returning a truncated list", async () => {
    const rows = Array.from({ length: TABLE_LIST_MAX_ROWS }, (_unused, index) => [
      `t${index}`,
      "BASE TABLE",
      "",
      1
    ]);
    runSqlMock.mockResolvedValue(okSql(rows));
    const result = await createSqlLiveTableProvider().listTables({
      projectRoot,
      connectionId: "warehouse",
      schema: "fin",
      generation: 0
    });
    expect(result.status).toBe("error");
    expect(result.reason).toBe("TABLE_LIST_TOO_LARGE");
    expect(result.tables).toEqual([]);
  });

  it("SC-5: a full page with a malformed row still fails", async () => {
    // The page is complete — the answer may be truncated — but one of its rows
    // is malformed and therefore dropped while parsing. The ceiling is measured
    // on the raw row count, so the truncated page must not slip through as a
    // short but "complete" list.
    const rows = Array.from({ length: TABLE_LIST_MAX_ROWS }, (_unused, index) => [
      `t${index}`,
      "BASE TABLE",
      "",
      1
    ]);
    rows[0] = ["", "BASE TABLE", "", 1];
    runSqlMock.mockResolvedValue(okSql(rows));
    const result = await createSqlLiveTableProvider().listTables({
      projectRoot,
      connectionId: "warehouse",
      schema: "fin",
      generation: 0
    });
    expect(result.status).toBe("error");
    expect(result.reason).toBe("TABLE_LIST_TOO_LARGE");
    expect(result.tables).toEqual([]);
  });
});

describe("Spec 190 — failure classification", () => {
  const cases: Array<[string, string]> = [
    ["ERROR 1045 (28000): Access denied for user 'u'@'h' (using password: YES)", "AUTH_FAILED"],
    ["FATAL: password authentication failed for user \"u\"", "AUTH_FAILED"],
    ["ERROR 2003 (HY000): Can't connect to MySQL server on 'h' (111)", "CONNECTION_FAILED"],
    ["ERROR 1049 (42000): Unknown database 'fin'", "SCHEMA_NOT_FOUND"],
    ['ERROR: schema "fin" does not exist', "SCHEMA_NOT_FOUND"],
    ["ERROR: permission denied for schema fin", "SCHEMA_NOT_VISIBLE"],
    ["ERROR: must be owner of schema fin", "SCHEMA_NOT_VISIBLE"],
    ["ktx CLI was not found in PATH", "PROVIDER_UNAVAILABLE"],
    ["syntax error near 'SELECT'", "QUERY_FAILED"]
  ];

  it.each(cases)("classifies %s", (stderr, expected) => {
    expect(classifyLiveTableFailure({ exitCode: 1, stdout: "", stderr })).toBe(expected);
  });

  it("SC-10: keeps an undecidable error conservative instead of claiming a deletion", () => {
    // The database does not say the Schema is missing — it must not be reported
    // as `SCHEMA_NOT_FOUND`.
    expect(
      classifyLiveTableFailure({
        exitCode: 1,
        stdout: "",
        stderr: "ERROR: something went wrong"
      })
    ).toBe("QUERY_FAILED");
  });

  it("separates a credential failure from a privilege failure on one database", () => {
    // MySQL 1045: the credentials are wrong.
    expect(
      classifyLiveTableFailure({
        exitCode: 1,
        stdout: "",
        stderr: "ERROR 1045 (28000): Access denied for user 'u'@'h' (using password: YES)"
      })
    ).toBe("AUTH_FAILED");
    // MySQL 1044: the credentials work, the account may not see this database.
    expect(
      classifyLiveTableFailure({
        exitCode: 1,
        stdout: "",
        stderr: "ERROR 1044 (42000): Access denied for user 'u'@'h' to database 'fin'"
      })
    ).toBe("SCHEMA_NOT_VISIBLE");
  });
});

describe("Spec 190 — cache and generation", () => {
  it("SC-8: a repeated manual read of the same generation is served from the cache", async () => {
    runSqlMock.mockResolvedValue(okSql([["ledger", "BASE TABLE", "", 6]]));
    const first = await readLiveTables(projectRoot, "warehouse", "fin", { purpose: "manual" });
    expect(first.cached).toBe(false);
    expect(runSqlMock).toHaveBeenCalledTimes(1);

    const second = await readLiveTables(projectRoot, "warehouse", "fin", { purpose: "manual" });
    expect(second.cached).toBe(true);
    expect(runSqlMock).toHaveBeenCalledTimes(1);
  });

  it("SC-28: the automatic purpose never rides on the manual cache", async () => {
    runSqlMock.mockResolvedValue(okSql([["ledger", "BASE TABLE", "", 6]]));
    await readLiveTables(projectRoot, "warehouse", "fin", { purpose: "manual" });
    expect(runSqlMock).toHaveBeenCalledTimes(1);

    const automatic = await readLiveTables(projectRoot, "warehouse", "fin", {
      purpose: "automatic",
      intervalMs: 300_000
    });
    expect(automatic.cached).toBe(false);
    expect(runSqlMock).toHaveBeenCalledTimes(2);
  });

  it("SC-9: a result of an older generation is neither returned nor cached", async () => {
    runSqlMock.mockResolvedValue(okSql([["ledger", "BASE TABLE", "", 6]]));
    let generation = 3;
    const stale = await readLiveTables(
      projectRoot,
      "warehouse",
      "fin",
      { refresh: true, purpose: "manual" },
      { currentGeneration: () => generation }
    );
    expect(stale.status).toBe("ok");

    generation = 4;
    expect(peekLiveTablesCache(projectRoot, "warehouse", "fin", 4, "manual")).toBeNull();
    const fresh = await readLiveTables(
      projectRoot,
      "warehouse",
      "fin",
      { purpose: "manual" },
      { currentGeneration: () => generation }
    );
    expect(fresh.cached).toBe(false);
    expect(runSqlMock).toHaveBeenCalledTimes(2);
  });

  it("keeps the automatic TTL at the polling interval", () => {
    expect(liveTablesTtlMs("automatic", 300_000)).toBe(300_000);
    expect(liveTablesTtlMs("manual")).toBe(10 * 60 * 1000);
  });
});

describe("Spec 190 — GET /api/connections/:connId/live-tables", () => {
  it("SC-1: rejects a missing or illegal schema before touching the database", async () => {
    const app = buildServer();
    await app.ready();
    const missing = await request(app.server)
      .get("/api/connections/warehouse/live-tables")
      .expect(400);
    expect(missing.body.error.code).toBe("BAD_REQUEST");

    const illegal = await request(app.server)
      .get("/api/connections/warehouse/live-tables")
      .query({ schema: "fin; DROP TABLE x" })
      .expect(400);
    expect(illegal.body.error.code).toBe("BAD_REQUEST");
    expect(runSqlMock).not.toHaveBeenCalled();
    await app.close();
  });

  it("SC-2: answers 404 for an unknown connection", async () => {
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .get("/api/connections/ghost/live-tables")
      .query({ schema: "fin" })
      .expect(404);
    expect(res.body.error.code).toBe("CONNECTION_NOT_FOUND");
    await app.close();
  });

  it("returns the table list and reuses the cache on the second read", async () => {
    runSqlMock.mockResolvedValue(okSql([["ledger", "BASE TABLE", "", 6]]));
    const app = buildServer();
    await app.ready();
    const first = await request(app.server)
      .get("/api/connections/warehouse/live-tables")
      .query({ schema: "fin" })
      .expect(200);
    expect(first.body.data.status).toBe("ok");
    expect(first.body.data.tables).toHaveLength(1);
    expect(first.body.data.cached).toBe(false);

    const second = await request(app.server)
      .get("/api/connections/warehouse/live-tables")
      .query({ schema: "fin" })
      .expect(200);
    expect(second.body.data.cached).toBe(true);
    expect(runSqlMock).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it("SC-6: a full probe queue answers with a reason instead of a 500", async () => {
    const app = buildServer();
    await app.ready();
    // Fill the dedicated queue so the next submission is refused.
    const blockers = Array.from({ length: 32 }, (_unused, index) =>
      liveTableProbeScheduler.submit({
        key: `blocker-${index}`,
        generation: 0,
        purpose: "automatic",
        run: () => new Promise(() => undefined)
      })
    );
    blockers.forEach((promise) => promise.catch(() => undefined));
    await new Promise((resolve) => setTimeout(resolve, 5));

    const res = await request(app.server)
      .get("/api/connections/warehouse/live-tables")
      .query({ schema: "fin" })
      .expect(200);
    expect(res.body.data.status).toBe("error");
    expect(res.body.data.reason).toBe("PROBE_QUEUE_FULL");
    await app.close();
  });
});

describe("Spec 190 — probe failure mapping", () => {
  it("SC-7: maps every scheduler failure onto its own reason", () => {
    expect(liveTableProbeFailureReason(new ProbeQueueFullError())).toBe("PROBE_QUEUE_FULL");
    expect(liveTableProbeFailureReason(new ProbeQueueTimeoutError())).toBe("PROBE_QUEUE_TIMEOUT");
    expect(liveTableProbeFailureReason(new ProbeGenerationInvalidatedError())).toBe(
      "GENERATION_INVALIDATED"
    );
    expect(liveTableProbeFailureReason(new Error("other"))).toBeNull();
  });

  it("reports a queue deadline as PROBE_QUEUE_TIMEOUT, not as a full queue", async () => {
    const { createLiveTableProbeScheduler } = await import("../live-table-queue");
    const scheduler = createLiveTableProbeScheduler({
      concurrency: 1,
      maxQueued: 4,
      queueTimeoutMs: 20
    });
    const blocker = scheduler.submit({
      key: "blocker",
      generation: 0,
      purpose: "automatic",
      run: () => new Promise(() => undefined)
    });
    blocker.catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 5));

    await expect(
      scheduler.submit({
        key: "waiting",
        generation: 0,
        purpose: "automatic",
        run: async () => "x"
      })
    ).rejects.toBeInstanceOf(ProbeQueueTimeoutError);
    scheduler.resetForTests();
  });
});

describe("REQ-0166 — cold-read performance", () => {
  const NOW = Date.parse("2026-12-02T10:00:00Z");
  const snapshotAt = (offsetMs: number) => ({
    connectionId: "warehouse",
    schema: "fin",
    generation: 0,
    provider: "ktx_sql" as const,
    fetchedAt: new Date(NOW - offsetMs).toISOString(),
    tables: [{ table: "snap_t", tableType: "BASE TABLE" as const, columnCount: 0 }]
  });
  const nameRows = [["ledger", "BASE TABLE", "总账"]];

  function fakeChannel(rows: unknown[][] = nameRows) {
    const close = vi.fn();
    const run = vi.fn(async () => ({ rows, truncated: false }));
    const open = vi.fn(async () => ({ run, close }));
    return { open, run, close };
  }

  it("SC-01: manual non-refresh serves a fresh successful snapshot without any database call", async () => {
    const ch = fakeChannel();
    const loadSnapshot = vi.fn(async () => snapshotAt(60_000));
    const res = await readLiveTables(projectRoot, "warehouse", "fin", { purpose: "manual" }, {
      now: () => NOW,
      loadSnapshot,
      openMetadataChannelImpl: ch.open as never
    });
    expect(res.servedFrom).toBe("snapshot");
    expect(res.cached).toBe(true);
    expect(res.tables.map((t) => t.table)).toEqual(["snap_t"]);
    expect(ch.open).not.toHaveBeenCalled();
    expect(runSqlMock).not.toHaveBeenCalled();
  });

  it("SC-02: order is memory cache, then snapshot, then live", async () => {
    const ch = fakeChannel();
    const loadSnapshot = vi.fn(async () => null);
    const deps = { now: () => NOW, loadSnapshot, openMetadataChannelImpl: ch.open as never };
    const live = await readLiveTables(projectRoot, "warehouse", "fin", { purpose: "manual" }, deps);
    expect(live.servedFrom).toBe("live");
    expect(loadSnapshot).toHaveBeenCalledTimes(1);

    loadSnapshot.mockClear();
    const mem = await readLiveTables(projectRoot, "warehouse", "fin", { purpose: "manual" }, {
      ...deps,
      loadSnapshot: vi.fn(async () => snapshotAt(1000))
    });
    expect(mem.servedFrom).toBe("memory_cache");
    expect(ch.open).toHaveBeenCalledTimes(1);
  });

  it("SC-04: refresh skips memory cache and snapshot", async () => {
    const ch = fakeChannel();
    const loadSnapshot = vi.fn(async () => snapshotAt(1000));
    const res = await readLiveTables(projectRoot, "warehouse", "fin", { purpose: "manual", refresh: true }, {
      now: () => NOW,
      loadSnapshot,
      openMetadataChannelImpl: ch.open as never
    });
    expect(loadSnapshot).not.toHaveBeenCalled();
    expect(res.servedFrom).toBe("live");
    expect(res.tables.map((t) => t.table)).toEqual(["ledger"]);
  });

  it("expired snapshots are not served; a snapshot just inside the TTL is", async () => {
    const ch = fakeChannel();
    const expired = await readLiveTables(projectRoot, "warehouse", "fin", { purpose: "manual" }, {
      now: () => NOW,
      loadSnapshot: async () => snapshotAt(10 * 60 * 1000 + 1),
      openMetadataChannelImpl: ch.open as never
    });
    expect(expired.servedFrom).toBe("live");
    clearLiveTablesCache();
    const inside = await readLiveTables(projectRoot, "warehouse", "fin", { purpose: "manual" }, {
      now: () => NOW,
      loadSnapshot: async () => snapshotAt(10 * 60 * 1000),
      openMetadataChannelImpl: ch.open as never
    });
    expect(inside.servedFrom).toBe("snapshot");
  });

  it("SC-05: a failed-round snapshot never exists for the loader, so a null loader goes live", async () => {
    const ch = fakeChannel();
    const res = await readLiveTables(projectRoot, "warehouse", "fin", { purpose: "manual" }, {
      now: () => NOW,
      loadSnapshot: async () => null,
      openMetadataChannelImpl: ch.open as never
    });
    expect(res.servedFrom).toBe("live");
  });

  it("SC-03: manual MySQL cold read uses the metadata channel with 0 ktx sql and releases it", async () => {
    const ch = fakeChannel();
    const res = await readLiveTables(projectRoot, "warehouse", "fin", { purpose: "manual", refresh: true }, {
      openMetadataChannelImpl: ch.open as never
    });
    expect(res.status).toBe("ok");
    expect(runSqlMock).not.toHaveBeenCalled();
    expect(ch.close).toHaveBeenCalledTimes(1);
    const sql = String((ch.run.mock.calls[0] as unknown[])[0]);
    expect(sql).toContain("information_schema.tables");
  });

  it("SC-03: channel unavailable falls back to ktx sql and still releases", async () => {
    const close = vi.fn();
    const open = vi.fn(async () => ({
      run: async () => {
        throw new Error("boom");
      },
      close
    }));
    runSqlMock.mockResolvedValue(okSql([["ledger", "BASE TABLE", ""]]));
    const res = await readLiveTables(projectRoot, "warehouse", "fin", { purpose: "manual", refresh: true }, {
      openMetadataChannelImpl: open as never
    });
    expect(res.status).toBe("ok");
    expect(runSqlMock).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);

    const openFail = vi.fn(async () => {
      throw new Error("unavailable");
    });
    const res2 = await readLiveTables(projectRoot, "warehouse", "fin", { purpose: "manual", refresh: true }, {
      openMetadataChannelImpl: openFail as never
    });
    expect(res2.status).toBe("ok");
    expect(runSqlMock).toHaveBeenCalledTimes(2);
  });

  it("SC-05 / BTO-02: lists 12000 tables over the direct metadata channel past the ktx 10k cap", async () => {
    const rows = Array.from({ length: 12_000 }, (_u, i) => [`t_${String(i + 1).padStart(5, "0")}`, "BASE TABLE", ""]);
    const ch = fakeChannel(rows);
    const res = await readLiveTables(projectRoot, "warehouse", "fin", { purpose: "manual", refresh: true }, {
      openMetadataChannelImpl: ch.open as never
    });
    expect(res.status).toBe("ok");
    expect(res.readChannel).toBe("metadata");
    expect(res.tables).toHaveLength(12_000);
    expect(ch.close).toHaveBeenCalledTimes(1);
    expect(runSqlMock).not.toHaveBeenCalled();
  });

  it("SC-05: a truncated or full page over the channel fails closed with TABLE_LIST_TOO_LARGE", async () => {
    const open = vi.fn(async () => ({
      run: async () => ({
        rows: Array.from({ length: TABLE_LIST_MAX_ROWS }, (_u, i) => [`t${i}`, "BASE TABLE", ""]),
        truncated: true
      }),
      close: vi.fn()
    }));
    const res = await readLiveTables(projectRoot, "warehouse", "fin", { purpose: "manual", refresh: true }, {
      openMetadataChannelImpl: open as never
    });
    expect(res.status).toBe("error");
    expect(res.reason).toBe("TABLE_LIST_TOO_LARGE");
    expect(res.tables).toEqual([]);

    const ceilingRows = Array.from({ length: CATALOG_TABLE_NAME_LIMIT }, (_u, i) => [`c${i}`, "BASE TABLE", ""]);
    const ch = fakeChannel(ceilingRows);
    const ceilingRes = await readLiveTables(projectRoot, "warehouse", "fin", { purpose: "manual", refresh: true }, {
      openMetadataChannelImpl: ch.open as never
    });
    expect(ceilingRes.status).toBe("error");
    expect(ceilingRes.reason).toBe("TABLE_LIST_TOO_LARGE");
    expect(ceilingRes.tables).toEqual([]);
    expect(ch.close).toHaveBeenCalledTimes(1);
  });

  it("SC-05: automatic reads use ktx sql only, ignore the snapshot and the manual cache", async () => {
    const ch = fakeChannel();
    runSqlMock.mockResolvedValue(okSql([["ledger", "BASE TABLE", ""]]));
    const loadSnapshot = vi.fn(async () => snapshotAt(1000));
    const deps = { now: () => NOW, loadSnapshot, openMetadataChannelImpl: ch.open as never };
    await readLiveTables(projectRoot, "warehouse", "fin", { purpose: "manual", refresh: true }, deps);
    loadSnapshot.mockClear();
    ch.open.mockClear();
    const auto = await readLiveTables(
      projectRoot,
      "warehouse",
      "fin",
      { purpose: "automatic", refresh: true, intervalMs: 300_000 },
      deps
    );
    expect(auto.status).toBe("ok");
    expect(ch.open).not.toHaveBeenCalled();
    expect(loadSnapshot).not.toHaveBeenCalled();
    expect(runSqlMock).toHaveBeenCalledTimes(1);
  });

  it("GET live-tables: warm snapshot is served without entering the probe queue or querying", async () => {
    const { writeSnapshotPair } = await import("../live-table-discovery");
    await writeSnapshotPair(projectRoot, "warehouse", "fin", {
      ...snapshotAt(0),
      fetchedAt: new Date().toISOString()
    });
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .get("/api/connections/warehouse/live-tables")
      .query({ schema: "fin" })
      .expect(200);
    expect(res.body.data.servedFrom).toBe("snapshot");
    expect(res.body.data.tables[0].table).toBe("snap_t");
    expect(runSqlMock).not.toHaveBeenCalled();
    await app.close();
  });

  it("evidence: readChannel tags metadata vs ktx_fallback vs ktx, never on memory hits", async () => {
    const ch = fakeChannel();
    const meta = await readLiveTables(projectRoot, "warehouse", "fin", { purpose: "manual", refresh: true }, {
      openMetadataChannelImpl: ch.open as never
    });
    expect(meta.readChannel).toBe("metadata");
    const mem = await readLiveTables(projectRoot, "warehouse", "fin", { purpose: "manual" }, {
      loadSnapshot: async () => null
    });
    expect(mem.servedFrom).toBe("memory_cache");
    expect(mem.readChannel).toBeUndefined();

    runSqlMock.mockResolvedValue(okSql([["ledger", "BASE TABLE", ""]]));
    const fb = await readLiveTables(projectRoot, "warehouse", "fin", { purpose: "manual", refresh: true }, {
      openMetadataChannelImpl: (async () => {
        throw new Error("nope");
      }) as never
    });
    expect(fb.readChannel).toBe("ktx_fallback");
    expect(fb.channelReason).toBe("unavailable");

    const auto = await readLiveTables(projectRoot, "warehouse", "fin", { purpose: "automatic", refresh: true }, {});
    expect(auto.readChannel).toBe("ktx");
  });

  it("deadline: a hanging channel ends within the shared budget and does not spawn ktx", async () => {
    const close = vi.fn();
    const open = vi.fn(async () => ({ run: () => new Promise<never>(() => undefined), close }));
    const provider = createSqlLiveTableProvider({
      openMetadataChannelImpl: open as never,
      scanTimeoutMs: 40
    });
    const started = Date.now();
    const res = await provider.listTables({
      projectRoot,
      connectionId: "warehouse",
      schema: "fin",
      generation: 0,
      purpose: "manual"
    });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(res.status).toBe("error");
    expect(res.reason).toBe("CONNECTION_FAILED");
    expect(res.channelReason).toBe("timeout");
    expect(runSqlMock).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("deadline: channel failing after the budget is spent does not start the ktx fallback", async () => {
    let t = 0;
    const open = vi.fn(async () => ({
      run: async () => {
        t += 200;
        throw new Error("late failure");
      },
      close: vi.fn()
    }));
    const provider = createSqlLiveTableProvider({
      openMetadataChannelImpl: open as never,
      scanTimeoutMs: 100,
      now: () => t
    });
    const res = await provider.listTables({
      projectRoot,
      connectionId: "warehouse",
      schema: "fin",
      generation: 0,
      purpose: "manual"
    });
    expect(res.reason).toBe("CONNECTION_FAILED");
    expect(runSqlMock).not.toHaveBeenCalled();
  });

  it("deadline: fallback ktx receives only the remaining budget", async () => {
    let t = 0;
    const open = vi.fn(async () => ({
      run: async () => {
        t += 30;
        throw new Error("fail");
      },
      close: vi.fn()
    }));
    runSqlMock.mockResolvedValue(okSql([["ledger", "BASE TABLE", ""]]));
    await createSqlLiveTableProvider({
      openMetadataChannelImpl: open as never,
      scanTimeoutMs: 100,
      now: () => t
    }).listTables({ projectRoot, connectionId: "warehouse", schema: "fin", generation: 0, purpose: "manual" });
    const opts = runSqlMock.mock.calls[0]?.[3] as { timeoutMs: number };
    expect(opts.timeoutMs).toBe(70);
  });
});
