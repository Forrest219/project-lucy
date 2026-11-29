/**
 * REQ-0127 / A1 Task 2 — turns.csv in v2 export pack (TDD).
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { buildExportPackV2 } from "../admin/audit-export-v2";

function sha256Hex(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

function parseStoredZipEntries(zip: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  let offset = 0;
  while (offset + 30 <= zip.length) {
    const sig = zip.readUInt32LE(offset);
    if (sig !== 0x04034b50) break;
    const comp = zip.readUInt16LE(offset + 8);
    const compSize = zip.readUInt32LE(offset + 18);
    const nameLen = zip.readUInt16LE(offset + 26);
    const extraLen = zip.readUInt16LE(offset + 28);
    const name = zip.subarray(offset + 30, offset + 30 + nameLen).toString("utf8");
    const dataStart = offset + 30 + nameLen + extraLen;
    const raw = zip.subarray(dataStart, dataStart + compSize);
    out.set(name, comp === 0 ? raw : raw);
    offset = dataStart + compSize;
  }
  return out;
}

function makeTurnPackDb(): Database.Database {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE access_log_attribution_mutations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      access_log_id INTEGER NOT NULL,
      ledger_seq INTEGER,
      kind TEXT NOT NULL
    );
    CREATE TABLE access_log_asof_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO access_log_asof_meta (key, value) VALUES ('attribution_journal_baseline_seq', '1');
    CREATE TABLE access_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ledger_seq INTEGER,
      ts TEXT NOT NULL,
      user_id TEXT NOT NULL,
      tool TEXT NOT NULL,
      outcome TEXT,
      decision_reason TEXT,
      duration_ms INTEGER,
      response_row_count INTEGER,
      event_type TEXT,
      transport_sub_type TEXT,
      transport_status TEXT,
      authorization_status TEXT,
      execution_status TEXT,
      usability_status TEXT,
      association_status TEXT,
      original_turn_id TEXT,
      effective_turn_id TEXT,
      attempt_id TEXT,
      parent_attempt_id TEXT,
      instance_id TEXT,
      classification_version TEXT,
      lucy_turn_id TEXT,
      permission_snapshot_hash TEXT,
      primary_status TEXT,
      tables TEXT,
      client TEXT,
      client_version TEXT,
      user_agent TEXT,
      reported_client TEXT,
      reported_client_version TEXT
    );
    CREATE TABLE access_log_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      access_log_id INTEGER,
      ts TEXT NOT NULL,
      user_id TEXT NOT NULL,
      connection_id TEXT,
      schema_name TEXT,
      source_name TEXT,
      physical_table TEXT,
      extraction_method TEXT NOT NULL,
      confidence TEXT NOT NULL,
      ledger_seq INTEGER
    );
    CREATE TABLE permission_snapshots (
      hash TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      roles_json TEXT NOT NULL,
      resolved_json TEXT NOT NULL,
      capability_digest TEXT,
      tool_classification_version TEXT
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
    CREATE TABLE conversation_turns (
      turn_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      question_summary TEXT,
      question_preview TEXT,
      question_source TEXT
    );
  `);
  db.prepare(
    `INSERT INTO access_log (ts, user_id, tool, outcome, decision_reason, duration_ms, response_row_count,
            event_type, transport_sub_type, transport_status, authorization_status, execution_status,
            usability_status, association_status, original_turn_id, effective_turn_id, classification_version,
            ledger_seq, lucy_turn_id, permission_snapshot_hash, primary_status)
     VALUES ('2026-11-29T10:00:00Z', 'u1', 'lucy_query', 'ok', 'allowed', 100, 5,
            'tool_call', 'other', 'succeeded', 'allowed', 'succeeded', 'usable',
            'confirmed', 'lucy_turn_a1', 'lucy_turn_a1', 'audit-trust-2026-10-19-r1.v1', 1, 'lucy_turn_a1', 'h1', 'succeeded')`
  ).run();
  db.prepare(
    `INSERT INTO conversation_turns (turn_id, user_id, created_at, question_summary, question_source)
     VALUES ('lucy_turn_a1', 'u1', '2026-11-29T09:00:00Z', 'test question', 'reported')`
  ).run();
  db.prepare(
    `INSERT INTO access_log_sources (access_log_id, ts, user_id, connection_id, schema_name, source_name, physical_table, extraction_method, confidence, ledger_seq)
     VALUES (1, '2026-11-29T10:00:00Z', 'u1', 'main', 'public', 'users', 't.x', 'sql', 'high', 1)`
  ).run();
  db.prepare(
    `INSERT INTO permission_snapshots (hash, created_at, roles_json, resolved_json, capability_digest, tool_classification_version)
     VALUES ('h1', '2026-11-29T10:00:00Z', '[]', '{}', 'digest-1', 'ac-p0-cls-1')`
  ).run();
  return db;
}

const packOpts = {
  mode: "diagnostic" as const,
  confirmDiagnostic: true,
  fixedFilter: {},
  fixedZone: "UTC",
  auditStoreAvailable: true,
  securityStoreAvailable: true,
  classificationVersion: "audit-trust-2026-10-19-r1.v1",
  digestVersion: "audit-trust-2026-10-19-r1.v1",
  ledgerUpperSeq: 2
};

describe("REQ-0127 A1 turns.csv in v2 pack", () => {
  it("zip always includes turns.csv with manifest file hash", async () => {
    const db = makeTurnPackDb();
    const pack = await buildExportPackV2({ ...packOpts, snapshotDb: db });
    const entries = parseStoredZipEntries(pack.zip);
    expect(entries.has("turns.csv")).toBe(true);
    const turnsBuf = entries.get("turns.csv")!;
    expect(turnsBuf.length).toBeGreaterThan(0);
    const meta = pack.manifest.files.find((f) => f.name === "turns.csv");
    expect(meta).toBeDefined();
    expect(meta!.sha256).toBe(sha256Hex(turnsBuf));
    expect(meta!.rowCount).toBeGreaterThanOrEqual(1);
    expect(pack.manifest.integrityVerification.fileHashOk).toBe(true);
  });

  it("turn outside call window is not included when only out-of-window turn ts exists", async () => {
    const db = makeTurnPackDb();
    db.prepare(
      `INSERT INTO conversation_turns (turn_id, user_id, created_at, question_summary, question_source)
       VALUES ('lucy_turn_orphan', 'u1', '2020-01-01T00:00:00Z', 'old orphan', 'reported')`
    ).run();
    const pack = await buildExportPackV2({
      ...packOpts,
      snapshotDb: db,
      fixedFilter: { from: "2026-11-29T00:00:00Z", until: "2026-11-30T00:00:00Z" }
    });
    const turnsText = parseStoredZipEntries(pack.zip).get("turns.csv")!.toString("utf8");
    expect(turnsText).toContain("lucy_turn_a1");
    expect(turnsText).not.toContain("lucy_turn_orphan");
  });
});