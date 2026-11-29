/**
 * REQ-0127 / A1 Task 1 — manifest contract keys + empty_scope (TDD).
 */
import { describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import {
  A1_CHAIN_KEYS,
  A1_OUT_OF_SCOPE_CHANNELS,
  performExportV2,
  type ExportV2Manifest
} from "../admin/audit-export-v2";

function makeScopedDb(): Database.Database {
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
  db.prepare(
    `INSERT INTO access_log (ts, user_id, tool, outcome, primary_status, event_type, association_status, ledger_seq, permission_snapshot_hash)
     VALUES ('2026-11-29T10:00:00Z', 'u1', 'lucy_query', 'ok', 'succeeded', 'tool_call', 'confirmed', 1, 'h1')`
  ).run();
  db.prepare(
    `INSERT INTO access_log_sources (access_log_id, ts, user_id, physical_table, extraction_method, confidence)
     VALUES (1, '2026-11-29T10:00:00Z', 'u1', 't.x', 'sql', 'high')`
  ).run();
  db.prepare(`INSERT INTO permission_snapshots (hash, created_at, roles_json, resolved_json) VALUES ('h1', '2026-11-29T10:00:00Z', '{}', '{}')`).run();
  return db;
}

function emptyWindowDb(): Database.Database {
  const db = makeScopedDb();
  db.prepare(`DELETE FROM access_log`).run();
  db.prepare(`DELETE FROM access_log_sources`).run();
  return db;
}

const baseOpts = {
  fixedFilter: {} as { from?: string; until?: string; userId?: string },
  fixedZone: "UTC",
  projectionLag: 0,
  auditStoreAvailable: true,
  securityStoreAvailable: true,
  backupOk: true,
  classificationVersion: "audit-trust-2026-10-19-r1.v1",
  digestVersion: "audit-trust-2026-10-19-r1.v1",
  ledgerUpperSeq: 5
};

describe("REQ-0127 A1 manifest", () => {
  it("manifest includes exportMode, asOf, chainKeys, out_of_scope, diagnosticIncomplete", async () => {
    const db = makeScopedDb();
    const result = await performExportV2({
      ...baseOpts,
      mode: "diagnostic",
      confirmDiagnostic: true,
      snapshotDb: db
    });
    const m: ExportV2Manifest = result.manifest;
    expect(m.exportMode).toBe("diagnostic");
    expect(m.asOf).toBe(5);
    expect(m.ledgerUpperSeq).toBe(5);
    expect(m.asOf).toBe(m.ledgerUpperSeq);
    expect(m.chainKeys).toEqual(A1_CHAIN_KEYS);
    expect(m.out_of_scope).toEqual([...A1_OUT_OF_SCOPE_CHANNELS]);
    expect(Array.isArray(m.diagnosticIncomplete)).toBe(true);
  });

  it("empty diagnostic window includes empty_scope in diagnosticIncomplete", async () => {
    const db = emptyWindowDb();
    const result = await performExportV2({
      ...baseOpts,
      mode: "diagnostic",
      confirmDiagnostic: true,
      snapshotDb: db
    });
    expect(result.diagnosticIncomplete).toContain("empty_scope");
    expect(result.manifest.diagnosticIncomplete).toContain("empty_scope");
    expect(result.manifest.combinedComplete).toBe(false);
  });

  it("combinedComplete is factual, not mode===complete echo", async () => {
    const db = emptyWindowDb();
    await expect(
      performExportV2({
        ...baseOpts,
        mode: "complete",
        snapshotDb: db
      })
    ).rejects.toThrow();
    const diagnostic = await performExportV2({
      ...baseOpts,
      mode: "diagnostic",
      confirmDiagnostic: true,
      snapshotDb: db
    });
    expect(diagnostic.mode).toBe("diagnostic");
    expect(diagnostic.manifest.exportMode).toBe("diagnostic");
    expect(diagnostic.manifest.combinedComplete).toBe(false);
  });
});