import type Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { getAuditDb, insertConfigChangeRow, updateConfigChangeRow, type ConfigChangeInput } from "./admin/audit.js";
import { resolveSemanticInstanceId } from "./semantic-scopes.js";
import { computePolicyDigest as digest } from "./config-digest.js";
import { dailySqlite } from "./runtime/daily-writer.js";

export type OperationStatus = "prepared" | "claimed" | "persisted" | "completed" | "not_applied" | "recovery_required";
export interface SharedOperation {
  operation_id: string;
  original_actor_namespace: string;
  status: OperationStatus;
  plan: string;
  confirm_digest: string;
  expires_at: number;
  request_hash?: string;
  intent?: string;
  audit_id?: number;
  completed_groups?: string;
  failed_group?: string | null;
}

export async function instanceBinding(root: string, db: Database.Database) {
  const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='recovery_epochs'").get();
  const epoch = exists ? (db.prepare("SELECT MAX(restore_epoch) AS epoch FROM recovery_epochs").get() as {epoch:number|null}).epoch ?? 0 : 0;
  const admission = path.join(root, ".ktx-ui/recovery-admission");
  const state = await readFile(path.join(admission, "state.json"), "utf8").catch(async error => {
    if (error.code !== "ENOENT") throw error;
    const { lstat } = await import("node:fs/promises");
    if (await lstat(admission).catch(e => { if (e.code !== "ENOENT") throw e; return null; })) throw error;
    return null;
  });
  if (state !== null && JSON.parse(state).restoreEpoch !== epoch) throw new Error("RESTORE_EPOCH_MISMATCH");
  return digest({ instance_id: await resolveSemanticInstanceId(root), restore_epoch: epoch });
}

/** One audit.sqlite transaction claims both the operation key and its config audit row. */
export async function sharedOperations(root: string, actor: string, namespace: string) {
  const db = await getAuditDb();
  const binding = await instanceBinding(root, db);
  await dailySqlite(db, "shared-operation", () => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS shared_operation_plans (
        operation_id TEXT PRIMARY KEY, instance_binding TEXT NOT NULL, original_actor_namespace TEXT NOT NULL,
        operation_namespace_id TEXT NOT NULL, plan TEXT NOT NULL, confirm_digest TEXT NOT NULL, expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS shared_operations (
        operation_id TEXT PRIMARY KEY REFERENCES shared_operation_plans(operation_id),
        instance_binding TEXT NOT NULL, original_actor_namespace TEXT NOT NULL, operation_namespace_id TEXT NOT NULL,
        idempotency_key TEXT NOT NULL, request_hash TEXT NOT NULL, intent TEXT NOT NULL, audit_id INTEGER NOT NULL,
        status TEXT NOT NULL, completed_groups TEXT NOT NULL DEFAULT '[]', failed_group TEXT,
        UNIQUE (instance_binding, original_actor_namespace, operation_namespace_id, idempotency_key)
      );
    `);
    if (!db.prepare("SELECT 1 FROM pragma_table_info('shared_operations') WHERE name='failed_group'").get())
      db.exec("ALTER TABLE shared_operations ADD COLUMN failed_group TEXT");
  });
  const select = `SELECT p.*, COALESCE(o.status, 'prepared') AS status, o.request_hash, o.intent, o.audit_id, o.completed_groups, o.failed_group
    FROM shared_operation_plans p LEFT JOIN shared_operations o USING(operation_id)
    WHERE p.instance_binding=? AND p.operation_namespace_id=?`;
  const get = (id: string) => db.prepare(select + " AND p.operation_id=?").get(binding, namespace, id) as SharedOperation | undefined;
  const planSync = (id: string, fields: unknown, expires: number) => {
    const confirmation = digest({ schema: 1, binding, actor, namespace, id, fields, expires });
    db.prepare("INSERT INTO shared_operation_plans VALUES (?,?,?,?,?,?,?)")
      .run(id, binding, actor, namespace, JSON.stringify(fields), confirmation, expires);
    return confirmation;
  };
  const plan = async (id: string, fields: unknown, expires: number) =>
    dailySqlite(db, "shared-operation", () => planSync(id, fields, expires));
  // A store is request-scoped. Keep a recovery attempt separate from the
  // original writer's audit row, and resolve both in the terminal transaction.
  let recovery: { operationId: string; auditId: number } | undefined;
  return {
    get, plan,
    async beginRecovery(operationId: string, direction: "complete" | "rollback", audit: ConfigChangeInput) {
      await dailySqlite(db, "shared-operation", () => db.transaction(() => {
        const current = get(operationId);
        if (recovery || !current?.intent || !["claimed","persisted","recovery_required"].includes(current.status))
          throw new Error("RECOVERY_NOT_PENDING");
        const auditId = insertConfigChangeRow(db, {
          ...audit, targetId:operationId, operation:direction, writeStatus:"pending",
          oldSummary:{ actor_namespace:actor, status:current.status }, idempotencyKey:randomUUID()
        });
        if (!auditId || auditId === current.audit_id) throw new Error("RECOVERY_AUDIT_REQUIRED");
        recovery = { operationId,auditId };
      }).immediate());
    },
    async failRecovery(operationId: string) {
      if (recovery?.operationId !== operationId) return;
      const id = recovery.auditId;
      await dailySqlite(db, "shared-operation", () => db.transaction(() => {
        const current = get(operationId);
        if (current?.status === "completed" || current?.status === "not_applied") return;
        updateConfigChangeRow(db,{ id,writeStatus:"failed",errorReason:"METRIC_RECOVERY_UNCONFIRMED",
          newSummary:{ status:current?.status ?? "unknown" } });
      }).immediate());
    },
    lookup(key: string) {
      return db.prepare(select + " AND p.original_actor_namespace=? AND o.idempotency_key=?")
        .get(binding, namespace, actor, digest(key)) as SharedOperation | undefined;
    },
    unresolved() {
      return db.prepare(select + " AND o.status IN ('claimed','persisted','recovery_required')").all(binding, namespace) as SharedOperation[];
    },
    async claim(id: string, key: string, hash: string, intent: unknown, audit: ConfigChangeInput, implicit?: unknown) {
      await dailySqlite(db, "shared-operation", () => db.transaction(() => {
        if (implicit) planSync(id, implicit, Date.now());
        const auditId = insertConfigChangeRow(db, { ...audit, idempotencyKey: id, writeStatus:"pending" });
        if (!auditId) throw new Error("AUDIT_INTENT_REQUIRED");
        db.prepare(`INSERT INTO shared_operations
          (operation_id,instance_binding,original_actor_namespace,operation_namespace_id,idempotency_key,request_hash,intent,audit_id,status)
          VALUES(?,?,?,?,?,?,?,?,'claimed')`).run(id, binding, actor, namespace, digest(key), hash, JSON.stringify(intent), auditId);
      }).immediate());
    },
    async mark(id: string, status: Exclude<OperationStatus, "prepared">, groups: string[], failedGroup?: string | null) {
      await dailySqlite(db, "shared-operation", () => db.transaction(() => {
        const current = get(id);
        if (!current?.audit_id || current.status === "completed" || current.status === "not_applied") throw new Error("OPERATION_TERMINAL");
        const failed = failedGroup === undefined ? current.failed_group : failedGroup;
        db.prepare("UPDATE shared_operations SET status=?,completed_groups=?,failed_group=? WHERE operation_id=?")
          .run(status, JSON.stringify(groups), status === "recovery_required" && failed && !groups.includes(failed) ? failed : null, id);
        if (status === "completed" || status === "not_applied") {
          updateConfigChangeRow(db, { id: current.audit_id, writeStatus: status === "completed" ? "committed" : "rolled_back" });
          if (recovery?.operationId === id)
            updateConfigChangeRow(db,{id:recovery.auditId,writeStatus:"committed",newSummary:{ status }});
        }
      }).immediate());
    }
  };
}
export type OperationStore = Awaited<ReturnType<typeof sharedOperations>>;
