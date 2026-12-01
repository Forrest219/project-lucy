/**
 * REQ-0127 / A1 Task 3 — readPrimaryStatus list vs pack + legacy v1 + SC-A1-05.
 */
import { describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import {
  A1_OUT_OF_SCOPE_CHANNELS,
  EXPORT_V2_HEADERS,
  performExportV2
} from "../admin/audit-export-v2";
import {
  countPrimaryStatuses,
  countPrimaryStatusesFromAggregates,
  readPrimaryStatus
} from "../proxy/audit-reconcile";
import { buildTurnCsvForPackExport, V1_EXPORT_PACK_A1_LEGACY } from "../admin/audit";

function makeClassificationDb(): Database.Database {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE access_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ledger_seq INTEGER,
      ts TEXT NOT NULL,
      user_id TEXT NOT NULL,
      tool TEXT NOT NULL,
      outcome TEXT,
      primary_status TEXT,
      event_type TEXT,
      association_status TEXT,
      permission_snapshot_hash TEXT
    );
    CREATE TABLE access_log_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      access_log_id INTEGER,
      ts TEXT NOT NULL,
      user_id TEXT NOT NULL,
      physical_table TEXT,
      extraction_method TEXT NOT NULL,
      confidence TEXT NOT NULL
    );
    CREATE TABLE permission_snapshots (
      hash TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      roles_json TEXT NOT NULL,
      resolved_json TEXT NOT NULL
    );
    CREATE TABLE association_revisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      original_turn_id TEXT NOT NULL,
      effective_association_status TEXT NOT NULL,
      reason TEXT NOT NULL,
      attribution_rule_version TEXT NOT NULL,
      actor_kind TEXT NOT NULL,
      ts TEXT NOT NULL,
      classification_version TEXT NOT NULL,
      UNIQUE(original_turn_id, attribution_rule_version)
    );
    CREATE TABLE audit_maintenance_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL,
      event_type TEXT NOT NULL,
      actor TEXT NOT NULL,
      reason TEXT NOT NULL,
      algorithm_version TEXT NOT NULL,
      scanned INTEGER NOT NULL,
      matched INTEGER NOT NULL,
      updated INTEGER NOT NULL,
      before_digest TEXT NOT NULL,
      after_digest TEXT NOT NULL
    );
  `);
  const insert = db.prepare(
    `INSERT INTO access_log (ts, user_id, tool, outcome, primary_status, event_type, association_status, ledger_seq, permission_snapshot_hash)
     VALUES (?, 'u1', 'lucy_query', ?, ?, 'tool_call', 'confirmed', ?, 'h1')`
  );
  insert.run("2026-11-29T10:00:00Z", "ok", "succeeded", 1);
  insert.run("2026-11-29T10:01:00Z", "denied", "denied", 2);
  insert.run("2026-11-29T10:02:00Z", "ok", null, 3);
  db.prepare(
    `INSERT INTO access_log_sources (access_log_id, ts, user_id, physical_table, extraction_method, confidence)
     VALUES (1, '2026-11-29T10:00:00Z', 'u1', 't.x', 'sql', 'high'),
            (2, '2026-11-29T10:01:00Z', 'u1', 't.x', 'sql', 'high'),
            (3, '2026-11-29T10:02:00Z', 'u1', 't.x', 'sql', 'high')`
  ).run();
  db.prepare(`INSERT INTO permission_snapshots (hash, created_at, roles_json, resolved_json) VALUES ('h1', '2026-11-29T10:00:00Z', '{}', '{}')`).run();
  return db;
}

const threeKeyFilter = {
  from: "2026-11-29T00:00:00Z",
  until: "2026-11-30T00:00:00Z",
  userId: "u1"
};

describe("REQ-0127 A1 classification + gates", () => {
  it("list primaryStatus summary matches pack CSV via readPrimaryStatus (three-key window)", async () => {
    const db = makeClassificationDb();
    const listRows = db
      .prepare(
        `SELECT primary_status, outcome FROM access_log
           WHERE ts >= ? AND ts <= ? AND user_id = ? AND ledger_seq <= ?`
      )
      .all(threeKeyFilter.from, threeKeyFilter.until, threeKeyFilter.userId, 5) as Array<{
      primary_status: string | null;
      outcome: string | null;
    }>;
    const listSummary = countPrimaryStatuses(listRows).counts;

    const pack = await performExportV2({
      mode: "diagnostic",
      confirmDiagnostic: true,
      fixedFilter: threeKeyFilter,
      fixedZone: "UTC",
      projectionLag: 0,
      auditStoreAvailable: true,
      securityStoreAvailable: true,
      snapshotDb: db,
      classificationVersion: "audit-trust-2026-10-19-r1.v1",
      digestVersion: "audit-trust-2026-10-19-r1.v1",
      ledgerUpperSeq: 5
    });
    const lines = pack.csv.trim().split("\n");
    const header = lines[0].split(",");
    const statusIdx = header.indexOf("primary_status");
    expect(statusIdx).toBeGreaterThanOrEqual(0);
    const packRows = lines.slice(1).map((line) => {
      const cols = line.split(",");
      return {
        primary_status: cols[statusIdx] === "" ? null : cols[statusIdx],
        outcome: null as string | null
      };
    });
    const packSummary = countPrimaryStatuses(packRows).counts;
    expect(packSummary).toEqual(listSummary);
    for (const line of lines.slice(1)) {
      const cols = line.split(",");
      const cell = cols[statusIdx];
      if (cell) expect(readPrimaryStatus({ primary_status: cell, outcome: null })).toBeTruthy();
    }

    // Calls list scale path: GROUP BY aggregates must match row-wise countPrimaryStatuses.
    const groups = db
      .prepare(
        `SELECT primary_status, outcome, COUNT(*) AS cnt FROM access_log
           WHERE ts >= ? AND ts <= ? AND user_id = ? AND ledger_seq <= ?
           GROUP BY primary_status, outcome`
      )
      .all(threeKeyFilter.from, threeKeyFilter.until, threeKeyFilter.userId, 5) as Array<{
      primary_status: string | null;
      outcome: string | null;
      cnt: number;
    }>;
    const aggregated = countPrimaryStatusesFromAggregates(groups);
    const rowWise = countPrimaryStatuses(listRows);
    expect(aggregated.counts).toEqual(rowWise.counts);
    expect(aggregated.legacyOutcomeCounts).toEqual(rowWise.legacyOutcomeCounts);
    expect(aggregated.closed).toBe(true);
  });

  it("complete mode fails on projection lag", async () => {
    const db = makeClassificationDb();
    await expect(
      performExportV2({
        mode: "complete",
        fixedFilter: threeKeyFilter,
        fixedZone: "UTC",
        projectionLag: 1,
        auditStoreAvailable: true,
        securityStoreAvailable: true,
        snapshotDb: db,
        classificationVersion: "v1",
        digestVersion: "v1",
        ledgerUpperSeq: 5
      })
    ).rejects.toThrow(/projection_lag/);
  });

  it("SC-A1-05: out_of_scope declares non-main-chain channels", async () => {
    const db = makeClassificationDb();
    const pack = await performExportV2({
      mode: "diagnostic",
      confirmDiagnostic: true,
      fixedFilter: threeKeyFilter,
      fixedZone: "UTC",
      projectionLag: 0,
      auditStoreAvailable: true,
      securityStoreAvailable: true,
      snapshotDb: db,
      classificationVersion: "v1",
      digestVersion: "v1",
      ledgerUpperSeq: 5
    });
    expect(pack.manifest.out_of_scope).toEqual([...A1_OUT_OF_SCOPE_CHANNELS]);
    const csv = pack.csv;
    expect(csv).not.toMatch(/ui_page_views/);
    expect(csv).not.toMatch(/ops-steps/);
    expect(csv.split("\n")[0]).toContain("primary_status");
    expect(EXPORT_V2_HEADERS).toContain("primary_status");
  });

  it("v1 export-pack contract marks legacyExport for A1", () => {
    expect(V1_EXPORT_PACK_A1_LEGACY.legacyExport).toBe(true);
    expect(V1_EXPORT_PACK_A1_LEGACY.a1FormalComplete).toBe(false);
  });

  it("buildTurnCsvForPackExport is exported for v2 pack (no inquiry-pack HTTP)", async () => {
    const db = makeClassificationDb();
    const turns = await buildTurnCsvForPackExport(db, []);
    expect(turns.csv).toMatch(/^问询 ID/);
    expect(turns.rowCount).toBe(0);
  });
});