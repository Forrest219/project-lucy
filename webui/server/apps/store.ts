/**
 * REQ-0393 (A1, ADJ-036 D3b & Q6.1): Durable SQLite WAL store & conservative recovery manager
 * for pure-static personal HTML snapshot hosting.
 *
 * Uses ONLY async `node:fs/promises` (complies with server-sync-io-gate.mjs).
 */

import Database from "better-sqlite3";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  APP_HOSTING_SCHEMA_VERSION,
  type AuthoritativeReportRecord
} from "./config.js";

export type InstanceMeta = {
  instanceId: string;
  instanceGeneration: number;
  schemaVersion: number;
  revocationEpoch: number;
  recoveryAnchor: string;
  recoveryFrozen: boolean;
  recoveryReason: string | null;
};

export type RecoveryCheckResult = {
  continuityOk: boolean;
  frozen: boolean;
  retiredCount: number;
  reason: string | null;
  observedAnchor: string;
};

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS app_instance_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  instance_id TEXT NOT NULL,
  instance_generation INTEGER NOT NULL,
  schema_version INTEGER NOT NULL,
  revocation_epoch INTEGER NOT NULL,
  recovery_anchor TEXT NOT NULL,
  recovery_frozen INTEGER NOT NULL DEFAULT 0,
  recovery_reason TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_authors (
  author_uid TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending_activation','active','disabled')),
  session_generation INTEGER NOT NULL DEFAULT 1,
  activation_token_hash TEXT,
  activation_expires_at TEXT,
  created_by_owner TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_author_bindings (
  binding_id TEXT PRIMARY KEY,
  author_uid TEXT NOT NULL REFERENCES app_authors(author_uid),
  agent_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  binding_generation INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('active','unbound','revoked')),
  created_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_author_binding
  ON app_author_bindings(author_uid) WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_agent_binding
  ON app_author_bindings(agent_id) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS app_author_sessions (
  session_id TEXT PRIMARY KEY,
  author_uid TEXT NOT NULL REFERENCES app_authors(author_uid),
  session_generation INTEGER NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_capture_intents (
  correlation_id TEXT PRIMARY KEY,
  author_uid TEXT NOT NULL REFERENCES app_authors(author_uid),
  binding_id TEXT NOT NULL REFERENCES app_author_bindings(binding_id),
  binding_generation INTEGER NOT NULL,
  agent_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  intent_digest TEXT NOT NULL,
  scope_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('approved','reading','consumed','cancelled','expired')),
  version INTEGER NOT NULL DEFAULT 1,
  expires_at TEXT NOT NULL,
  capture_group_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_capture_groups (
  group_id TEXT PRIMARY KEY,
  correlation_id TEXT NOT NULL UNIQUE REFERENCES app_capture_intents(correlation_id),
  author_uid TEXT NOT NULL REFERENCES app_authors(author_uid),
  binding_id TEXT NOT NULL REFERENCES app_author_bindings(binding_id),
  binding_generation INTEGER NOT NULL,
  source_key TEXT NOT NULL,
  read_version TEXT NOT NULL,
  manifest_digest TEXT NOT NULL,
  lineage_json TEXT NOT NULL,
  summary_json TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_capture_receipts (
  receipt_id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES app_capture_groups(group_id),
  slot_name TEXT NOT NULL CHECK (slot_name IN ('current','previous','categories')),
  payload_digest TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(group_id, slot_name)
);

CREATE TABLE IF NOT EXISTS app_preview_plans (
  plan_id TEXT PRIMARY KEY,
  author_uid TEXT NOT NULL REFERENCES app_authors(author_uid),
  binding_id TEXT NOT NULL,
  operation_kind TEXT NOT NULL CHECK (operation_kind IN ('apply','publish')),
  candidate_digest TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_reports (
  report_id TEXT PRIMARY KEY,
  instance_id TEXT NOT NULL,
  instance_generation INTEGER NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('draft','pending','active','stopped','deleted','retired_recovery')),
  title TEXT NOT NULL,
  author_uid TEXT NOT NULL REFERENCES app_authors(author_uid),
  binding_id TEXT NOT NULL REFERENCES app_author_bindings(binding_id),
  binding_generation INTEGER NOT NULL,
  agent_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  snapshot_id TEXT NOT NULL UNIQUE,
  content_digest TEXT NOT NULL,
  dependency_digest TEXT NOT NULL,
  template_config_version TEXT NOT NULL,
  period_json TEXT NOT NULL,
  business_as_of TEXT NOT NULL,
  lineage_json TEXT NOT NULL,
  source_key TEXT NOT NULL,
  read_version TEXT NOT NULL,
  manifest_digest TEXT NOT NULL,
  approved_summary_json TEXT NOT NULL,
  revocation_epoch INTEGER NOT NULL,
  operation_id TEXT NOT NULL,
  confirmed_at TEXT,
  stopped_at TEXT,
  deleted_at TEXT,
  cleanup_deadline TEXT,
  cleanup_verified_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_operation_receipts (
  operation_id TEXT NOT NULL,
  author_uid TEXT NOT NULL,
  action_kind TEXT NOT NULL,
  request_digest TEXT NOT NULL,
  result_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (operation_id, author_uid, action_kind)
);

CREATE TABLE IF NOT EXISTS app_revocation_events (
  event_seq INTEGER PRIMARY KEY AUTOINCREMENT,
  operation_id TEXT NOT NULL,
  scope_kind TEXT NOT NULL CHECK (scope_kind IN ('report','author','binding','source','recovery')),
  target_id TEXT NOT NULL,
  effective_at_t0 TEXT NOT NULL,
  cleanup_deadline TEXT NOT NULL,
  cleanup_completed_at TEXT,
  reason TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_audit_log (
  audit_id INTEGER PRIMARY KEY AUTOINCREMENT,
  occurred_at TEXT NOT NULL,
  action TEXT NOT NULL,
  actor_kind TEXT NOT NULL,
  actor_ref TEXT NOT NULL,
  target_ref TEXT NOT NULL,
  operation_id TEXT,
  outcome TEXT NOT NULL,
  reason_code TEXT
);
`;

async function computeObservedRecoveryAnchor(projectRoot: string): Promise<string> {
  const parts: string[] = [];
  // 1. Read existing semantic instance id if present
  try {
    const inst = (await readFile(path.join(projectRoot, ".ktx-ui", "semantic-instance-id"), "utf8")).trim();
    if (inst) parts.push(`inst:${inst}`);
  } catch {
    // Optional in minimal test roots
  }
  // 2. Read existing recovery admission state if present
  try {
    const raw = await readFile(path.join(projectRoot, ".ktx-ui", "recovery-admission", "state.json"), "utf8");
    const parsed = JSON.parse(raw) as { phase?: string; restoreEpoch?: number; point?: string; generation?: string };
    parts.push(`admission:${parsed.phase ?? ""}:${parsed.restoreEpoch ?? 0}:${parsed.point ?? ""}:${parsed.generation ?? ""}`);
  } catch {
    parts.push("admission:none");
  }
  // 3. Optional external recovery anchor env (out-of-band operator continuity token)
  const extAnchor = (process.env.LUCY_APP_HOSTING_CONTINUITY_ANCHOR ?? "").trim();
  if (extAnchor) {
    parts.push(`ext:${createHash("sha256").update(extAnchor).digest("hex").slice(0, 16)}`);
  }
  return parts.join("|") || "default";
}

export class AppHostingStore {
  readonly rootDir: string;
  readonly storeDir: string;
  readonly snapshotsDir: string;
  readonly dbPath: string;
  readonly db: Database.Database;

  private constructor(rootDir: string, storeDir: string, snapshotsDir: string, dbPath: string, db: Database.Database) {
    this.rootDir = rootDir;
    this.storeDir = storeDir;
    this.snapshotsDir = snapshotsDir;
    this.dbPath = dbPath;
    this.db = db;
  }

  static async open(projectRoot: string): Promise<AppHostingStore> {
    const storeDir = path.join(projectRoot, ".lucy-apps");
    const snapshotsDir = path.join(storeDir, "snapshots");
    await mkdir(snapshotsDir, { recursive: true });
    const dbPath = path.join(storeDir, "apps.sqlite");
    const db = new Database(dbPath, { timeout: 5000 });
    db.pragma("journal_mode = WAL");
    db.pragma("synchronous = FULL");
    db.pragma("foreign_keys = ON");
    db.exec(SCHEMA_SQL);

    const store = new AppHostingStore(projectRoot, storeDir, snapshotsDir, dbPath, db);
    await store.ensureInstanceMeta();
    return store;
  }

  close(): void {
    this.db.close();
  }

  private async ensureInstanceMeta(): Promise<void> {
    const existing = this.db.prepare("SELECT * FROM app_instance_meta WHERE id = 1").get() as
      | {
          instance_id: string;
          instance_generation: number;
          schema_version: number;
          revocation_epoch: number;
          recovery_anchor: string;
          recovery_frozen: number;
          recovery_reason: string | null;
        }
      | undefined;
    const anchor = await computeObservedRecoveryAnchor(this.rootDir);
    const now = new Date().toISOString();
    if (!existing) {
      this.db
        .prepare(
          `INSERT INTO app_instance_meta
            (id, instance_id, instance_generation, schema_version, revocation_epoch, recovery_anchor, recovery_frozen, recovery_reason, updated_at)
           VALUES (1, ?, 1, ?, 1, ?, 0, NULL, ?)`
        )
        .run(randomUUID(), APP_HOSTING_SCHEMA_VERSION, anchor, now);
    }
  }

  getInstanceMeta(): InstanceMeta {
    const row = this.db.prepare("SELECT * FROM app_instance_meta WHERE id = 1").get() as {
      instance_id: string;
      instance_generation: number;
      schema_version: number;
      revocation_epoch: number;
      recovery_anchor: string;
      recovery_frozen: number;
      recovery_reason: string | null;
    };
    return {
      instanceId: row.instance_id,
      instanceGeneration: row.instance_generation,
      schemaVersion: row.schema_version,
      revocationEpoch: row.revocation_epoch,
      recoveryAnchor: row.recovery_anchor,
      recoveryFrozen: row.recovery_frozen === 1,
      recoveryReason: row.recovery_reason
    };
  }

  /**
   * D3b Conservative Recovery Continuity Check:
   * - Normal verified restart (anchor & schema unchanged, no active recovery admission):
   *   keeps confirmed active reports intact for next-day bookmark revisit, only invalidates
   *   interrupted 'reading' capture intents.
   * - Unverified restore / rollback / anchor mismatch / schema mismatch:
   *   FAIL-CLOSED — freezes recovery, retires old active/pending/draft reports to `retired_recovery`,
   *   revokes all active sessions & unconsumed intents/plans, bumps instance_generation & revocation_epoch,
   *   retains audit & revocation tombstones, and prompts authors to re-host under current permissions.
   */
  async verifyRecoveryContinuity(expectedMinEpoch?: number): Promise<RecoveryCheckResult> {
    const meta = this.getInstanceMeta();
    const observedAnchor = await computeObservedRecoveryAnchor(this.rootDir);
    const now = new Date().toISOString();

    // Always expire any in-flight 'reading' intents from a prior process crash
    this.db
      .prepare(
        `UPDATE app_capture_intents SET status = 'expired', version = version + 1, updated_at = ?
         WHERE status = 'reading'`
      )
      .run(now);

    let failureReason: string | null = null;
    if (meta.schemaVersion > APP_HOSTING_SCHEMA_VERSION) {
      failureReason = `SCHEMA_VERSION_UNSUPPORTED:${meta.schemaVersion}>${APP_HOSTING_SCHEMA_VERSION}`;
    } else if (observedAnchor.includes("admission:restoring") || observedAnchor.includes("admission:isolated")) {
      failureReason = `RECOVERY_ADMISSION_ACTIVE:${observedAnchor}`;
    } else if (observedAnchor !== meta.recoveryAnchor) {
      failureReason = `RECOVERY_ANCHOR_MISMATCH:stored=${meta.recoveryAnchor},observed=${observedAnchor}`;
    } else if (typeof expectedMinEpoch === "number" && meta.revocationEpoch < expectedMinEpoch) {
      failureReason = `REVOCATION_EPOCH_ROLLBACK:stored=${meta.revocationEpoch}<expected=${expectedMinEpoch}`;
    }

    if (!failureReason) {
      return {
        continuityOk: true,
        frozen: meta.recoveryFrozen,
        retiredCount: 0,
        reason: meta.recoveryReason,
        observedAnchor
      };
    }

    // Fail-closed conservative retirement in one immediate transaction
    const retiredSnapshotIds: string[] = [];
    const tx = this.db.transaction(() => {
      const toRetire = this.db
        .prepare(
          `SELECT report_id, snapshot_id FROM app_reports
           WHERE status IN ('draft','pending','active')`
        )
        .all() as Array<{ report_id: string; snapshot_id: string }>;

      const deadline = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      for (const r of toRetire) {
        retiredSnapshotIds.push(r.snapshot_id);
        this.db
          .prepare(
            `UPDATE app_reports
             SET status = 'retired_recovery', version = version + 1,
                 stopped_at = COALESCE(stopped_at, ?),
                 cleanup_deadline = COALESCE(cleanup_deadline, ?),
                 updated_at = ?
             WHERE report_id = ?`
          )
          .run(now, deadline, now, r.report_id);
      }

      // Revoke all author sessions, unconsumed intents, and unconsumed preview plans
      this.db
        .prepare(`UPDATE app_author_sessions SET revoked_at = COALESCE(revoked_at, ?)`)
        .run(now);
      this.db
        .prepare(`UPDATE app_authors SET session_generation = session_generation + 1, updated_at = ?`)
        .run(now);
      this.db
        .prepare(
          `UPDATE app_capture_intents SET status = 'expired', version = version + 1, updated_at = ?
           WHERE status IN ('approved','reading')`
        )
        .run(now);
      this.db
        .prepare(`UPDATE app_preview_plans SET consumed_at = COALESCE(consumed_at, ?) WHERE consumed_at IS NULL`)
        .run(now);

      const newEpoch = Math.max(meta.revocationEpoch + 1, (expectedMinEpoch ?? 0) + 1);
      this.db
        .prepare(
          `UPDATE app_instance_meta
           SET instance_generation = instance_generation + 1,
               revocation_epoch = ?,
               recovery_anchor = ?,
               recovery_frozen = 1,
               recovery_reason = ?,
               updated_at = ?
           WHERE id = 1`
        )
        .run(newEpoch, observedAnchor, failureReason, now);

      const opId = `recovery-${randomUUID()}`;
      this.db
        .prepare(
          `INSERT INTO app_revocation_events (operation_id, scope_kind, target_id, effective_at_t0, cleanup_deadline, reason)
           VALUES (?, 'recovery', ?, ?, ?, ?)`
        )
        .run(opId, meta.instanceId, now, deadline, failureReason);

      this.db
        .prepare(
          `INSERT INTO app_audit_log (occurred_at, action, actor_kind, actor_ref, target_ref, operation_id, outcome, reason_code)
           VALUES (?, 'recovery_conservative_retire', 'system', 'recovery_guard', ?, ?, 'retired', ?)`
        )
        .run(now, meta.instanceId, opId, failureReason);
    });
    tx();

    // Best-effort async removal of retired snapshot payload files
    for (const snapId of retiredSnapshotIds) {
      await this.deleteSnapshotFile(snapId);
    }

    return {
      continuityOk: false,
      frozen: true,
      retiredCount: retiredSnapshotIds.length,
      reason: failureReason,
      observedAnchor
    };
  }

  /**
   * Unfreezes recovery gate after operator acknowledges conservative retirement so authors
   * can create brand-new reports under current permissions (retired reports stay permanently unrevivable).
   */
  unfreezeAfterRecovery(ownerActor: string, operationId: string): InstanceMeta {
    const now = new Date().toISOString();
    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE app_instance_meta
           SET recovery_frozen = 0, recovery_reason = NULL, updated_at = ?
           WHERE id = 1`
        )
        .run(now);
      this.db
        .prepare(
          `INSERT INTO app_audit_log (occurred_at, action, actor_kind, actor_ref, target_ref, operation_id, outcome, reason_code)
           VALUES (?, 'recovery_unfreeze', 'owner', ?, 'instance', ?, 'ok', NULL)`
        )
        .run(now, ownerActor, operationId);
    });
    tx();
    return this.getInstanceMeta();
  }

  bumpRevocationEpoch(): number {
    const now = new Date().toISOString();
    this.db
      .prepare(`UPDATE app_instance_meta SET revocation_epoch = revocation_epoch + 1, updated_at = ? WHERE id = 1`)
      .run(now);
    return this.getInstanceMeta().revocationEpoch;
  }

  async writeSnapshotFile(snapshotId: string, html: string): Promise<string> {
    const filePath = path.join(this.snapshotsDir, `${snapshotId}.html`);
    await writeFile(filePath, html, { encoding: "utf8", mode: 0o600 });
    return filePath;
  }

  async readSnapshotFile(snapshotId: string): Promise<string | null> {
    const filePath = path.join(this.snapshotsDir, `${snapshotId}.html`);
    try {
      return await readFile(filePath, "utf8");
    } catch {
      return null;
    }
  }

  async deleteSnapshotFile(snapshotId: string): Promise<boolean> {
    const filePath = path.join(this.snapshotsDir, `${snapshotId}.html`);
    try {
      await unlink(filePath);
      return true;
    } catch {
      return false;
    }
  }

  recordAudit(entry: {
    action: string;
    actorKind: "owner" | "author" | "agent" | "system";
    actorRef: string;
    targetRef: string;
    operationId?: string | null;
    outcome: string;
    reasonCode?: string | null;
  }): void {
    this.db
      .prepare(
        `INSERT INTO app_audit_log (occurred_at, action, actor_kind, actor_ref, target_ref, operation_id, outcome, reason_code)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        new Date().toISOString(),
        entry.action,
        entry.actorKind,
        entry.actorRef,
        entry.targetRef,
        entry.operationId ?? null,
        entry.outcome,
        entry.reasonCode ?? null
      );
  }

  mapReportRow(row: Record<string, unknown>): AuthoritativeReportRecord {
    return {
      instanceId: String(row.instance_id),
      instanceGeneration: Number(row.instance_generation),
      reportId: String(row.report_id),
      slug: String(row.slug),
      version: Number(row.version),
      status: row.status as AuthoritativeReportRecord["status"],
      title: String(row.title),
      authorUid: String(row.author_uid),
      bindingId: String(row.binding_id),
      bindingGeneration: Number(row.binding_generation),
      agentId: String(row.agent_id),
      roleId: String(row.role_id),
      snapshotId: String(row.snapshot_id),
      contentDigest: String(row.content_digest),
      dependencyDigest: String(row.dependency_digest),
      templateConfigVersion: String(row.template_config_version),
      periodJson: String(row.period_json),
      businessAsOf: String(row.business_as_of),
      lineageJson: String(row.lineage_json),
      sourceKey: String(row.source_key),
      readVersion: String(row.read_version),
      manifestDigest: String(row.manifest_digest),
      approvedSummaryJson: String(row.approved_summary_json),
      revocationEpoch: Number(row.revocation_epoch),
      operationId: String(row.operation_id),
      confirmedAt: row.confirmed_at ? String(row.confirmed_at) : null,
      stoppedAt: row.stopped_at ? String(row.stopped_at) : null,
      deletedAt: row.deleted_at ? String(row.deleted_at) : null,
      cleanupDeadline: row.cleanup_deadline ? String(row.cleanup_deadline) : null,
      cleanupVerifiedAt: row.cleanup_verified_at ? String(row.cleanup_verified_at) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at)
    };
  }
}
