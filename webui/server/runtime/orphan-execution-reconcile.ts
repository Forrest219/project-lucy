/**
 * REQ-0319 §4.1 — startup convergence of orphaned execution records.
 *
 * After a process restart, records left in `running` / `pending` by a previous
 * instance are no longer progressing. This module transitions them to
 * `interrupted_by_restart` (`recoveryReason: "instance_restarted"`) using an
 * idempotent compare-and-set store contract so repeated boot scans or a second
 * restart never overwrite already-terminal records.
 *
 * The repository currently has no dedicated execution-state SQLite table, so
 * the module exposes:
 *   - a clean async-capable `OrphanExecutionStore` interface;
 *   - an in-memory store for tests/lightweight callers;
 *   - a configurable SQLite adapter plus `ensureOrphanExecutionStateTable` for
 *     the canonical `execution_records` schema.
 */
import type Database from "better-sqlite3";

export const ACTIVE_EXECUTION_STATUSES = ["running", "pending"] as const;
export type ActiveExecutionStatus = (typeof ACTIVE_EXECUTION_STATUSES)[number];

export const TERMINAL_EXECUTION_STATUSES = [
  "completed",
  "failed",
  "cancelled",
  "interrupted_by_restart"
] as const;
export type TerminalExecutionStatus = (typeof TERMINAL_EXECUTION_STATUSES)[number];

export const INTERRUPTED_BY_RESTART = "interrupted_by_restart" as const;
export const INSTANCE_RESTARTED_REASON = "instance_restarted" as const;

export interface ExecutionStateRecord {
  executionId: string;
  status: string;
  /** Instance generation that owns/last drove the execution. */
  instanceId?: string | null;
  recoveryReason?: string | null;
  recoveredAt?: string | null;
  updatedAt?: string | null;
}

export interface MarkOrphanInterruptedInput {
  executionId: string;
  currentInstanceId: string;
  recoveryReason: typeof INSTANCE_RESTARTED_REASON;
  recoveredAt: string;
}

/**
 * Store contract for orphan reconciliation.
 *
 * `markInterruptedByRestart` MUST be a conditional transition:
 *   - only from `running` / `pending`;
 *   - only when `instanceId !== currentInstanceId`;
 * and MUST return `true` only when this call performed the transition.
 */
export interface OrphanExecutionStore {
  listUnterminated():
    | readonly ExecutionStateRecord[]
    | Promise<readonly ExecutionStateRecord[]>;
  markInterruptedByRestart(
    input: MarkOrphanInterruptedInput
  ): boolean | Promise<boolean>;
}

export interface OrphanExecutionReconcileOptions {
  currentInstanceId: string;
  nowIso: string;
}

export interface OrphanExecutionReconcileReport {
  currentInstanceId: string;
  reconciledAt: string;
  /** Records returned by the store's unterminated scan. */
  scannedCount: number;
  /** Unterminated records actually owned by another/unknown instance. */
  orphanCandidateCount: number;
  reconciledCount: number;
  reconciledIds: string[];
  /** Candidates whose conditional transition lost a race (already terminal). */
  skippedIds: string[];
}

export function isActiveExecutionStatus(status: unknown): status is ActiveExecutionStatus {
  return status === "running" || status === "pending";
}

function requireNonEmptyString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(`${label} must be a non-empty string`);
  }
  return value;
}

/**
 * Scan un-terminated records owned by another instance and converge them to
 * `interrupted_by_restart`. Strictly idempotent: already-terminal records are
 * never selected, and conditional store transitions guard against races.
 */
export async function reconcileOrphanExecutionStates(
  store: OrphanExecutionStore,
  options: OrphanExecutionReconcileOptions
): Promise<OrphanExecutionReconcileReport> {
  if (
    !store ||
    typeof store.listUnterminated !== "function" ||
    typeof store.markInterruptedByRestart !== "function"
  ) {
    throw new TypeError("reconcileOrphanExecutionStates requires a valid store");
  }
  const currentInstanceId = requireNonEmptyString(
    options?.currentInstanceId,
    "currentInstanceId"
  ).trim();
  const nowIso = requireNonEmptyString(options?.nowIso, "nowIso");
  if (!Number.isFinite(Date.parse(nowIso))) {
    throw new TypeError("nowIso must be a valid ISO timestamp");
  }

  const listed = await store.listUnterminated();
  const records = Array.isArray(listed) ? listed : [];
  const candidates = new Map<string, ExecutionStateRecord>();
  for (const record of records) {
    if (!record || typeof record.executionId !== "string" || record.executionId.length === 0) {
      continue;
    }
    if (!isActiveExecutionStatus(record.status)) continue;
    if (record.instanceId === currentInstanceId) continue;
    if (!candidates.has(record.executionId)) candidates.set(record.executionId, record);
  }
  // Process in stable executionId order so reports are deterministic across
  // store implementations (SQLite index order, Map insertion order, ...).
  const candidateIds = [...candidates.keys()].sort();
  const reconciledIds: string[] = [];
  const skippedIds: string[] = [];

  for (const executionId of candidateIds) {
    const changed = await store.markInterruptedByRestart({
      executionId,
      currentInstanceId,
      recoveryReason: INSTANCE_RESTARTED_REASON,
      recoveredAt: nowIso
    });
    if (changed) reconciledIds.push(executionId);
    else skippedIds.push(executionId);
  }

  return {
    currentInstanceId,
    reconciledAt: nowIso,
    scannedCount: records.length,
    orphanCandidateCount: candidates.size,
    reconciledCount: reconciledIds.length,
    reconciledIds,
    skippedIds
  };
}

// ─── In-memory store (tests / lightweight callers) ───────────────────────────

export interface InMemoryOrphanExecutionStore extends OrphanExecutionStore {
  get(executionId: string): ExecutionStateRecord | undefined;
  snapshot(): ExecutionStateRecord[];
}

function cloneRecord(record: ExecutionStateRecord): ExecutionStateRecord {
  return { ...record };
}

export function createInMemoryOrphanExecutionStore(
  initialRecords: readonly ExecutionStateRecord[] = []
): InMemoryOrphanExecutionStore {
  const records = new Map<string, ExecutionStateRecord>();
  for (const record of initialRecords) {
    if (!record || typeof record.executionId !== "string" || record.executionId.length === 0) {
      throw new TypeError("Execution records require a non-empty executionId");
    }
    records.set(record.executionId, cloneRecord(record));
  }

  return {
    listUnterminated(): ExecutionStateRecord[] {
      const out: ExecutionStateRecord[] = [];
      for (const record of records.values()) {
        if (isActiveExecutionStatus(record.status)) out.push(cloneRecord(record));
      }
      return out;
    },
    markInterruptedByRestart(input: MarkOrphanInterruptedInput): boolean {
      const record = records.get(input.executionId);
      if (!record) return false;
      if (!isActiveExecutionStatus(record.status)) return false;
      if (record.instanceId === input.currentInstanceId) return false;
      record.status = INTERRUPTED_BY_RESTART;
      record.recoveryReason = input.recoveryReason;
      record.recoveredAt = input.recoveredAt;
      record.updatedAt = input.recoveredAt;
      return true;
    },
    get(executionId: string): ExecutionStateRecord | undefined {
      const record = records.get(executionId);
      return record ? cloneRecord(record) : undefined;
    },
    snapshot(): ExecutionStateRecord[] {
      return [...records.values()].map(cloneRecord);
    }
  };
}

// ─── SQLite adapter (canonical `execution_records` schema) ───────────────────

export const DEFAULT_EXECUTION_STATE_TABLE = "execution_records";

export interface SqliteOrphanExecutionStoreOptions {
  table?: string;
  executionIdColumn?: string;
  statusColumn?: string;
  instanceIdColumn?: string;
  recoveryReasonColumn?: string;
  recoveredAtColumn?: string;
  updatedAtColumn?: string | null;
}

interface ResolvedSqliteConfig {
  table: string;
  executionIdColumn: string;
  statusColumn: string;
  instanceIdColumn: string;
  recoveryReasonColumn: string;
  recoveredAtColumn: string;
  updatedAtColumn: string | null;
}

const SQLITE_IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function quoteIdentifier(name: string, label: string): string {
  if (typeof name !== "string" || !SQLITE_IDENTIFIER_RE.test(name)) {
    throw new Error(`Invalid SQLite identifier for ${label}: ${JSON.stringify(name)}`);
  }
  return `"${name}"`;
}

function resolveSqliteConfig(
  options: SqliteOrphanExecutionStoreOptions = {}
): ResolvedSqliteConfig {
  return {
    table: options.table ?? DEFAULT_EXECUTION_STATE_TABLE,
    executionIdColumn: options.executionIdColumn ?? "execution_id",
    statusColumn: options.statusColumn ?? "status",
    instanceIdColumn: options.instanceIdColumn ?? "instance_id",
    recoveryReasonColumn: options.recoveryReasonColumn ?? "recovery_reason",
    recoveredAtColumn: options.recoveredAtColumn ?? "recovered_at",
    updatedAtColumn:
      options.updatedAtColumn === undefined ? "updated_at" : options.updatedAtColumn
  };
}

/**
 * Create the canonical `execution_records` table (or an option-mapped variant)
 * if it does not exist. Safe to run on every boot; no-op for existing tables.
 */
export function ensureOrphanExecutionStateTable(
  database: Database.Database,
  options: SqliteOrphanExecutionStoreOptions = {}
): void {
  const config = resolveSqliteConfig(options);
  const table = quoteIdentifier(config.table, "table");
  const executionId = quoteIdentifier(config.executionIdColumn, "executionIdColumn");
  const status = quoteIdentifier(config.statusColumn, "statusColumn");
  const instanceId = quoteIdentifier(config.instanceIdColumn, "instanceIdColumn");
  const recoveryReason = quoteIdentifier(config.recoveryReasonColumn, "recoveryReasonColumn");
  const recoveredAt = quoteIdentifier(config.recoveredAtColumn, "recoveredAtColumn");
  const updatedAtDdl =
    config.updatedAtColumn === null
      ? ""
      : `,\n  ${quoteIdentifier(config.updatedAtColumn, "updatedAtColumn")} TEXT`;
  const indexName = quoteIdentifier(`idx_${config.table}_${config.statusColumn}`, "index");
  database.exec(`
CREATE TABLE IF NOT EXISTS ${table} (
  ${executionId} TEXT PRIMARY KEY,
  ${status} TEXT NOT NULL,
  ${instanceId} TEXT,
  ${recoveryReason} TEXT,
  ${recoveredAt} TEXT${updatedAtDdl}
);
CREATE INDEX IF NOT EXISTS ${indexName} ON ${table} (${status});
`);
}

function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

/**
 * Ready-to-use SQLite-backed store. `markInterruptedByRestart` uses one atomic
 * conditional UPDATE (`status IN ('running','pending') AND instance_id <> ?`)
 * so concurrent scans or a second restart cannot overwrite terminal rows.
 */
export function createSqliteOrphanExecutionStore(
  database: Database.Database,
  options: SqliteOrphanExecutionStoreOptions = {}
): OrphanExecutionStore {
  const config = resolveSqliteConfig(options);
  const table = quoteIdentifier(config.table, "table");
  const executionId = quoteIdentifier(config.executionIdColumn, "executionIdColumn");
  const status = quoteIdentifier(config.statusColumn, "statusColumn");
  const instanceId = quoteIdentifier(config.instanceIdColumn, "instanceIdColumn");
  const recoveryReason = quoteIdentifier(
    config.recoveryReasonColumn,
    "recoveryReasonColumn"
  );
  const recoveredAt = quoteIdentifier(config.recoveredAtColumn, "recoveredAtColumn");
  const updatedAtColumn =
    config.updatedAtColumn === null
      ? null
      : quoteIdentifier(config.updatedAtColumn, "updatedAtColumn");

  const listSql = `
SELECT
  ${executionId} AS execution_id,
  ${status} AS status,
  ${instanceId} AS instance_id,
  ${recoveryReason} AS recovery_reason,
  ${recoveredAt} AS recovered_at${updatedAtColumn === null ? "" : `,
  ${updatedAtColumn} AS updated_at`}
FROM ${table}
WHERE ${status} IN (?, ?)
ORDER BY ${executionId} ASC
`;
  const markSql = `
UPDATE ${table}
SET
  ${status} = ?,
  ${recoveryReason} = ?,
  ${recoveredAt} = ?${updatedAtColumn === null ? "" : `,
  ${updatedAtColumn} = ?`}
WHERE ${executionId} = ?
  AND ${status} IN (?, ?)
  AND (${instanceId} IS NULL OR ${instanceId} <> ?)
`;
  // Lazy prepare: callers may construct the store before running
  // ensureOrphanExecutionStateTable (or before another migration creates it).
  let listStatement: ReturnType<Database.Database["prepare"]> | undefined;
  let markStatement: ReturnType<Database.Database["prepare"]> | undefined;
  const getListStatement = () => (listStatement ??= database.prepare(listSql));
  const getMarkStatement = () => (markStatement ??= database.prepare(markSql));

  return {
    listUnterminated(): ExecutionStateRecord[] {
      const rows = getListStatement().all(
        ACTIVE_EXECUTION_STATUSES[0],
        ACTIVE_EXECUTION_STATUSES[1]
      ) as Array<Record<string, unknown>>;
      return rows.map((row) => {
        const record: ExecutionStateRecord = {
          executionId: String(row.execution_id),
          status: String(row.status),
          instanceId: nullableString(row.instance_id),
          recoveryReason: nullableString(row.recovery_reason),
          recoveredAt: nullableString(row.recovered_at)
        };
        if (updatedAtColumn !== null) {
          record.updatedAt = nullableString(row.updated_at);
        }
        return record;
      });
    },
    markInterruptedByRestart(input: MarkOrphanInterruptedInput): boolean {
      const params: Array<string | number> = [
        INTERRUPTED_BY_RESTART,
        input.recoveryReason,
        input.recoveredAt
      ];
      if (updatedAtColumn !== null) params.push(input.recoveredAt);
      params.push(
        input.executionId,
        ACTIVE_EXECUTION_STATUSES[0],
        ACTIVE_EXECUTION_STATUSES[1],
        input.currentInstanceId
      );
      const info = getMarkStatement().run(...params);
      return info.changes > 0;
    }
  };
}

/**
 * Convenience helper: ensure the canonical schema, then run the idempotent
 * orphan scan against the given SQLite database.
 */
export async function reconcileOrphanExecutionStatesInSqlite(
  database: Database.Database,
  options: OrphanExecutionReconcileOptions,
  storeOptions: SqliteOrphanExecutionStoreOptions = {}
): Promise<OrphanExecutionReconcileReport> {
  ensureOrphanExecutionStateTable(database, storeOptions);
  const store = createSqliteOrphanExecutionStore(database, storeOptions);
  return reconcileOrphanExecutionStates(store, options);
}
