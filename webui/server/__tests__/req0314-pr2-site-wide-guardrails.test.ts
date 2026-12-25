/**
 * REQ-0314 PR2 (Wave 3) — site-wide large-window guardrails (T6–T9) tests.
 */
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildServer } from "../index";
import {
  getAuditDb,
  resetAuditDbForTests,
  resetAuditSourcesCacheForTests,
  resolveAuditSourcesWindow
} from "../admin/audit.js";
import { closeAuditDb, writeAccessLogSources, writeConversationTurn, writeLog } from "../proxy/audit.js";
import {
  buildBandED,
  countUnconfirmedCalls,
  loadCandidateRowsWithSources,
  passesAccessGrade,
  resolveTurn,
  resolveTurnsBatch,
  type EchoFilter
} from "../admin/access-map-echo.js";
import {
  inquiryKindMatches,
  inquiryKindOfTurn
} from "../admin/audit-inquiry-kind.js";
import { SESSION_VISIT_SUMMARY_PREFIX } from "../audit-session-visit-summary.js";
import {
  buildAccessMap,
  buildGrantLayer,
  COLUMN_NODE_CAP,
  createAdminAccessMapProvider,
  foldAccessMapGraph,
  type AccessMapGrantSide,
  type AccessMapQuery
} from "../admin/access-map.js";
import {
  ACCESS_MAP_DETAIL_MAX_LIMIT,
  pageHourlyDetail,
  type HourlyDetailBucket
} from "../admin/access-map-hourly-detail.js";
import { resetAccessMapReadWorkerForTests } from "../admin/access-map-read-worker-client.js";
import {
  AUDIT_SOURCES_LEGACY_SQL,
  AUDIT_SOURCES_RECORDED_SQL
} from "../admin/audit-sources-core.js";
import {
  createStreamingStoredZip,
  crc32,
  sha256Hex,
  ZipSizeLimitExceededError
} from "../proxy/zip-store.js";
import { auditTurnExportBatches, turnListProbe } from "../admin/audit.js";
import { buildExportPackV2 } from "../admin/audit-export-v2.js";
import { clientFamily } from "../eval/monitor.js";
import { resetEvalDb } from "../eval/db.js";
import {
  AGENT_P95_CACHE_TTL_MS,
  resetGovernanceUsageCachesForTests
} from "../admin/governance-observability.js";
import {
  GOVERNANCE_AGENT_P95_SQL,
  runGovernanceAgentP95Core
} from "../admin/governance-agent-p95-core.js";
import {
  ACCESS_LOG_SELECT_COLUMNS,
  accumulateAsOfProofForBatches,
  collectUnplaceableRowIdsBatched,
  iterateAccessLogRowsBatched,
  proveAsOfSForSelection,
  selectAccessLogRows,
  selectAccessLogRowsBatched,
  type AccessLogRow
} from "../admin/reconciliation.js";
import type { ReconciliationContext } from "../admin/reconciliation-context.js";

function parseStoredZipEntries(zip: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  let offset = 0;
  while (offset + 30 <= zip.length && zip.readUInt32LE(offset) === 0x04034b50) {
    const size = zip.readUInt32LE(offset + 18);
    const nameLength = zip.readUInt16LE(offset + 26);
    const extraLength = zip.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLength + extraLength;
    const name = zip.subarray(nameStart, nameStart + nameLength).toString("utf8");
    entries.set(name, zip.subarray(dataStart, dataStart + size));
    offset = dataStart + size;
  }
  return entries;
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (quoted && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === "," && !quoted) {
      cells.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  cells.push(current);
  return cells;
}

// ─── T6 fixtures ────────────────────────────────────────────────────────────

function createAccessMapDb(): Database.Database {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE access_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL,
      user_id TEXT NOT NULL,
      matched_role_id TEXT,
      role_ids TEXT,
      token_label TEXT,
      tool TEXT NOT NULL DEFAULT 'lucy_query',
      lucy_turn_id TEXT,
      eval_mark INTEGER,
      args_summary TEXT,
      outcome TEXT NOT NULL,
      permission_snapshot_hash TEXT,
      capability_digest TEXT,
      association_status TEXT
    );
    CREATE TABLE conversation_turns (
      turn_id TEXT PRIMARY KEY,
      question_source TEXT NOT NULL,
      question_summary TEXT
    );
    CREATE TABLE inferred_turns (
      inferred_turn_id TEXT PRIMARY KEY,
      question_summary TEXT
    );
    CREATE TABLE inferred_turn_access_logs (
      inferred_turn_id TEXT NOT NULL,
      access_log_id INTEGER NOT NULL,
      PRIMARY KEY(inferred_turn_id, access_log_id)
    );
    CREATE TABLE access_log_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      access_log_id INTEGER NOT NULL,
      connection_id TEXT,
      schema_name TEXT,
      source_name TEXT
    );
    CREATE TABLE permission_snapshots (
      hash TEXT PRIMARY KEY,
      roles_json TEXT,
      resolved_json TEXT,
      capability_digest TEXT
    );
  `);
  return db;
}

function seedAccessMapRows(db: Database.Database, count: number): void {
  const insertTurn = db.prepare(
    `INSERT INTO conversation_turns (turn_id, question_source, question_summary) VALUES (?, 'reported_tool', ?)`
  );
  const insertInferred = db.prepare(
    `INSERT INTO inferred_turns (inferred_turn_id, question_summary) VALUES (?, ?)`
  );
  const insertLink = db.prepare(
    `INSERT INTO inferred_turn_access_logs (inferred_turn_id, access_log_id) VALUES (?, ?)`
  );
  const insertLog = db.prepare(
    `INSERT INTO access_log (ts, user_id, matched_role_id, role_ids, token_label, tool, outcome,
       permission_snapshot_hash, capability_digest, association_status, lucy_turn_id)
     VALUES ('2026-10-19T00:00:00.000Z', 'agent_a', 'role_reader', NULL, 'p0-demo', 'lucy_query', 'allow',
       'snap-1', 'cap-1', 'confirmed', ?)`
  );
  const insertSource = db.prepare(
    `INSERT INTO access_log_sources (access_log_id, connection_id, schema_name, source_name) VALUES (?, 'mysql_main', 'finance', 'orders')`
  );
  db.transaction(() => {
    for (let index = 0; index < count; index += 1) {
      if (index < 430) {
        const turnId = `turn_${index}`;
        insertTurn.run(turnId, `question ${index}`);
        const id = Number(insertLog.run(turnId).lastInsertRowid);
        insertSource.run(id);
      } else {
        const inferredId = `inf_${index}`;
        insertInferred.run(inferredId, `inferred ${index}`);
        const id = Number(insertLog.run(null).lastInsertRowid);
        insertLink.run(inferredId, id);
        insertSource.run(id);
      }
    }
  })();
  db.prepare(
    `INSERT INTO permission_snapshots (hash, roles_json, resolved_json, capability_digest) VALUES ('snap-1', '{}', '{}', 'cap-1')`
  ).run();
}

function manyAgentsGrantSide(count: number): AccessMapGrantSide {
  return {
    state: "ok",
    problem: null,
    failures: [],
    identity: {
      configVersion: "cfg",
      policyVersion: "pol",
      sourceMapVersion: "smap",
      capabilityDigest: "cap"
    },
    agents: Array.from({ length: count }, (_, index) => ({
      id: `agent_${String(index).padStart(2, "0")}`,
      name: `Agent ${index}`,
      enabled: true,
      roleIds: ["role_reader"],
      tokens: []
    })),
    contributions: Array.from({ length: count }, (_, index) => ({
      agentId: `agent_${String(index).padStart(2, "0")}`,
      roleId: "role_reader",
      sources: [
        {
          connectionId: "mysql_main",
          schema: "finance",
          sourceName: "orders",
          physicalTable: "finance.orders"
        }
      ]
    })),
    orphanGrants: 0,
    enabledConnections: ["mysql_main"]
  };
}

describe("T6 — /admin/access-map N+1 elimination, worker isolation, truncation", () => {
  it("resolveTurnsBatch is O(chunks) SQL and 100% equivalent to resolveTurn", () => {
    const db = createAccessMapDb();
    seedAccessMapRows(db, 450);
    const rows = db
      .prepare(
        `SELECT id, lucy_turn_id, (SELECT inferred_turn_id FROM inferred_turn_access_logs l WHERE l.access_log_id = access_log.id LIMIT 1) AS inferred
           FROM access_log ORDER BY id ASC`
      )
      .all() as Array<{ id: number; lucy_turn_id: string | null; inferred: string | null }>;
    const input = rows.map((row) => ({ id: String(row.id), lucyTurnId: row.lucy_turn_id }));
    let prepares = 0;
    const counting = {
      prepare(sql: string) {
        prepares += 1;
        return db.prepare(sql);
      }
    };
    const batch = resolveTurnsBatch(input, counting as unknown as typeof db);
    expect(batch.size).toBe(450);
    // 430 explicit turns = 2 chunks; 20 inferred rows = 1 link chunk + 1 turn chunk.
    expect(prepares).toBeLessThanOrEqual(6);
    for (const row of input) {
      expect(batch.get(row.id)).toEqual(resolveTurn(row, db));
    }
    // Missing turn ids resolve to null exactly like resolveTurn.
    const missing = resolveTurnsBatch(
      [{ id: "99999", lucyTurnId: null }, { id: "1", lucyTurnId: "missing_turn" }],
      db
    );
    expect(missing.get("99999")).toBeNull();
    expect(missing.get("1")).toBeNull();
    db.close();
  });

  it("provider loadAccessSide resolves all inquiryKind via batch, not per-row N+1", async () => {
    const db = createAccessMapDb();
    seedAccessMapRows(db, 450);
    let prepares = 0;
    const counting = {
      prepare(sql: string) {
        prepares += 1;
        return db.prepare(sql);
      }
    };
    const provider = createAdminAccessMapProvider({
      openAuditDb: async () => counting,
      ensureInquiryRebuild: async () => undefined
    });
    const access = await provider.loadAccessSide({
      window: {
        startIso: "2026-10-18T00:00:00.000Z",
        endIso: "2026-10-25T00:00:00.000Z",
        asOf: "2026-10-25T00:00:00.000Z"
      },
      trust: "confirmed",
      tokenLabel: null,
      inquiryKind: "all",
      accessGrade: "all"
    });
    expect(access.state).toBe("ok");
    if (access.state !== "ok") return;
    expect(access.rows).toHaveLength(450);
    expect(access.rows.every((row) => row.inquiryKind !== undefined)).toBe(true);
    // Constant chunked query count; a per-row resolveTurn loop would be >= 450.
    expect(prepares).toBeLessThan(40);
    expect(access.loadSnapshot("snap-1")?.capabilityDigest).toBe("cap-1");
    db.close();
  });

  it("buildBandED also batches turn resolution (no N+1)", async () => {
    const db = createAccessMapDb();
    seedAccessMapRows(db, 450);
    let prepares = 0;
    const counting = {
      prepare(sql: string) {
        prepares += 1;
        return db.prepare(sql);
      }
    };
    const result = await buildBandED(
      {
        window: {
          startIso: "2026-10-18T00:00:00.000Z",
          endIso: "2026-10-25T00:00:00.000Z"
        },
        trust: "confirmed",
        inquiryKind: "management",
        accessGrade: "all",
        tokenLabel: null
      },
      counting as unknown as typeof db,
      { ensureInquiryRebuild: async () => undefined }
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.band.B.size).toBe(450);
    expect(prepares).toBeLessThan(10);
    db.close();
  });

  it("offloads file-backed reads to a read-only worker with readonly+fileMustExist", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "lucy-ampr2-worker-"));
    const filePath = path.join(tmpDir, "audit.sqlite");
    const fileDb = new Database(filePath);
    try {
      fileDb.exec(`
        CREATE TABLE access_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          ts TEXT NOT NULL, user_id TEXT NOT NULL, matched_role_id TEXT, role_ids TEXT,
          token_label TEXT, tool TEXT NOT NULL DEFAULT 'lucy_query', lucy_turn_id TEXT,
          eval_mark INTEGER, args_summary TEXT, outcome TEXT NOT NULL,
          permission_snapshot_hash TEXT, capability_digest TEXT, association_status TEXT
        );
        CREATE TABLE conversation_turns (turn_id TEXT PRIMARY KEY, question_source TEXT, question_summary TEXT);
        CREATE TABLE inferred_turns (inferred_turn_id TEXT PRIMARY KEY, question_summary TEXT);
        CREATE TABLE inferred_turn_access_logs (inferred_turn_id TEXT, access_log_id INTEGER);
        CREATE TABLE access_log_sources (id INTEGER PRIMARY KEY AUTOINCREMENT, access_log_id INTEGER, connection_id TEXT, schema_name TEXT, source_name TEXT);
        CREATE TABLE permission_snapshots (hash TEXT PRIMARY KEY, roles_json TEXT, resolved_json TEXT, capability_digest TEXT);
      `);
      const ts = new Date(Date.now() - 3_600_000).toISOString();
      for (let index = 0; index < 3; index += 1) {
        const id = Number(
          fileDb
            .prepare(
              `INSERT INTO access_log (ts, user_id, matched_role_id, token_label, tool, outcome, association_status, lucy_turn_id)
               VALUES (?, 'agent_a', 'role_reader', 'tok', 'lucy_query', 'allow', 'confirmed', ?)`
            )
            .run(ts, `turn_w${index}`).lastInsertRowid
        );
        fileDb
          .prepare(`INSERT INTO access_log_sources (access_log_id, connection_id, schema_name, source_name) VALUES (?, 'c', 's', 't')`)
          .run(id);
        fileDb
          .prepare(`INSERT INTO conversation_turns (turn_id, question_source, question_summary) VALUES (?, 'reported_tool', 'q')`)
          .run(`turn_w${index}`);
      }
      const provider = createAdminAccessMapProvider({
        openAuditDb: async () => fileDb,
        ensureInquiryRebuild: async () => undefined
      });
      const access = await provider.loadAccessSide({
        window: {
          startIso: new Date(Date.now() - 86_400_000).toISOString(),
          endIso: new Date(Date.now() + 60_000).toISOString(),
          asOf: new Date().toISOString()
        },
        trust: "confirmed",
        tokenLabel: null,
        inquiryKind: "all",
        accessGrade: "all"
      });
      expect(access.state).toBe("ok");
      if (access.state !== "ok") return;
      expect(access.rows).toHaveLength(3);
      // Worker boundary contract: source must open readonly fileMustExist and carry no secrets.
      const workerSource = await readFile(
        fileURLToPath(new URL("../admin/access-map-read-worker.mjs", import.meta.url)),
        "utf8"
      );
      expect(workerSource).toContain("readonly: true");
      expect(workerSource).toContain("fileMustExist: true");
      expect(workerSource).toContain("busy_timeout = 4000");
      expect(workerSource).not.toContain("../security/");
      expect(workerSource).not.toContain("writeFile");
    } finally {
      await resetAccessMapReadWorkerForTests();
      fileDb.close();
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("hourly detail discloses truncation at ACCESS_MAP_DETAIL_MAX_LIMIT with exact totals", () => {
    const buckets: HourlyDetailBucket[] = [];
    for (let index = 0; index < ACCESS_MAP_DETAIL_MAX_LIMIT + 1; index += 1) {
      buckets.push({
        meta: {
          hour: "2026-10-19T10:00:00+08:00",
          agentId: `agent_${index}`,
          roleId: "role_reader",
          connectionId: "mysql_main",
          schema: "finance",
          table: "orders",
          inquiryKind: null,
          accessGrade: "query"
        },
        allow: new Set([`call_${index}`]),
        deny: new Set()
      });
    }
    const truncated = pageHourlyDetail(buckets, {
      limit: ACCESS_MAP_DETAIL_MAX_LIMIT,
      offset: 0
    });
    expect(truncated.truncated).toBe(true);
    expect(truncated.totalCount).toBe(ACCESS_MAP_DETAIL_MAX_LIMIT + 1);
    expect(truncated.totalRowCount).toBe(ACCESS_MAP_DETAIL_MAX_LIMIT + 1);
    expect(truncated.cap).toBe(ACCESS_MAP_DETAIL_MAX_LIMIT);
    expect(truncated.limit).toBe(ACCESS_MAP_DETAIL_MAX_LIMIT);
    expect(truncated.displayedCount).toBe(ACCESS_MAP_DETAIL_MAX_LIMIT);
    expect(truncated.rows).toHaveLength(ACCESS_MAP_DETAIL_MAX_LIMIT);
    expect(truncated.hasMore).toBe(true);

    const small = pageHourlyDetail(buckets.slice(0, 5), {
      limit: ACCESS_MAP_DETAIL_MAX_LIMIT,
      offset: 0
    });
    expect(small.truncated).toBe(false);
    expect(small.totalCount).toBe(5);
  });

  it("graph column cap discloses truncated=true with total/displayed/cap and propagates to response", async () => {
    const side = manyAgentsGrantSide(42);
    const layer = buildGrantLayer({ side, withSchema: false });
    const folded = foldAccessMapGraph({
      nodes: [...layer.nodes.values()],
      edges: [...layer.edges.values()]
    });
    expect(COLUMN_NODE_CAP).toBe(24);
    expect(folded.columnTruncation.truncated).toBe(true);
    expect(folded.columnTruncation.columns[0]).toMatchObject({
      column: "agent",
      totalCount: 42,
      displayedCount: 24,
      cap: 24
    });

    const query: AccessMapQuery = {
      agent: null,
      role: null,
      token: null,
      table: null,
      connection: null,
      window: "168h",
      layer: "flat",
      trust: "confirmed",
      inquiryKind: "all",
      accessGrade: "all",
      view: "map",
      focus: null,
      detailLimit: 200,
      detailOffset: 0
    };
    const response = await buildAccessMap(
      {
        loadGrantSide: async () => side,
        loadAccessSide: async () => ({ state: "unavailable", reason: "stub" })
      },
      query
    );
    expect(response.truncated).toBe(true);
    expect(response.meta.truncation?.truncated).toBe(true);
    expect(response.meta.truncation?.columns[0]?.totalCount).toBe(42);
  });
});

// ─── T7 fixtures ────────────────────────────────────────────────────────────

describe("T7 — /api/admin/audit/sources bounded window, SQL GROUP BY, cache", () => {
  it("resolveAuditSourcesWindow defaults to 30d and enforces 31d max", () => {
    const now = Date.UTC(2026, 11, 25, 0, 0, 0);
    const defaulted = resolveAuditSourcesWindow({ hours: "", since: "", until: new Date(now).toISOString() });
    expect(defaulted.ok).toBe(true);
    if (!defaulted.ok) return;
    expect(defaulted.window.defaulted).toBe(true);
    expect(Date.parse(defaulted.window.until) - Date.parse(defaulted.window.since)).toBe(
      720 * 3_600_000
    );
    const requestedHours = resolveAuditSourcesWindow({
      until: new Date(now).toISOString(),
      hours: "48"
    });
    expect(requestedHours.ok && requestedHours.window.defaulted).toBe(false);
    const overflow = resolveAuditSourcesWindow({
      until: new Date(now).toISOString(),
      hours: String(32 * 24)
    });
    expect(overflow.ok).toBe(false);
    if (overflow.ok) return;
    expect(overflow.code).toBe("AUDIT_TIME_RANGE_EXCEEDED");
    expect(overflow.detail).toMatchObject({ maxDays: 31 });
    const badTs = resolveAuditSourcesWindow({ since: "not-a-date" });
    expect(!badTs.ok && badTs.code).toBe("AUDIT_INVALID_TIMESTAMP");
  });

  it("EXPLAIN QUERY PLAN uses idx_als_ts + PK/index lookups (no full table scan)", () => {
    const db = new Database(":memory:");
    db.exec(`
      CREATE TABLE access_log (
        id INTEGER PRIMARY KEY, ts TEXT, outcome TEXT, tables TEXT, tool TEXT,
        eval_mark INTEGER, args_summary TEXT, user_id TEXT, duration_ms INTEGER,
        token_hash_prefix TEXT, client_ip TEXT
      );
      CREATE INDEX idx_al_ts ON access_log(ts);
      CREATE TABLE access_log_sources (
        id INTEGER PRIMARY KEY, access_log_id INTEGER, ts TEXT, physical_table TEXT,
        connection_id TEXT, schema_name TEXT, source_name TEXT, user_id TEXT, tool TEXT
      );
      CREATE INDEX idx_als_log ON access_log_sources(access_log_id);
      CREATE INDEX idx_als_ts ON access_log_sources(ts);
    `);
    const recordedPlan = db
      .prepare(`EXPLAIN QUERY PLAN ${AUDIT_SOURCES_RECORDED_SQL}`)
      .all("2026-01-01", "2026-01-02") as Array<{ detail: string }>;
    const recordedText = recordedPlan.map((row) => row.detail).join(" | ");
    expect(recordedText).toContain("idx_als_ts");
    expect(recordedText).toContain("INTEGER PRIMARY KEY");
    expect(recordedText).not.toMatch(/SCAN\s+access_log\b/i);

    const legacyPlan = db
      .prepare(`EXPLAIN QUERY PLAN ${AUDIT_SOURCES_LEGACY_SQL}`)
      .all("2026-01-01", "2026-01-02") as Array<{ detail: string }>;
    const legacyText = legacyPlan.map((row) => row.detail).join(" | ");
    expect(legacyText).toContain("idx_al_ts");
    expect(legacyText).toContain("idx_als_log");
    expect(legacyText).not.toMatch(/SCAN\s+access_log\b/i);
    db.close();
  });

  it("HTTP default window, legacy fallback, 32d rejection, and 30s cache hit", async () => {
    const projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-t7-sources-"));
    const saved = {
      root: process.env.KTX_PROJECT_ROOT,
      content: process.env.LUCY_CONTENT_ROOT,
      db: process.env.LUCY_AUDIT_DB
    };
    try {
      await mkdir(path.join(projectRoot, ".ktx-ui"), { recursive: true });
      await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: []\n", "utf8");
      process.env.KTX_PROJECT_ROOT = projectRoot;
      process.env.LUCY_CONTENT_ROOT = ".";
      process.env.LUCY_AUDIT_DB = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
      resetAuditDbForTests();
      closeAuditDb();
      resetAuditSourcesCacheForTests();

      const nowIso = new Date().toISOString();
      const recordedId = await writeLog({
        ts: nowIso,
        userId: "u1",
        tool: "lucy_query",
        tables: ["dataforai.kx_fact"],
        outcome: "ok",
        durationMs: 5,
        requestId: "t7-recorded"
      });
      await writeAccessLogSources(recordedId, nowIso, "u1", "lucy_query", [
        {
          connectionId: "conn_a",
          schemaName: "dataforai",
          sourceName: "kx_fact",
          physicalTable: "kx_fact",
          extractionMethod: "declared",
          confidence: "high"
        }
      ]);
      await writeLog({
        ts: new Date(Date.now() - 60_000).toISOString(),
        userId: "u1",
        tool: "lucy_query",
        tables: ["dataforai.fallback"],
        outcome: "denied",
        durationMs: 2,
        requestId: "t7-legacy"
      });

      const app = buildServer();
      await app.ready();
      try {
        const first = await request(app.server).get("/api/admin/audit/sources").expect(200);
        expect(first.body.data.effectiveWindow.defaulted).toBe(true);
        expect(first.body.data.connections).toContainEqual({ connection: "conn_a", calls: 1 });
        expect(first.body.data.connections).toContainEqual({ connection: "unknown", calls: 1 });
        expect(first.body.data.topTables).toContainEqual({
          table: "conn_a.dataforai.kx_fact",
          calls: 1,
          denied: 0
        });
        expect(first.body.data.topTables).toContainEqual({
          table: "unknown.dataforai.fallback",
          calls: 1,
          denied: 1
        });
        expect(first.body.data.tables).toEqual(first.body.data.topTables);

        const started = Date.now();
        const second = await request(app.server).get("/api/admin/audit/sources").expect(200);
        expect(Date.now() - started).toBeLessThan(100);
        expect(second.body.data.connections).toEqual(first.body.data.connections);

        const since32 = new Date(Date.now() - 32 * 86_400_000).toISOString();
        const tooWide = await request(app.server)
          .get(`/api/admin/audit/sources?since=${encodeURIComponent(since32)}&until=${encodeURIComponent(nowIso)}`)
          .expect(400);
        expect(tooWide.body.error.code).toBe("AUDIT_TIME_RANGE_EXCEEDED");
        expect(tooWide.body.error.detail.maxDays).toBe(31);
        const badTs = await request(app.server)
          .get("/api/admin/audit/sources?since=oops")
          .expect(400);
        expect(badTs.body.error.code).toBe("AUDIT_INVALID_TIMESTAMP");
      } finally {
        await app.close();
      }

      // Regression: a new server instance built after rows are replaced on the
      // same process-level audit DB must not inherit the closed server's cache.
      const db = await getAuditDb();
      db.exec("DELETE FROM access_log_sources");
      db.exec("DELETE FROM access_log");
      const freshId = await writeLog({
        ts: new Date().toISOString(),
        userId: "u2",
        tool: "lucy_query",
        tables: ["dataforai.kx_fact"],
        outcome: "ok",
        durationMs: 4,
        requestId: "t7-fresh"
      });
      await writeAccessLogSources(freshId, new Date().toISOString(), "u2", "lucy_query", [
        {
          connectionId: "conn_fresh",
          schemaName: "dataforai",
          sourceName: "kx_fact",
          physicalTable: "kx_fact",
          extractionMethod: "declared",
          confidence: "high"
        }
      ]);
      const app2 = buildServer();
      await app2.ready();
      try {
        const refreshed = await request(app2.server).get("/api/admin/audit/sources").expect(200);
        expect(refreshed.body.data.connections).toEqual([{ connection: "conn_fresh", calls: 1 }]);
      } finally {
        await app2.close();
      }
    } finally {
      resetAuditDbForTests();
      closeAuditDb();
      resetAuditSourcesCacheForTests();
      if (saved.root === undefined) delete process.env.KTX_PROJECT_ROOT;
      else process.env.KTX_PROJECT_ROOT = saved.root;
      if (saved.content === undefined) delete process.env.LUCY_CONTENT_ROOT;
      else process.env.LUCY_CONTENT_ROOT = saved.content;
      if (saved.db === undefined) delete process.env.LUCY_AUDIT_DB;
      else process.env.LUCY_AUDIT_DB = saved.db;
      await rm(projectRoot, { recursive: true, force: true });
    }
  });
});

// ─── T8 ─────────────────────────────────────────────────────────────────────

describe("T8 — streaming ZIP writer, CSV & evidence pack exports", () => {
  it("createStreamingStoredZip produces a valid STORE ZIP with CRC32 + SHA-256 and cleanup", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "lucy-t8-zip-"));
    const tmpPath = path.join(tmpDir, "out.zip");
    try {
      const writer = await createStreamingStoredZip(tmpPath, { maxBytes: 1024 * 1024 });
      await writer.beginFile("a.txt");
      await writer.appendChunk("hello ");
      await writer.appendChunk(Buffer.from("world", "utf8"));
      const aSummary = await writer.endFile();
      const bSummary = await writer.addFile("b.json", '{"ok":true}');
      const finished = await writer.finish();
      expect(aSummary.sha256).toBe(sha256Hex("hello world"));
      expect(bSummary.sha256).toBe(sha256Hex('{"ok":true}'));
      expect(finished.entries).toHaveLength(2);

      const zip = await readFile(tmpPath);
      const entries = parseStoredZipEntries(zip);
      expect([...entries.keys()]).toEqual(["a.txt", "b.json"]);
      expect(entries.get("a.txt")!.toString("utf8")).toBe("hello world");
      expect(entries.get("b.json")!.toString("utf8")).toBe('{"ok":true}');
      // Local header CRC32 matches incremental CRC.
      expect(zip.readUInt32LE(14)).toBe(crc32(Buffer.from("hello world")));
      expect(zip.readUInt32LE(18)).toBe(Buffer.byteLength("hello world"));
      // Central directory + EOCD present.
      expect(zip.includes(Buffer.from([0x50, 0x4b, 0x05, 0x06]))).toBe(true);

      // maxBytes abort + temp cleanup on abort.
      const tinyPath = path.join(tmpDir, "tiny.zip");
      const tiny = await createStreamingStoredZip(tinyPath, { maxBytes: 80 });
      await expect(tiny.addFile("big.txt", "x".repeat(200))).rejects.toBeInstanceOf(
        ZipSizeLimitExceededError
      );
      await tiny.abort();
      await expect(readFile(tinyPath)).rejects.toThrow();
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("v1 export-pack returns 200 above 10k rows, streams temp ZIP, and cleans temp files", async () => {
    const projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-t8-pack-"));
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "lucy-t8-tmp-"));
    const saved = {
      root: process.env.KTX_PROJECT_ROOT,
      content: process.env.LUCY_CONTENT_ROOT,
      db: process.env.LUCY_AUDIT_DB,
      tmp: process.env.LUCY_AUDIT_EXPORT_TMP_DIR,
      maxBytes: process.env.LUCY_AUDIT_EXPORT_MAX_BYTES
    };
    try {
      await mkdir(path.join(projectRoot, ".ktx-ui"), { recursive: true });
      await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: []\n", "utf8");
      process.env.KTX_PROJECT_ROOT = projectRoot;
      process.env.LUCY_CONTENT_ROOT = ".";
      process.env.LUCY_AUDIT_DB = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
      process.env.LUCY_AUDIT_EXPORT_TMP_DIR = tmpDir;
      delete process.env.LUCY_AUDIT_EXPORT_MAX_BYTES;
      resetAuditDbForTests();
      closeAuditDb();

      const db = await getAuditDb();
      const insert = db.prepare(
        `INSERT INTO access_log (ts, user_id, tool, outcome, duration_ms, request_id)
         VALUES (?, ?, 'lucy_query', ?, 5, ?)`
      );
      const now = Date.now();
      db.transaction(() => {
        for (let index = 0; index < 10_020; index += 1) {
          insert.run(
            new Date(now - index * 1000).toISOString(),
            "large-user",
            index % 2 === 0 ? "ok" : "denied",
            `t8-row-${index}`
          );
        }
      })();

      const app = buildServer();
      await app.ready();
      try {
        const response = await request(app.server)
          .get("/api/admin/audit/export-pack?includeProtocol=1")
          .buffer(true)
          .parse((res, callback) => {
            const chunks: Buffer[] = [];
            res.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
            res.on("end", () => callback(null, Buffer.concat(chunks)));
          });
        expect(response.status).toBe(200);
        const entries = parseStoredZipEntries(response.body as Buffer);
        const manifest = JSON.parse(entries.get("manifest.json")!.toString("utf8")) as {
          files: Array<{ name: string; sha256: string; rowCount: number }>;
        };
        const accessFile = manifest.files.find((file) => file.name === "access_log.csv");
        expect(accessFile?.rowCount).toBe(10_020);
        expect(accessFile?.sha256).toBe(sha256Hex(entries.get("access_log.csv")!));
        expect(await readdir(tmpDir)).toEqual([]);

        // 64 MiB-equivalent guard via env override → 413 + time-slicing guidance + cleanup.
        process.env.LUCY_AUDIT_EXPORT_MAX_BYTES = "1000";
        const tooBig = await request(app.server)
          .get("/api/admin/audit/export-pack?includeProtocol=1")
          .expect(413);
        expect(tooBig.body.error.code).toBe("ERR_AUDIT_EXPORT_TOO_LARGE");
        expect(tooBig.body.error.message).toContain("时间切片");
        expect(await readdir(tmpDir)).toEqual([]);
      } finally {
        await app.close();
      }
    } finally {
      resetAuditDbForTests();
      closeAuditDb();
      for (const [key, value] of [
        ["KTX_PROJECT_ROOT", saved.root],
        ["LUCY_CONTENT_ROOT", saved.content],
        ["LUCY_AUDIT_DB", saved.db],
        ["LUCY_AUDIT_EXPORT_TMP_DIR", saved.tmp],
        ["LUCY_AUDIT_EXPORT_MAX_BYTES", saved.maxBytes]
      ] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      await rm(projectRoot, { recursive: true, force: true });
      await rm(tmpDir, { recursive: true, force: true });
    }
  }, 60_000);

  it("v2 export-pack-v2 streams >10k rows with valid SHA-256 manifest and 413 on size limit", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "lucy-t8-v2-"));
    const savedTmp = process.env.LUCY_AUDIT_EXPORT_TMP_DIR;
    const savedMax = process.env.LUCY_AUDIT_EXPORT_MAX_BYTES;
    try {
      process.env.LUCY_AUDIT_EXPORT_TMP_DIR = tmpDir;
      delete process.env.LUCY_AUDIT_EXPORT_MAX_BYTES;
      const db = new Database(":memory:");
      db.exec(`
        CREATE TABLE access_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          ledger_seq INTEGER, ts TEXT NOT NULL, user_id TEXT NOT NULL, tool TEXT NOT NULL,
          outcome TEXT, decision_reason TEXT, duration_ms INTEGER, response_row_count INTEGER,
          event_type TEXT, transport_sub_type TEXT, transport_status TEXT,
          authorization_status TEXT, execution_status TEXT, usability_status TEXT,
          association_status TEXT, original_turn_id TEXT, effective_turn_id TEXT,
          attempt_id TEXT, parent_attempt_id TEXT, instance_id TEXT,
          classification_version TEXT, lucy_turn_id TEXT, permission_snapshot_hash TEXT
        );
        CREATE TABLE access_log_sources (
          id INTEGER PRIMARY KEY AUTOINCREMENT, access_log_id INTEGER, ts TEXT NOT NULL,
          user_id TEXT NOT NULL, connection_id TEXT, schema_name TEXT, source_name TEXT,
          physical_table TEXT, extraction_method TEXT NOT NULL, confidence TEXT NOT NULL,
          ledger_seq INTEGER
        );
        CREATE TABLE permission_snapshots (
          id INTEGER PRIMARY KEY, hash TEXT NOT NULL, created_at TEXT NOT NULL,
          roles_json TEXT, resolved_json TEXT, capability_digest TEXT,
          tool_classification_version TEXT
        );
        CREATE TABLE association_revisions (
          id INTEGER PRIMARY KEY AUTOINCREMENT, original_turn_id TEXT NOT NULL,
          effective_turn_id TEXT, original_association_status TEXT,
          effective_association_status TEXT NOT NULL, reason TEXT NOT NULL,
          reference_doc TEXT, attribution_rule_version TEXT NOT NULL,
          actor_kind TEXT NOT NULL, actor_id TEXT, instance_id TEXT,
          instance_start_generation INTEGER, ts TEXT NOT NULL,
          classification_version TEXT NOT NULL, expected_revision TEXT, ledger_seq INTEGER
        );
        CREATE TABLE access_log_attribution_mutations (
          id INTEGER PRIMARY KEY AUTOINCREMENT, access_log_id INTEGER NOT NULL,
          ledger_seq INTEGER, kind TEXT NOT NULL
        );
        CREATE TABLE access_log_asof_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        INSERT INTO access_log_asof_meta (key, value) VALUES ('attribution_journal_baseline_seq', '1');
        CREATE TABLE audit_maintenance_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT, ledger_seq INTEGER, ts TEXT NOT NULL,
          event_type TEXT NOT NULL, actor TEXT NOT NULL, reason TEXT NOT NULL,
          request_id TEXT, algorithm_version TEXT NOT NULL, scanned INTEGER NOT NULL,
          matched INTEGER NOT NULL, updated INTEGER NOT NULL,
          before_digest TEXT NOT NULL, after_digest TEXT NOT NULL
        );
      `);
      const insert = db.prepare(
        `INSERT INTO access_log (ledger_seq, ts, user_id, tool, outcome, event_type, association_status, permission_snapshot_hash)
         VALUES (1, ?, 'u1', 'lucy_query', 'ok', 'tool_call', 'confirmed', 'hash-1')`
      );
      db.transaction(() => {
        for (let index = 0; index < 10_020; index += 1) {
          insert.run(new Date(Date.UTC(2026, 9, 19, 12, 0, index % 60)).toISOString());
        }
      })();
      db.prepare(
        `INSERT INTO permission_snapshots (id, hash, created_at, roles_json, resolved_json, capability_digest, tool_classification_version)
         VALUES (1, 'hash-1', '2026-10-19T12:00:00Z', '[]', '{}', 'd', 'v')`
      ).run();
      db.prepare(
        `INSERT INTO access_log_sources (access_log_id, ts, user_id, connection_id, schema_name, source_name, physical_table, extraction_method, confidence, ledger_seq)
         VALUES (1, '2026-10-19T12:00:00Z', 'u1', 'main', 'public', 'users', 'users', 'literal', 'high', 1)`
      ).run();

      const pack = await buildExportPackV2({
        mode: "complete",
        fixedFilter: {},
        fixedZone: "UTC",
        auditStoreAvailable: true,
        securityStoreAvailable: true,
        classificationVersion: "v",
        digestVersion: "v",
        ledgerUpperSeq: 20_000,
        snapshotDb: db
      });
      const entries = parseStoredZipEntries(pack.zip);
      const manifest = JSON.parse(entries.get("manifest.json")!.toString("utf8")) as {
        combinedComplete: boolean;
        integrityVerification: { fileHashOk: boolean; relationCheckOk: boolean };
        files: Array<{ name: string; sha256: string; rowCount: number }>;
      };
      expect(manifest.combinedComplete).toBe(true);
      expect(manifest.integrityVerification.fileHashOk).toBe(true);
      const callsFile = manifest.files.find((file) => file.name === "calls-v2.csv");
      expect(callsFile?.rowCount).toBe(10_020);
      expect(callsFile?.sha256).toBe(sha256Hex(entries.get("calls-v2.csv")!));
      expect(await readdir(tmpDir)).toEqual([]);

      process.env.LUCY_AUDIT_EXPORT_MAX_BYTES = "1000";
      await expect(
        buildExportPackV2({
          mode: "complete",
          fixedFilter: {},
          fixedZone: "UTC",
          auditStoreAvailable: true,
          securityStoreAvailable: true,
          classificationVersion: "v",
          digestVersion: "v",
          ledgerUpperSeq: 20_000,
          snapshotDb: db
        })
      ).rejects.toBeInstanceOf(ZipSizeLimitExceededError);
      expect(await readdir(tmpDir)).toEqual([]);
      db.close();
    } finally {
      if (savedTmp === undefined) delete process.env.LUCY_AUDIT_EXPORT_TMP_DIR;
      else process.env.LUCY_AUDIT_EXPORT_TMP_DIR = savedTmp;
      if (savedMax === undefined) delete process.env.LUCY_AUDIT_EXPORT_MAX_BYTES;
      else process.env.LUCY_AUDIT_EXPORT_MAX_BYTES = savedMax;
      await rm(tmpDir, { recursive: true, force: true });
    }
  }, 60_000);

  it("turns CSV export batches keyset pages and streams without paginate:false", async () => {
    const projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-t8-turns-"));
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "lucy-t8-turns-tmp-"));
    const saved = {
      root: process.env.KTX_PROJECT_ROOT,
      content: process.env.LUCY_CONTENT_ROOT,
      db: process.env.LUCY_AUDIT_DB,
      tmp: process.env.LUCY_AUDIT_EXPORT_TMP_DIR
    };
    try {
      await mkdir(path.join(projectRoot, ".ktx-ui"), { recursive: true });
      await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: []\n", "utf8");
      process.env.KTX_PROJECT_ROOT = projectRoot;
      process.env.LUCY_CONTENT_ROOT = ".";
      process.env.LUCY_AUDIT_DB = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
      process.env.LUCY_AUDIT_EXPORT_TMP_DIR = tmpDir;
      resetAuditDbForTests();
      closeAuditDb();
      for (let index = 0; index < 5; index += 1) {
        await writeConversationTurn({
          turnId: `t8_turn_${index}`,
          userId: "turns-user",
          questionSummary: `question ${index}`,
          questionSource: "reported_tool"
        });
      }
      const db = await getAuditDb();
      const batches: string[][] = [];
      for await (const batch of auditTurnExportBatches(
        db,
        { user: "turns-user", source: "reported", hours: "168" },
        2
      )) {
        batches.push(batch.map((entry) => entry.id));
      }
      expect(batches.length).toBeGreaterThanOrEqual(3);
      const ids = batches.flat();
      expect(ids).toHaveLength(5);
      expect(new Set(ids).size).toBe(5);

      const app = buildServer();
      await app.ready();
      try {
        const res = await request(app.server)
          .get("/api/admin/audit/turns/export?user=turns-user&source=reported")
          .expect(200);
        const lines = res.text.replace(/^﻿/, "").trimEnd().split("\n");
        expect(lines).toHaveLength(6);
        expect(parseCsvLine(lines[0]!)).toContain("问询 ID");
      } finally {
        await app.close();
      }
    } finally {
      resetAuditDbForTests();
      closeAuditDb();
      for (const [key, value] of [
        ["KTX_PROJECT_ROOT", saved.root],
        ["LUCY_CONTENT_ROOT", saved.content],
        ["LUCY_AUDIT_DB", saved.db],
        ["LUCY_AUDIT_EXPORT_TMP_DIR", saved.tmp]
      ] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      await rm(projectRoot, { recursive: true, force: true });
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});

// ─── T9 ─────────────────────────────────────────────────────────────────────

describe("T9 — eval monitor field, governance overview, reconciliation batching", () => {
  it("eval monitor field SQL GROUP BY folding equals original clientFamily row aggregation", async () => {
    const projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-t9-monitor-"));
    const saved = {
      root: process.env.KTX_PROJECT_ROOT,
      content: process.env.LUCY_CONTENT_ROOT,
      db: process.env.LUCY_AUDIT_DB
    };
    try {
      await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
      await mkdir(path.join(projectRoot, ".ktx-ui", "eval"), { recursive: true });
      await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: []\n", "utf8");
      await writeFile(
        path.join(projectRoot, ".ktx-ui", "eval", "monitor-config.json"),
        JSON.stringify({ domains: { finance: { roleIds: ["role_finance"] } } }),
        "utf8"
      );
      process.env.KTX_PROJECT_ROOT = projectRoot;
      process.env.LUCY_CONTENT_ROOT = ".";
      process.env.LUCY_AUDIT_DB = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
      resetAuditDbForTests();
      closeAuditDb();
      const db = await getAuditDb();
      const insert = db.prepare(
        `INSERT INTO access_log (ts, user_id, tool, outcome, duration_ms, eval_mark, args_summary, role_ids, user_agent, request_id)
         VALUES (?, 'u', ?, ?, 5, ?, ?, ?, ?, ?)`
      );
      const now = Date.now();
      const rows: Array<[string, string, number | null, string | null, string | null]> = [
        ["python/3.12", "ok", null, null, null],
        ["python/3.12", "error", null, null, null],
        ["WorkBuddy/1.0", "ok", null, null, null],
        ["WorkBuddy/1.0", "denied", null, null, null],
        ["Claude/2.0", "ok", null, null, null],
        ["Mozilla/5.0", "ok", null, null, null],
        ["Mozilla/5.0", "error", null, null, null],
        ["Mozilla/5.0", "error", null, null, null],
        ["initialize", "ok", null, null, null], // protocol → excluded
        ["lucy_query", "ok", 1, JSON.stringify({ connection: "probe-demo" }), null] // eval probe → excluded
      ];
      db.transaction(() => {
        rows.forEach(([ua, outcome, evalMark, args, _], index) => {
          insert.run(
            new Date(now - (index + 1) * 60_000).toISOString(),
            ua === "initialize" ? "initialize" : "lucy_query",
            outcome,
            evalMark,
            args,
            JSON.stringify(["role_finance"]),
            ua,
            `t9-mon-${index}`
          );
        });
      })();

      // Expected = original clientFamily fold over the Default Usage rows.
      const expected = new Map<string, { calls: number; errors: number; denies: number }>();
      for (const [ua, outcome, , args] of rows) {
        if (ua === "initialize" || args) continue;
        const family = clientFamily(ua);
        const bucket = expected.get(family) ?? { calls: 0, errors: 0, denies: 0 };
        bucket.calls += 1;
        if (outcome === "error") bucket.errors += 1;
        if (outcome === "denied") bucket.denies += 1;
        expected.set(family, bucket);
      }

      const app = buildServer();
      await app.ready();
      try {
        const res = await app.inject({ method: "GET", url: "/api/eval/monitor/field?domain=finance&days=30" });
        expect(res.statusCode).toBe(200);
        const body = JSON.parse(res.payload).data.rows as Array<{
          family: string;
          calls: number;
          errorRate: number;
          denyRate: number;
        }>;
        expect(body).toHaveLength(expected.size);
        for (const row of body) {
          const exp = expected.get(row.family)!;
          expect(row.calls).toBe(exp.calls);
          expect(row.errorRate).toBeCloseTo(exp.errors / exp.calls, 10);
          expect(row.denyRate).toBeCloseTo(exp.denies / exp.calls, 10);
        }
      } finally {
        await app.close();
      }
    } finally {
      resetAuditDbForTests();
      closeAuditDb();
      for (const [key, value] of [
        ["KTX_PROJECT_ROOT", saved.root],
        ["LUCY_CONTENT_ROOT", saved.content],
        ["LUCY_AUDIT_DB", saved.db]
      ] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      await rm(projectRoot, { recursive: true, force: true });
    }
  });

  it("governance overview discloses windowClamped/effectiveHours and p95 worker+EXPLAIN+cache", async () => {
    const projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-t9-gov-"));
    const saved = {
      root: process.env.KTX_PROJECT_ROOT,
      content: process.env.LUCY_CONTENT_ROOT,
      db: process.env.LUCY_AUDIT_DB,
      eval: process.env.LUCY_EVAL_DB
    };
    try {
      await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
      await mkdir(path.join(projectRoot, ".ktx-ui", "eval"), { recursive: true });
      await writeFile(
        path.join(projectRoot, "ktx.yaml"),
        "connections:\n  mysql:\n    driver: mysql\n    enabled_tables: [dataforai.kx_fact]\n",
        "utf8"
      );
      await writeFile(
        path.join(projectRoot, "webui", "config", "access.yaml"),
        `roles:
  finance_readonly:
    description: Finance
    allow:
      connections: [mysql]
      tableSelectors:
        - connection: mysql
          schema: dataforai
          names: [kx_fact]
      tools: [lucy_query]
users:
  - id: agent-a
    name: Agent A
    enabled: true
    role: finance_readonly
    tokens: []
`,
        "utf8"
      );
      process.env.KTX_PROJECT_ROOT = projectRoot;
      process.env.LUCY_CONTENT_ROOT = ".";
      process.env.LUCY_AUDIT_DB = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
      process.env.LUCY_EVAL_DB = path.join(projectRoot, ".ktx-ui", "eval", "eval.sqlite");
      resetAuditDbForTests();
      resetEvalDb();
      resetGovernanceUsageCachesForTests();
      const db = await getAuditDb();
      const insert = db.prepare(
        `INSERT INTO access_log (ts, user_id, tool, tables, outcome, duration_ms, request_id, eval_mark)
         VALUES (?, 'agent-a', 'lucy_query', '[]', ?, ?, ?, NULL)`
      );
      const now = Date.now();
      db.transaction(() => {
        for (let index = 1; index <= 20; index += 1) {
          insert.run(
            new Date(now - 60_000).toISOString(),
            "ok",
            index * 10,
            `t9-gov-${index}`
          );
        }
      })();
      expect(AGENT_P95_CACHE_TTL_MS).toBeGreaterThanOrEqual(30_000);

      const app = buildServer();
      await app.ready();
      try {
        const clamped = await app.inject({
          method: "GET",
          url: "/api/admin/governance/overview?hours=1000"
        });
        expect(clamped.statusCode).toBe(200);
        const clampedBody = JSON.parse(clamped.payload).data;
        expect(clampedBody.windowClamped).toBe(true);
        expect(clampedBody.effectiveHours).toBe(720);
        expect(clampedBody.windowHours).toBe(720);

        const normal = await app.inject({
          method: "GET",
          url: "/api/admin/governance/overview?hours=168"
        });
        const normalBody = JSON.parse(normal.payload).data;
        expect(normalBody.windowClamped).toBe(false);
        expect(normalBody.effectiveHours).toBe(168);

        // P95 core result + worker-backed agents route.
        const agents = await app.inject({
          method: "GET",
          url: "/api/admin/governance/agents?hours=168"
        });
        expect(agents.statusCode).toBe(200);
        const agentList = JSON.parse(agents.payload).data.agents as Array<{
          id: string;
          p95LatencyMs: number;
        }>;
        expect(agentList.find((row) => row.id === "agent-a")?.p95LatencyMs).toBe(190);
      } finally {
        await app.close();
      }

      // Pure core output + query plan.
      const durations = Array.from({ length: 20 }, (_, index) => (index + 1) * 10);
      const p95Rows = runGovernanceAgentP95Core(
        {
          startIso: new Date(now - 3_600_000).toISOString(),
          endIso: new Date(now + 60_000).toISOString()
        },
        db
      );
      expect(p95Rows).toContainEqual({ user_id: "agent-a", duration_ms: 190 });
      expect(durations).toHaveLength(20);

      const mem = new Database(":memory:");
      mem.exec(`
        CREATE TABLE access_log (
          id INTEGER PRIMARY KEY, ts TEXT, tool TEXT, outcome TEXT, eval_mark INTEGER,
          args_summary TEXT, user_id TEXT, duration_ms INTEGER, token_hash_prefix TEXT,
          client_ip TEXT, tables TEXT
        );
        CREATE INDEX idx_al_ts_duration ON access_log(ts, duration_ms);
        CREATE INDEX idx_al_agent_window_cover ON access_log(user_id, ts, token_hash_prefix, tool, outcome, eval_mark, args_summary, tables, client_ip);
      `);
      const plan = mem
        .prepare(`EXPLAIN QUERY PLAN ${GOVERNANCE_AGENT_P95_SQL}`)
        .all("2026-01-01", "2026-01-02") as Array<{ detail: string }>;
      const planText = plan.map((row) => row.detail).join(" | ");
      expect(planText).not.toMatch(/SCAN\s+access_log\b/i);
      expect(planText).toMatch(/USING INDEX idx_al_(ts|ts_duration)/);
      mem.close();
    } finally {
      resetAuditDbForTests();
      resetEvalDb();
      resetGovernanceUsageCachesForTests();
      for (const [key, value] of [
        ["KTX_PROJECT_ROOT", saved.root],
        ["LUCY_CONTENT_ROOT", saved.content],
        ["LUCY_AUDIT_DB", saved.db],
        ["LUCY_EVAL_DB", saved.eval]
      ] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      await rm(projectRoot, { recursive: true, force: true });
    }
  });

  it("reconciliation batched keyset iteration and streaming as-of S proof match the sync selection", async () => {
    const db = new Database(":memory:");
    db.exec(`
      CREATE TABLE access_log (
        id INTEGER PRIMARY KEY, ts TEXT NOT NULL, user_id TEXT, tool TEXT, request_id TEXT,
        outcome TEXT, decision_reason TEXT, error_detail TEXT, duration_ms INTEGER,
        response_row_count INTEGER, lucy_turn_id TEXT, lucy_session_id TEXT, lucy_platform TEXT,
        token_hash_prefix TEXT, attempt_id TEXT, parent_attempt_id TEXT, association_status TEXT,
        effective_turn_id TEXT, original_turn_id TEXT, event_type TEXT,
        credential_principal_id TEXT, turn_wall_clock_ms INTEGER, primary_status TEXT,
        authorization_status TEXT, execution_status TEXT, delivery_status TEXT, ledger_seq INTEGER
      );
      CREATE TABLE access_log_sources (id INTEGER PRIMARY KEY, access_log_id INTEGER, ledger_seq INTEGER);
      CREATE TABLE access_log_attribution_mutations (
        id INTEGER PRIMARY KEY, access_log_id INTEGER, ledger_seq INTEGER,
        before_turn_id TEXT, before_association_status TEXT
      );
      CREATE TABLE access_log_asof_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO access_log_asof_meta (key, value) VALUES ('attribution_journal_baseline_seq', '5');
      CREATE TABLE association_revisions (id INTEGER PRIMARY KEY, original_turn_id TEXT, ledger_seq INTEGER);
    `);
    const insert = db.prepare(
      `INSERT INTO access_log (id, ts, user_id, tool, lucy_turn_id, association_status, ledger_seq)
       VALUES (?, ?, ?, 'lucy_query', ?, ?, ?)`
    );
    const rows = [
      [3, "2026-10-19T00:00:03.000Z", "agent-1", "turn_a", "confirmed", 50],
      [1, "2026-10-19T00:00:01.000Z", "agent-1", "turn_b", "confirmed", 10],
      [2, "2026-10-19T00:00:02.000Z", "agent-1", "turn_a", "confirmed", 60],
      [4, "2026-10-19T00:00:04.000Z", "agent-1", "turn_a", "confirmed", null],
      [5, "2026-10-19T00:00:05.000Z", "agent-2", "turn_c", "confirmed", 20],
      [6, "2026-10-19T00:00:06.000Z", "agent-1", "turn_a", "confirmed", 70],
      [7, "2026-10-19T00:00:07.000Z", "agent-1", "turn_a", "confirmed", null]
    ] as const;
    for (const row of rows) insert.run(...row);
    // A post-S attribution mutation that must be replayed (>= S), and a late source excluded.
    db.prepare(
      `INSERT INTO access_log_attribution_mutations (id, access_log_id, ledger_seq, before_turn_id, before_association_status)
       VALUES (1, 2, 100, 'turn_before', 'confirmed')`
    ).run();
    db.prepare(`INSERT INTO access_log_sources (id, access_log_id, ledger_seq) VALUES (1, 1, 10), (2, 2, 101)`).run();
    db.prepare(`INSERT INTO association_revisions (id, original_turn_id, ledger_seq) VALUES (1, 'turn_a', 101)`).run();

    const options = {
      where: "user_id = ?",
      params: ["agent-1"],
      rowBound: 100,
      watermarkSeq: 100
    };
    const context = { watermarkSeq: 100 } as unknown as ReconciliationContext;
    const syncSelection = selectAccessLogRows(db, options);
    const batchedSelection = await selectAccessLogRowsBatched(db, { ...options, batchSize: 2 });
    expect(batchedSelection.rows).toEqual(syncSelection.rows);
    // ledger_seq IS NULL rows (4, 7) are outside the S view (unplaceable).
    expect(batchedSelection.rows.map((row) => row.id)).toEqual([1, 2, 3, 6]);

    const columns = new Set<string>(ACCESS_LOG_SELECT_COLUMNS);
    const unplaceableSync = (db
      .prepare(
        `SELECT id FROM access_log WHERE (user_id = ?) AND ledger_seq IS NULL ORDER BY id ASC`
      )
      .all("agent-1") as Array<{ id: number }>).map((row) => Number(row.id));
    const unplaceableBatched = await collectUnplaceableRowIdsBatched(db, {
      where: "user_id = ?",
      params: ["agent-1"],
      columns,
      batchSize: 1
    });
    expect(unplaceableBatched).toEqual(unplaceableSync);
    expect(unplaceableBatched).toEqual([4, 7]);

    const syncProof = proveAsOfSForSelection(
      db,
      context,
      syncSelection.rows,
      unplaceableSync
    );
    const streamedProof = await accumulateAsOfProofForBatches({
      db,
      context,
      unplaceableRowIds: unplaceableBatched,
      batches: iterateAccessLogRowsBatched(db, { ...options, batchSize: 2 })
    });
    expect(streamedProof).toEqual(syncProof);
    // Replay made the post-S mutation admissible; the late source is excluded.
    expect(streamedProof.missingSets.revisions).not.toContain(
      "attribution_mutation_after_bound:1"
    );
    expect(streamedProof.ok).toBe(false);
    expect(streamedProof.missingSets.revisions).toContain(
      "association_revision_after_bound:1"
    );
    const scopeRows = batchedSelection.rows as AccessLogRow[];
    expect(scopeRows.every((row) => row.user_id === "agent-1")).toBe(true);
    db.close();
  });

  it("reconciliation keyset SQL uses idx_al_ts and never full-table scans access_log", async () => {
    const db = new Database(":memory:");
    db.exec(`
      CREATE TABLE access_log (
        id INTEGER PRIMARY KEY,
        ts TEXT NOT NULL,
        ledger_seq INTEGER
      );
      CREATE INDEX idx_al_ts ON access_log(ts);
      CREATE INDEX idx_al_ledger_seq ON access_log(ledger_seq);
    `);
    const insert = db.prepare(
      `INSERT INTO access_log (id, ts, ledger_seq) VALUES (?, ?, ?)`
    );
    db.transaction(() => {
      for (let index = 1; index <= 40; index += 1) {
        insert.run(
          index,
          new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
          index
        );
      }
    })();
    db.exec("ANALYZE");

    const start = new Date(Date.UTC(2026, 0, 1, 0, 0, 0)).toISOString();
    const end = new Date(Date.UTC(2026, 0, 1, 0, 1, 0)).toISOString();
    const captured: Array<{ sql: string; args: unknown[] }> = [];
    const originalPrepare = db.prepare.bind(db);
    (db as unknown as { prepare: (sql: string) => unknown }).prepare = (sql: string) => {
      const statement = originalPrepare(sql);
      const originalAll = statement.all.bind(statement);
      (statement as unknown as { all: (...args: unknown[]) => unknown }).all = (
        ...args: unknown[]
      ) => {
        captured.push({ sql, args });
        return originalAll(...args);
      };
      return statement;
    };
    try {
      await selectAccessLogRowsBatched(db, {
        where: "ts >= ? AND ts < ?",
        params: [start, end],
        rowBound: 100,
        watermarkSeq: 100,
        batchSize: 2
      });
      await collectUnplaceableRowIdsBatched(db, {
        where: "ts >= ? AND ts < ?",
        params: [start, end],
        columns: new Set<string>(ACCESS_LOG_SELECT_COLUMNS),
        batchSize: 2
      });
    } finally {
      (db as unknown as { prepare: typeof originalPrepare }).prepare = originalPrepare;
    }

    const unique = new Map<string, unknown[]>();
    for (const entry of captured) {
      if (/\bFROM access_log\b/i.test(entry.sql)) unique.set(entry.sql, entry.args);
    }
    expect([...unique.keys()].some((sql) => /ledger_seq\s*<=\s*\?/.test(sql))).toBe(true);
    expect([...unique.keys()].some((sql) => /ledger_seq\s+IS\s+NULL/i.test(sql))).toBe(true);
    for (const [sql, args] of unique) {
      const planRows = originalPrepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args) as Array<{
        detail: string;
      }>;
      const planText = planRows.map((row) => row.detail).join(" | ");
      expect(planText, sql).toContain("USING INDEX idx_al_ts");
      expect(planText, sql).not.toMatch(/\bSCAN\s+access_log\b/i);
    }

    // REQ-0314 PR2 ASPG-11: `COUNT(*) WHERE ledger_seq <= ?` must ride the
    // covering ledger_seq index instead of a 1M-row full scan.
    const countPlan = (
      originalPrepare("EXPLAIN QUERY PLAN SELECT COUNT(*) AS c FROM access_log WHERE ledger_seq <= ?").all(
        100
      ) as Array<{ detail: string }>
    )
      .map((row) => row.detail)
      .join(" | ");
    expect(countPlan).toContain("COVERING INDEX idx_al_ledger_seq");
    expect(countPlan).toMatch(/SEARCH\s+access_log/);
    expect(countPlan).not.toMatch(/\bSCAN\s+access_log\b/i);
    db.close();
  });
});

// ─── PR2 R2 residual-defect EXPLAIN guardrails ─────────────────────────────

describe("PR2 scale fix EXPLAIN QUERY PLAN guardrails", () => {
  it("ASPG-10 v1 linked-handshake queries use indexes and never SCAN access_log", async () => {
    const {
      LINKED_HANDSHAKE_TURN_QUERY_SQL,
      LINKED_HANDSHAKE_INFERRED_QUERY_SQL
    } = await import("../admin/audit.js");
    const db = new Database(":memory:");
    db.exec(`
      CREATE TABLE access_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts TEXT,
        tool TEXT,
        lucy_turn_id TEXT,
        association_status TEXT
      );
      CREATE INDEX idx_al_lucy_turn_id ON access_log(lucy_turn_id);
      CREATE TABLE inferred_turn_access_logs (
        inferred_turn_id TEXT NOT NULL,
        access_log_id INTEGER NOT NULL,
        PRIMARY KEY (inferred_turn_id, access_log_id)
      );
      CREATE TABLE access_log_sources (
        id INTEGER PRIMARY KEY,
        access_log_id INTEGER,
        ledger_seq INTEGER
      );
    `);
    const payload = JSON.stringify(["lucy_turn_1", "inf_2"]);
    const turnPlan = (
      db.prepare(`EXPLAIN QUERY PLAN ${LINKED_HANDSHAKE_TURN_QUERY_SQL}`).all(payload) as Array<{
        detail: string;
      }>
    )
      .map((row) => row.detail)
      .join(" | ");
    expect(turnPlan).toContain("SEARCH access_log USING INDEX idx_al_lucy_turn_id");
    expect(turnPlan).not.toMatch(/\bSCAN\s+access_log\b/i);

    const inferredPlan = (
      db
        .prepare(`EXPLAIN QUERY PLAN ${LINKED_HANDSHAKE_INFERRED_QUERY_SQL}`)
        .all(payload) as Array<{ detail: string }>
    )
      .map((row) => row.detail)
      .join(" | ");
    expect(inferredPlan).toMatch(/SEARCH\s+ital\s+USING (COVERING )?INDEX/);
    expect(inferredPlan).toContain("SEARCH al USING INTEGER PRIMARY KEY");
    expect(inferredPlan).not.toMatch(/\bSCAN\s+access_log\b/i);
    db.close();
  });

  it("ASPG-10 v2 windowed keyset query drives from idx_al_ts, never PK/id scan", () => {
    const db = new Database(":memory:");
    db.exec(`
      CREATE TABLE access_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts TEXT NOT NULL,
        user_id TEXT,
        ledger_seq INTEGER
      );
      CREATE INDEX idx_al_ts ON access_log(ts);
      CREATE INDEX idx_al_ledger_seq ON access_log(ledger_seq);
    `);
    const firstPlan = (
      db
        .prepare(
          `EXPLAIN QUERY PLAN
           SELECT id, ts, user_id FROM access_log
            WHERE ts >= ? AND ts <= ? AND +ledger_seq <= ?
            ORDER BY ts ASC, id ASC LIMIT ?`
        )
        .all("2026-01-01", "2026-01-02", 100, 250) as Array<{ detail: string }>
    )
      .map((row) => row.detail)
      .join(" | ");
    expect(firstPlan).toContain("USING INDEX idx_al_ts");
    expect(firstPlan).toMatch(/SEARCH\s+access_log\s+USING INDEX idx_al_ts/i);
    expect(firstPlan).not.toMatch(/\bSCAN\s+access_log\b/i);

    const cursorPlan = (
      db
        .prepare(
          `EXPLAIN QUERY PLAN
           SELECT id, ts, user_id FROM access_log
            WHERE ts >= ? AND ts <= ? AND +ledger_seq <= ?
              AND (ts > ? OR (ts = ? AND id > ?))
            ORDER BY ts ASC, id ASC LIMIT ?`
        )
        .all("2026-01-01", "2026-01-02", 100, "2026-01-01T12:00:00Z", "2026-01-01T12:00:00Z", 5, 250) as Array<{
        detail: string;
      }>
    )
      .map((row) => row.detail)
      .join(" | ");
    expect(cursorPlan).toContain("SEARCH access_log USING INDEX idx_al_ts (ts>? AND ts<?)");
    expect(cursorPlan).not.toMatch(/\bSCAN\s+access_log\b/i);
    db.close();
  });

  it("ASPG-11 eval monitor field uses partial covering index on the bulk path", async () => {
    const { buildMonitorFieldSql } = await import("../eval/monitor-field-core.js");
    const db = new Database(":memory:");
    db.exec(`
      CREATE TABLE access_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts TEXT NOT NULL,
        user_agent TEXT,
        outcome TEXT,
        tool TEXT,
        eval_mark INTEGER,
        args_summary TEXT,
        role_ids TEXT
      );
      CREATE INDEX idx_al_monitor_field
        ON access_log(ts, role_ids, user_agent, outcome, tool, eval_mark)
        WHERE role_ids IS NOT NULL AND role_ids <> '';
    `);
    const bulkSql = buildMonitorFieldSql(1);
    expect(bulkSql).toContain("role_ids IS NOT NULL AND role_ids <> ''");
    const bulkPlan = (
      db.prepare(`EXPLAIN QUERY PLAN ${bulkSql}`).all("2026-01-01", "%role_finance%") as Array<{
        detail: string;
      }>
    )
      .map((row) => row.detail)
      .join(" | ");
    expect(bulkPlan).toContain("COVERING INDEX idx_al_monitor_field");
    expect(bulkPlan).not.toMatch(/\bSCAN\s+access_log\b/i);

    const evalMarkSql = buildMonitorFieldSql(1, "eval_mark_probe_check");
    const evalMarkPlan = (
      db
        .prepare(`EXPLAIN QUERY PLAN ${evalMarkSql}`)
        .all("2026-01-01", "%role_finance%") as Array<{ detail: string }>
    )
      .map((row) => row.detail)
      .join(" | ");
    expect(evalMarkPlan).toContain("USING INDEX idx_al_monitor_field");
    expect(evalMarkPlan).not.toMatch(/\bSCAN\s+access_log\b/i);
    db.close();
  });
});

// ─── PR2 R3 inquiry-pack full-table-scan fix ───────────────────────────────

describe("R3 inquiry-pack matched-id temp table (no 1M-row access_log scan)", () => {
  function seedInquiryPackDb() {
    const db = new Database(":memory:");
    db.exec(`
      CREATE TABLE access_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts TEXT NOT NULL,
        user_id TEXT NOT NULL,
        tool TEXT NOT NULL,
        lucy_turn_id TEXT
      );
      CREATE INDEX idx_al_lucy_turn_id ON access_log(lucy_turn_id);
      CREATE TABLE inferred_turn_access_logs (
        inferred_turn_id TEXT NOT NULL,
        access_log_id INTEGER NOT NULL,
        PRIMARY KEY (inferred_turn_id, access_log_id)
      );
    `);
    const insLog = db.prepare(
      "INSERT INTO access_log (ts, user_id, tool, lucy_turn_id) VALUES (?, ?, ?, ?)"
    );
    const insLink = db.prepare(
      "INSERT OR IGNORE INTO inferred_turn_access_logs (inferred_turn_id, access_log_id) VALUES (?, ?)"
    );
    // Direct match, inferred-only match, both (must be deduped), tie on ts, out-of-order ids.
    insLog.run("2026-12-01T00:00:01Z", "u1", "lucy_query", "lucy_1"); // 1 direct
    insLog.run("2026-12-01T00:00:02Z", "u1", "lucy_query", "lucy_x"); // 2 inferred
    insLog.run("2026-12-01T00:00:03Z", "u1", "lucy_query", "lucy_1"); // 3 both
    insLog.run("2026-12-01T00:00:03Z", "u1", "lucy_query", "lucy_1"); // 4 both, ts tie
    insLog.run("2026-12-01T00:00:04Z", "u2", "lucy_query", "lucy_other"); // 5 unrelated
    insLog.run("2026-12-01T00:00:05Z", "u2", "lucy_query", null); // 6 NULL turn
    insLog.run("2026-12-01T00:00:06Z", "u2", "lucy_query", "inf_1"); // 7 inferred
    insLink.run("inf_1", 2);
    insLink.run("inf_1", 3);
    insLink.run("inf_1", 4);
    insLink.run("inf_1", 7);
    return db;
  }

  it("iterateInquiryPackCallRowsBatches yields identical deduped rows ordered (ts DESC, id DESC)", async () => {
    const { iterateInquiryPackCallRowsBatches, selectInquiryPackCallRows } = await import(
      "../admin/audit-inquiry-pack-rows.js"
    );
    const db = seedInquiryPackDb();
    const turnIds = ["lucy_1", "inf_1"];
    const expected = selectInquiryPackCallRows(db, { conditions: [], params: {} }, turnIds);
    expect(expected.map((r) => r.id)).toEqual([7, 4, 3, 2, 1]);

    for (const batchSize of [1, 2, 3, 100]) {
      const batched: Array<{ id: number }> = [];
      for (const batch of iterateInquiryPackCallRowsBatches(
        db,
        { conditions: [], params: {} },
        turnIds,
        batchSize
      )) {
        expect(batch.length).toBeLessThanOrEqual(batchSize);
        batched.push(...batch);
      }
      expect(batched).toEqual(expected);
    }

    // Extra filter + empty-string inquiry id semantics still hold through batching.
    const emptyExpected = selectInquiryPackCallRows(
      db,
      { conditions: ["user_id = @user"], params: { user: "u1" } },
      ["", "lucy_1"]
    );
    const emptyBatched: Array<{ id: number }> = [];
    for (const batch of iterateInquiryPackCallRowsBatches(
      db,
      { conditions: ["user_id = @user"], params: { user: "u1" } },
      ["", "lucy_1"],
      2
    )) {
      emptyBatched.push(...batch);
    }
    expect(emptyBatched).toEqual(emptyExpected);
    expect(emptyBatched.map((r) => r.id)).toEqual([4, 3, 1]);
    db.close();
  });

  it("both INSERT OR IGNORE statements use indexes and never SCAN access_log", async () => {
    const {
      INQUIRY_PACK_REPORTED_TURN_INSERT_SQL,
      INQUIRY_PACK_INFERRED_TURN_INSERT_SQL
    } = await import("../admin/audit-inquiry-pack-rows.js");
    const db = seedInquiryPackDb();
    db.exec(`
      CREATE TEMP TABLE inquiry_pack_turn_ids (id TEXT PRIMARY KEY) WITHOUT ROWID;
      CREATE TEMP TABLE inquiry_pack_matched_ids (access_log_id INTEGER PRIMARY KEY) WITHOUT ROWID;
      INSERT INTO temp.inquiry_pack_turn_ids (id) VALUES ('lucy_1'), ('inf_1');
    `);
    const plan = (sql: string) =>
      (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as Array<{ detail: string }>)
        .map((row) => row.detail)
        .join(" | ");

    const reportedPlan = plan(INQUIRY_PACK_REPORTED_TURN_INSERT_SQL);
    expect(reportedPlan).toContain("idx_al_lucy_turn_id");
    expect(reportedPlan).not.toMatch(/\bSCAN\s+access_log\b/i);

    const inferredPlan = plan(INQUIRY_PACK_INFERRED_TURN_INSERT_SQL);
    // `ital` may be scanned via its covering PK index; what matters is the turn-id probe
    // and that `access_log` is never touched at all.
    expect(inferredPlan).toMatch(/ital/);
    expect(inferredPlan).not.toMatch(/\bSCAN\s+access_log\b/i);
    db.close();
  });

  it("R5: batched call-row query CROSS JOIN drives from the temp matched-id table (no access_log scan)", async () => {
    const { iterateInquiryPackCallRowsBatches } = await import(
      "../admin/audit-inquiry-pack-rows.js"
    );
    const db = seedInquiryPackDb();
    // The R5 regression had `idx_al_ts` present; without it the old plain JOIN
    // still planned a full `SCAN access_log`. Add the index so the plan check
    // mirrors production shape.
    db.exec("CREATE INDEX idx_al_ts ON access_log(ts)");
    const captured: Array<{ sql: string; params: unknown }> = [];
    const originalPrepare = db.prepare.bind(db);
    (db as unknown as { prepare: (sql: string) => unknown }).prepare = (sql: string) => {
      const statement = originalPrepare(sql);
      const originalAll = statement.all.bind(statement);
      (statement as unknown as { all: (...args: unknown[]) => unknown }).all = (params: unknown) => {
        if (/FROM temp\.inquiry_pack_matched_ids m\b/.test(sql)) captured.push({ sql, params });
        return originalAll(params);
      };
      return statement;
    };
    try {
      const ids: number[] = [];
      for (const batch of iterateInquiryPackCallRowsBatches(
        db,
        { conditions: [], params: {} },
        ["lucy_1", "inf_1"],
        2
      )) {
        ids.push(...batch.map((row) => Number(row.id)));
      }
      expect(ids).toEqual([7, 4, 3, 2, 1]);
    } finally {
      (db as unknown as { prepare: typeof originalPrepare }).prepare = originalPrepare;
    }
    // First page + cursor page both went through the pinned-join SQL.
    expect(captured.length).toBeGreaterThanOrEqual(2);
    for (const { sql, params } of captured) {
      expect(sql).toContain("CROSS JOIN access_log ON access_log.id = m.access_log_id");
      expect(sql).toMatch(/ORDER BY access_log\.ts DESC, access_log\.id DESC/);
      const planRows = originalPrepare(`EXPLAIN QUERY PLAN ${sql}`).all(params) as Array<{
        detail: string;
      }>;
      const planText = planRows.map((row) => row.detail).join(" | ");
      expect(planText, sql).toMatch(/SCAN\s+(?:m|temp\.inquiry_pack_matched_ids)/i);
      expect(planText, sql).toContain("SEARCH access_log USING INTEGER PRIMARY KEY");
      expect(planText, sql).not.toMatch(/\bSCAN\s+access_log\b/i);
      expect(planText, sql).not.toContain("idx_al_ts");
    }
    db.close();
  });
});

// ─── PR2 R4 surgical fixes: access-map unconfirmed index + turnId fast export ─

function captureAuditDb(db: Database.Database): {
  db: Database.Database;
  sqls: string[];
  arrayPayloads: string[];
} {
  const sqls: string[] = [];
  const arrayPayloads: string[] = [];
  const recordPayloads = (params: unknown[]): void => {
    for (const param of params) {
      if (typeof param === "string" && param.trimStart().startsWith("[")) {
        arrayPayloads.push(param);
      }
    }
  };
  const proxy = new Proxy(db, {
    get(target, prop) {
      if (prop === "prepare") {
        return (sql: string) => {
          sqls.push(sql);
          const stmt = target.prepare(sql) as unknown as Record<string, unknown>;
          return new Proxy(stmt, {
            get(stmtTarget, stmtProp) {
              const stmtValue = Reflect.get(stmtTarget, stmtProp, stmtTarget);
              if (stmtProp === "all" || stmtProp === "run" || stmtProp === "get") {
                return (...params: unknown[]) => {
                  recordPayloads(params);
                  return (stmtValue as (...args: unknown[]) => unknown).apply(stmtTarget, params);
                };
              }
              return typeof stmtValue === "function"
                ? (stmtValue as (...args: unknown[]) => unknown).bind(stmtTarget)
                : stmtValue;
            }
          });
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    }
  }) as Database.Database;
  return { db: proxy, sqls, arrayPayloads };
}

describe("R4 surgical fixes — access-map unconfirmed scan + turnId fast export", () => {
  const WINDOW_START = "2026-10-18T00:00:00.000Z";
  const WINDOW_END = "2026-10-25T00:00:00.000Z";
  const ROW_TS = "2026-10-19T00:00:00.000Z";

  function seedEchoFixture(db: Database.Database) {
    const insertTurn = db.prepare(
      `INSERT INTO conversation_turns (turn_id, question_source, question_summary)
       VALUES (?, 'reported_tool', ?)`
    );
    for (const turnId of ["t1", "t3", "t4", "t6"]) {
      insertTurn.run(turnId, `question ${turnId}`);
    }
    const insertInferred = db.prepare(
      `INSERT INTO inferred_turns (inferred_turn_id, question_summary) VALUES (?, ?)`
    );
    insertInferred.run("inf_1", "normal inferred question");
    insertInferred.run("inf_sv", `${SESSION_VISIT_SUMMARY_PREFIX}client`);
    const insertLog = db.prepare(
      `INSERT INTO access_log (ts, user_id, tool, outcome, association_status, lucy_turn_id)
       VALUES (?, 'agent_a', ?, 'allow', ?, ?)`
    );
    const insertSource = db.prepare(
      `INSERT INTO access_log_sources (access_log_id, connection_id, schema_name, source_name)
       VALUES (?, 'mysql_main', 'finance', 'orders')`
    );
    const insertLink = db.prepare(
      `INSERT INTO inferred_turn_access_logs (inferred_turn_id, access_log_id) VALUES (?, ?)`
    );
    const addRow = (
      tool: string,
      association: string | null,
      turn: string | null,
      options: { source?: boolean; inferredTurn?: string } = {}
    ): number => {
      const id = Number(
        insertLog.run(ROW_TS, tool, association, turn).lastInsertRowid
      );
      if (options.source !== false) insertSource.run(id);
      if (options.inferredTurn) insertLink.run(options.inferredTurn, id);
      return id;
    };
    const ids = {
      confirmed: addRow("lucy_query", "confirmed", "t1"),
      unconfirmedQueryReal: addRow("lucy_query", "candidate", "t3"),
      ask: addRow("lucy_begin_question", "candidate", "t4"),
      inferredQuery: addRow("lucy_query", null, null, { inferredTurn: "inf_1" }),
      connect: addRow("initialize", "candidate", "t6"),
      unresolved: addRow("lucy_query", "candidate", null),
      sessionVisit: addRow("lucy_query", "candidate", null, { inferredTurn: "inf_sv" })
    };
    // Unconfirmed row with no access_log_sources (must not be a candidate).
    addRow("lucy_query", "candidate", "t3", { source: false });
    return ids;
  }

  function baseFilter(
    accessGrade: string,
    inquiryKind: EchoFilter["inquiryKind"]
  ): EchoFilter {
    return {
      window: { startIso: WINDOW_START, endIso: WINDOW_END },
      trust: "confirmed",
      inquiryKind,
      accessGrade,
      tokenLabel: null
    };
  }

  it("loadCandidateRowsWithSources uses idx_al_ts for unconfirmed and idx_al_assoc_ts for confirmed", () => {
    const db = createAccessMapDb();
    db.exec(`
      CREATE INDEX idx_al_ts ON access_log(ts);
      CREATE INDEX idx_al_assoc_ts ON access_log(association_status, ts, id);
      CREATE INDEX idx_als_log ON access_log_sources(access_log_id);
    `);
    seedEchoFixture(db);

    const filter = baseFilter("all", "all");
    const unconfirmed = captureAuditDb(db);
    const unconfirmedRows = loadCandidateRowsWithSources(
      filter,
      unconfirmed.db as unknown as Parameters<typeof loadCandidateRowsWithSources>[1],
      "unconfirmed"
    );
    expect(unconfirmedRows).toHaveLength(6);
    const unconfirmedSql = unconfirmed.sqls.find((sql) => sql.includes("FROM access_log al"));
    expect(unconfirmedSql).toBeDefined();
    expect(unconfirmedSql).toContain("INDEXED BY idx_al_ts");
    expect(unconfirmedSql).not.toContain("idx_al_assoc_ts");
    const unconfirmedPlan = db
      .prepare(`EXPLAIN QUERY PLAN ${unconfirmedSql!}`)
      .all(WINDOW_START, WINDOW_END) as Array<{ detail: string }>;
    const unconfirmedPlanText = unconfirmedPlan.map((row) => row.detail).join(" | ");
    expect(unconfirmedPlanText).toMatch(/SEARCH al USING INDEX idx_al_ts/i);
    expect(unconfirmedPlanText).not.toMatch(/idx_al_assoc_ts/i);
    expect(unconfirmedPlanText).not.toMatch(/\bSCAN al\b/i);

    const confirmed = captureAuditDb(db);
    const confirmedRows = loadCandidateRowsWithSources(
      filter,
      confirmed.db as unknown as Parameters<typeof loadCandidateRowsWithSources>[1],
      "confirmed"
    );
    expect(confirmedRows).toHaveLength(1);
    const confirmedSql = confirmed.sqls.find((sql) => sql.includes("FROM access_log al"));
    expect(confirmedSql).toContain("INDEXED BY idx_al_assoc_ts");
    const confirmedPlanText = (db
      .prepare(`EXPLAIN QUERY PLAN ${confirmedSql!}`)
      .all(WINDOW_START, WINDOW_END) as Array<{ detail: string }>)
      .map((row) => row.detail)
      .join(" | ");
    expect(confirmedPlanText).toMatch(/SEARCH al USING INDEX idx_al_assoc_ts/i);
    db.close();
  });

  it("countUnconfirmedCalls pre-filters accessGrade before resolveTurnsBatch with identical counts", () => {
    const db = createAccessMapDb();
    seedEchoFixture(db);

    const legacyCount = (filter: EchoFilter): number => {
      const candidates = loadCandidateRowsWithSources(filter, db, "unconfirmed");
      const turnsById =
        filter.inquiryKind === "all"
          ? null
          : resolveTurnsBatch(
              candidates.map((row) => ({ id: row.id, lucyTurnId: row.lucyTurnId })),
              db
            );
      const ids = new Set<string>();
      for (const row of candidates) {
        if (!row.id) continue;
        if (!passesAccessGrade(row.tool, filter.accessGrade)) continue;
        if (filter.inquiryKind !== "all") {
          const turn = turnsById?.get(row.id) ?? null;
          if (turn == null) continue;
          if (!inquiryKindMatches(inquiryKindOfTurn(turn), filter.inquiryKind)) continue;
        }
        ids.add(row.id);
      }
      return ids.size;
    };

    const grades = ["all", "query", "exclude_connect", "ask", "connect"];
    const kinds: EchoFilter["inquiryKind"][] = [
      "all",
      "management",
      "real",
      "unreported_query",
      "session_visit"
    ];
    for (const accessGrade of grades) {
      for (const inquiryKind of kinds) {
        const filter = baseFilter(accessGrade, inquiryKind);
        expect(countUnconfirmedCalls(filter, db)).toBe(legacyCount(filter));
      }
    }
    expect(countUnconfirmedCalls(baseFilter("all", "all"), db)).toBe(6);
    expect(countUnconfirmedCalls(baseFilter("query", "management"), db)).toBe(2);
    expect(countUnconfirmedCalls(baseFilter("query", "real"), db)).toBe(1);
    // ask (t4) and query (t3) both have kind=real; only the connect row is excluded.
    expect(countUnconfirmedCalls(baseFilter("exclude_connect", "real"), db)).toBe(2);

    // Proof of pre-filtering: grade-excluded rows never reach resolveTurnsBatch.
    const capture = captureAuditDb(db);
    expect(
      countUnconfirmedCalls(
        baseFilter("query", "management"),
        capture.db as unknown as Parameters<typeof countUnconfirmedCalls>[1]
      )
    ).toBe(2);
    const flat = capture.arrayPayloads.flatMap((payload) => JSON.parse(payload) as Array<string | number>);
    expect(flat).toContain("t3");
    expect(flat).toEqual(expect.arrayContaining(["inf_1", "inf_sv"]));
    // ask row (turn t4) and connect row (turn t6) are dropped before SQL.
    expect(flat).not.toContain("t4");
    expect(flat).not.toContain("t6");
    for (const row of db.prepare(`SELECT id, tool, lucy_turn_id FROM access_log`).all() as Array<{
      id: number;
      tool: string;
      lucy_turn_id: string | null;
    }>) {
      if (passesAccessGrade(row.tool, "query")) continue;
      expect(flat).not.toContain(row.id);
      if (row.lucy_turn_id) expect(flat).not.toContain(row.lucy_turn_id);
    }
    db.close();
  });

  it("auditTurnExportBatches resolves lucy_/inf_ turnId in the fast SQL path, matching the paged route", async () => {
    const projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-r4-turnid-"));
    const saved = {
      root: process.env.KTX_PROJECT_ROOT,
      content: process.env.LUCY_CONTENT_ROOT,
      db: process.env.LUCY_AUDIT_DB
    };
    try {
      await mkdir(path.join(projectRoot, ".ktx-ui"), { recursive: true });
      await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: []\n", "utf8");
      process.env.KTX_PROJECT_ROOT = projectRoot;
      process.env.LUCY_CONTENT_ROOT = ".";
      process.env.LUCY_AUDIT_DB = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
      resetAuditDbForTests();
      closeAuditDb();
      const db = await getAuditDb();
      const now = Date.now();
      const reportedTarget = "lucy_req0314_t_29999";
      const inferredTarget = "inf_req0314_t_29999";
      const insertInferred = db.prepare(
        `INSERT INTO inferred_turns (
           inferred_turn_id, user_id, started_at, ended_at, call_count, business_call_count,
           tool_summary, source_summary, question_summary, confidence, evidence_json, created_at, updated_at
         ) VALUES (?, 'turns-user', ?, ?, 0, 0, '[]', '[]', ?, 'high', '{}', ?, ?)`
      );
      const isoAgo = (ms: number) => new Date(now - ms).toISOString();
      for (let index = 0; index < 40; index += 1) {
        const at = isoAgo(index * 1000);
        insertInferred.run(`inf_decoy_${index}`, at, at, `inferred ${index}`, at, at);
      }
      const targetAt = isoAgo(120_000);
      insertInferred.run(inferredTarget, targetAt, targetAt, "target inferred", targetAt, targetAt);
      for (let index = 0; index < 40; index += 1) {
        await writeConversationTurn({
          turnId: `lucy_decoy_${index}`,
          userId: "turns-user",
          questionSummary: `reported ${index}`,
          questionSource: "reported_tool"
        });
      }
      await writeConversationTurn({
        turnId: reportedTarget,
        userId: "turns-user",
        questionSummary: "target reported",
        questionSource: "reported_tool"
      });

      for (const target of [reportedTarget, inferredTarget]) {
        const capture = captureAuditDb(db);
        turnListProbe.lastEnrichedTurnCount = -1;
        const collected: string[] = [];
        for await (const batch of auditTurnExportBatches(capture.db, {
          turnId: target,
          user: "turns-user",
          hours: "168"
        })) {
          collected.push(...batch.map((entry) => entry.id));
        }
        expect(collected).toEqual([target]);
        // Fast SQL keyset path ran: exact PK predicates in SQL, no paged window load.
        expect(capture.sqls.some((sql) => sql.includes("turn_id = @turnIdExact"))).toBe(true);
        expect(capture.sqls.some((sql) => sql.includes("inferred_turn_id = @turnIdExact"))).toBe(true);
        // Paged loader (full-window `loadWindowInferredRows/ReportedRows`) ends in a bare
        // `ORDER BY <time> DESC`; the fast path only uses `ORDER BY <time> DESC, id DESC`
        // on the keyset page query plus `WHERE id IN (json_each(...))` id loaders.
        expect(capture.sqls.some((sql) => /ORDER BY started_at DESC\s*$/.test(sql))).toBe(false);
        expect(capture.sqls.some((sql) => /ORDER BY created_at DESC\s*$/.test(sql))).toBe(false);
        expect(turnListProbe.lastEnrichedTurnCount).toBe(-1);
      }

      // Numeric `turnId` is an inquiry serial (`matchesTurnIdFilter`), also SQL-resolved.
      const reportedInquiryNo = (
        db
          .prepare(`SELECT inquiry_no FROM conversation_turns WHERE turn_id = ?`)
          .get(reportedTarget) as { inquiry_no: number }
      ).inquiry_no;
      const numericCollected: string[] = [];
      for await (const batch of auditTurnExportBatches(db, {
        turnId: String(reportedInquiryNo),
        user: "turns-user",
        hours: "168"
      })) {
        numericCollected.push(...batch.map((entry) => entry.id));
      }
      expect(numericCollected).toEqual([reportedTarget]);

      const app = buildServer();
      await app.ready();
      try {
        for (const target of [reportedTarget, inferredTarget]) {
          const response = await request(app.server)
            .get(
              `/api/admin/audit/turns?turnId=${encodeURIComponent(target)}&user=turns-user&hours=168`
            )
            .expect(200);
          const ids = (response.body.data.entries as Array<{ id: string }>).map((entry) => entry.id);
          expect(ids).toEqual([target]);
        }
      } finally {
        await app.close();
      }
    } finally {
      resetAuditDbForTests();
      closeAuditDb();
      for (const [key, value] of [
        ["KTX_PROJECT_ROOT", saved.root],
        ["LUCY_CONTENT_ROOT", saved.content],
        ["LUCY_AUDIT_DB", saved.db]
      ] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      await rm(projectRoot, { recursive: true, force: true });
    }
  }, 30_000);
});

// ─── PR2 R5 surgical fixes: turns export pushed-down UNION ALL keyset ───────

describe("R5 surgical fixes — turns export UNION ALL keyset pushdown", () => {
  it("auditTurnExportBatches pushes cursor+LIMIT into each leg and keeps identical order across batches", async () => {
    const projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-r5-turns-"));
    const saved = {
      root: process.env.KTX_PROJECT_ROOT,
      content: process.env.LUCY_CONTENT_ROOT,
      db: process.env.LUCY_AUDIT_DB
    };
    try {
      await mkdir(path.join(projectRoot, ".ktx-ui"), { recursive: true });
      await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: []\n", "utf8");
      process.env.KTX_PROJECT_ROOT = projectRoot;
      process.env.LUCY_CONTENT_ROOT = ".";
      process.env.LUCY_AUDIT_DB = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
      resetAuditDbForTests();
      closeAuditDb();
      const db = await getAuditDb();
      const base = Date.now() - 24 * 60 * 60 * 1000;
      const ts = (offsetMs: number) => new Date(base + offsetMs).toISOString();
      const insertInferred = db.prepare(
        `INSERT INTO inferred_turns (
           inferred_turn_id, user_id, started_at, ended_at, call_count, business_call_count,
           tool_summary, source_summary, question_summary, confidence, evidence_json, created_at, updated_at
         ) VALUES (?, 'pushdown-user', ?, ?, 0, 0, '[]', '[]', ?, 'high', '{}', ?, ?)`
      );
      const insertReported = db.prepare(
        `INSERT INTO conversation_turns (turn_id, user_id, question_source, question_summary, created_at)
         VALUES (?, 'pushdown-user', 'reported_tool', ?, ?)`
      );
      // Mixed inferred + reported, including cross-table timestamp ties and
      // same-table ties (the `id DESC` tie-breaker must still hold globally).
      const inferredSeed = [
        ["inf_a", 0],
        ["inf_b", 0],
        ["inf_c", 2_000],
        ["inf_d", 4_000],
        ["inf_e", 4_000],
        ["inf_f", 6_000]
      ] as const;
      const reportedSeed = [
        ["rep_a", 0],
        ["rep_b", 1_000],
        ["rep_c", 1_000],
        ["rep_d", 2_000],
        ["rep_e", 4_000],
        ["rep_f", 6_000]
      ] as const;
      for (const [id, offset] of inferredSeed) {
        insertInferred.run(id, ts(offset), ts(offset), `q ${id}`, ts(offset), ts(offset));
      }
      for (const [id, offset] of reportedSeed) {
        insertReported.run(id, `q ${id}`, ts(offset));
      }
      const expected = [
        ...inferredSeed.map(([id, offset]) => ({
          id,
          source: "inferred" as const,
          startedAt: ts(offset)
        })),
        ...reportedSeed.map(([id, offset]) => ({
          id,
          source: "reported" as const,
          startedAt: ts(offset)
        }))
      ].sort((a, b) =>
        a.startedAt === b.startedAt
          ? a.id < b.id
            ? 1
            : a.id > b.id
              ? -1
              : 0
          : a.startedAt < b.startedAt
            ? 1
            : -1
      );

      for (const batchSize of [2, 3, 50]) {
        const capture = captureAuditDb(db);
        const batches: Array<Array<{ id: string; source: string; startedAt: string }>> = [];
        for await (const batch of auditTurnExportBatches(
          capture.db,
          { user: "pushdown-user", hours: "168" },
          batchSize
        )) {
          expect(batch.length).toBeLessThanOrEqual(batchSize);
          batches.push(
            batch.map((entry) => ({
              id: entry.id,
              source: entry.source,
              startedAt: entry.startedAt
            }))
          );
        }
        expect(batches.length).toBe(Math.ceil(expected.length / batchSize));
        expect(batches.flat()).toEqual(expected);
        // Cursor + LIMIT pushed into each leg (not applied to the compound union).
        const pushdownSql = capture.sqls.filter(
          (sql) =>
            sql.includes("FROM inferred_turns") &&
            sql.includes("FROM conversation_turns") &&
            sql.includes("UNION ALL")
        );
        expect(pushdownSql.length).toBeGreaterThan(0);
        for (const sql of pushdownSql) {
          expect(sql).toMatch(
            /ORDER BY\s+started_at DESC,\s*inferred_turn_id DESC\s+LIMIT @limit/
          );
          expect(sql).toMatch(/ORDER BY\s+created_at DESC,\s*turn_id DESC\s+LIMIT @limit/);
          // No cursor/order/limit injected into the outer compound wrapper.
          expect(sql).not.toMatch(/FROM \([\s\S]*UNION ALL[\s\S]*\)\s*WHERE/i);
        }
      }
      db.close();
    } finally {
      resetAuditDbForTests();
      closeAuditDb();
      for (const [key, value] of [
        ["KTX_PROJECT_ROOT", saved.root],
        ["LUCY_CONTENT_ROOT", saved.content],
        ["LUCY_AUDIT_DB", saved.db]
      ] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      await rm(projectRoot, { recursive: true, force: true });
    }
  }, 30_000);
});
