/**
 * REQ-0331 — durable proxy audit source delivery.
 *
 * The main `access_log` row and its source-delivery intent are committed in the
 * same SQLite transaction. Delivery state lives in a separate
 * `access_log_source_delivery` table (1:1 with `access_log`, cascade delete),
 * so the immutable main row is never rewritten and historical rows without a
 * state row stay "unknown". Source rows are written asynchronously in bounded,
 * immediate transactions with exact physical-set verification.
 */
import type Database from "better-sqlite3";
import { auditProjectionSql } from "./audit-projection-sql.js";
import { resolveLedgerSeq } from "./audit-reconcile.js";
import { noteAuditWriteFailure } from "./audit-write-health.js";

export type AuditSourceConfidence = "high" | "medium" | "low";

export interface AuditSourceRecord {
  connectionId?: string;
  schemaName?: string;
  sourceName?: string;
  physicalTable: string;
  extractionMethod: string;
  confidence: AuditSourceConfidence;
}

export type AuditSourceIntentErrorCode = "source_parse_failed" | "source_payload_oversized";
export type AuditSourceStateErrorCode =
  | AuditSourceIntentErrorCode
  | "source_payload_invalid"
  | "source_write_failed";

export type AuditSourceIntent =
  | { kind: "resolved"; sources: AuditSourceRecord[] }
  | { kind: "failed"; errorCode: AuditSourceIntentErrorCode };

export type AuditSourceDeliveryStatus = "pending" | "completed" | "failed";

export type AuditSourceDeliveryState = {
  accessLogId: number;
  status: AuditSourceDeliveryStatus;
  expectedCount: number;
  writtenCount: number;
  errorCode: AuditSourceStateErrorCode | null;
  attemptCount: number;
  nextAttemptAt: number;
  updatedAt: string | null;
  hasExpectedPayload: boolean;
};

export type PreparedAuditSourceState = {
  state: AuditSourceDeliveryStatus;
  expectedCount: number;
  writtenCount: number;
  expectedJson: string | null;
  errorCode: AuditSourceStateErrorCode | null;
  attemptCount: number;
  nextAttemptAt: number;
  updatedAt: string;
};

export const AUDIT_SOURCE_MAX_COUNT = 256;
export const AUDIT_SOURCE_MAX_BYTES = 128 * 1024;

const DELIVERY_BATCH_LIMIT = 16;
const MAX_AUTO_ATTEMPTS = 3;
const RETRY_BACKOFF_MS = [100, 250] as const;
const NEXT_RETRY_MAX_DELAY_MS = 60_000;
const SUSPEND_WAIT_LIMIT_MS = 2_000;
// Circuit breaker for consecutive non-persistable failure states / startup or
// scheduling errors: bounded backoff, then stop after 3 attempts until a new
// signal or a restart resets the runtime.
const CIRCUIT_MAX_FAILURES = 3;
const CIRCUIT_BACKOFF_MS = [100, 250] as const;
// Bounded backoff for transient SQLITE_BUSY/SQLITE_LOCKED contention. These
// are deferred (never recorded as source failures) with exponential spacing so
// the runtime neither busy-polls nor stops recovering pending rows.
const BUSY_BACKOFF_MS = [50, 100, 200, 400, 800, 1000] as const;

const DELIVERY_TABLE = "access_log_source_delivery";

function isSqliteBusyError(error: unknown): boolean {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? (error as { code?: unknown }).code
      : undefined;
  return (
    typeof code === "string" &&
    (code.startsWith("SQLITE_BUSY") || code.startsWith("SQLITE_LOCKED"))
  );
}

/**
 * Runs one synchronous `immediate()` call with busy_timeout=0 so a held write
 * lock fails fast on the main thread instead of blocking timers/event loop for
 * the global timeout. The previous timeout is restored in `finally`; callers
 * must never `await` inside `run`.
 */
function runImmediateNoWait<T>(database: Database.Database, run: () => T): T {
  const previous = database.pragma("busy_timeout", { simple: true });
  const timeout = typeof previous === "number" && Number.isFinite(previous) ? previous : 0;
  database.pragma("busy_timeout = 0");
  try {
    return run();
  } finally {
    database.pragma(`busy_timeout = ${Math.max(0, Math.trunc(timeout))}`);
  }
}

export function ensureAuditSourceDeliverySchema(database: Database.Database): void {
  database.exec(auditProjectionSql.sourceDeliverySchema);
}

function optionalString(value: unknown): { ok: true; value: string | undefined } | { ok: false } {
  if (value === undefined || value === null) return { ok: true, value: undefined };
  if (typeof value !== "string") return { ok: false };
  return { ok: true, value };
}

function normalizeSourceRecords(
  raw: unknown
): { ok: true; sources: AuditSourceRecord[] } | { ok: false } {
  if (!Array.isArray(raw)) return { ok: false };
  const sources: AuditSourceRecord[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return { ok: false };
    const record = item as Record<string, unknown>;
    if (typeof record.physicalTable !== "string" || record.physicalTable.length === 0) {
      return { ok: false };
    }
    if (typeof record.extractionMethod !== "string" || record.extractionMethod.length === 0) {
      return { ok: false };
    }
    if (record.confidence !== "high" && record.confidence !== "medium" && record.confidence !== "low") {
      return { ok: false };
    }
    const connectionId = optionalString(record.connectionId);
    const schemaName = optionalString(record.schemaName);
    const sourceName = optionalString(record.sourceName);
    if (!connectionId.ok || !schemaName.ok || !sourceName.ok) return { ok: false };
    const normalized: AuditSourceRecord = {
      physicalTable: record.physicalTable,
      extractionMethod: record.extractionMethod,
      confidence: record.confidence
    };
    if (connectionId.value !== undefined) normalized.connectionId = connectionId.value;
    if (schemaName.value !== undefined) normalized.schemaName = schemaName.value;
    if (sourceName.value !== undefined) normalized.sourceName = sourceName.value;
    const key = expectedSourceKey(normalized);
    if (seen.has(key)) continue;
    seen.add(key);
    sources.push(normalized);
  }
  return { ok: true, sources };
}

function expectedSourceKey(source: AuditSourceRecord): string {
  return JSON.stringify([
    source.connectionId ?? "",
    source.schemaName ?? "",
    source.sourceName ?? "",
    source.physicalTable,
    source.extractionMethod,
    source.confidence
  ]);
}

type ActualSourceRow = {
  connection_id: unknown;
  schema_name: unknown;
  source_name: unknown;
  physical_table: unknown;
  extraction_method: unknown;
  confidence: unknown;
};

function nullableFieldKeyPart(value: unknown): string | null {
  if (value === null || value === undefined) return "";
  if (typeof value !== "string") return null;
  return value;
}

function actualSourceKey(row: ActualSourceRow): string | null {
  const connectionId = nullableFieldKeyPart(row.connection_id);
  const schemaName = nullableFieldKeyPart(row.schema_name);
  const sourceName = nullableFieldKeyPart(row.source_name);
  if (connectionId === null || schemaName === null || sourceName === null) return null;
  if (typeof row.physical_table !== "string") return null;
  if (typeof row.extraction_method !== "string") return null;
  if (typeof row.confidence !== "string") return null;
  return JSON.stringify([
    connectionId,
    schemaName,
    sourceName,
    row.physical_table,
    row.extraction_method,
    row.confidence
  ]);
}

function sourceSetMatches(expected: AuditSourceRecord[], actual: ActualSourceRow[]): boolean {
  if (actual.length !== expected.length) return false;
  const remaining = new Map<string, number>();
  for (const source of expected) {
    const key = expectedSourceKey(source);
    remaining.set(key, (remaining.get(key) ?? 0) + 1);
  }
  for (const row of actual) {
    const key = actualSourceKey(row);
    if (key === null) return false;
    const count = remaining.get(key) ?? 0;
    if (count <= 0) return false;
    if (count === 1) remaining.delete(key);
    else remaining.set(key, count - 1);
  }
  return remaining.size === 0;
}

function failedState(
  errorCode: AuditSourceStateErrorCode,
  updatedAt: string
): PreparedAuditSourceState {
  return {
    state: "failed",
    expectedCount: 0,
    writtenCount: 0,
    expectedJson: null,
    errorCode,
    attemptCount: 0,
    nextAttemptAt: 0,
    updatedAt
  };
}

export function prepareAuditSourceIntentState(
  intent: AuditSourceIntent,
  updatedAt: string
): PreparedAuditSourceState {
  if (intent.kind === "failed") {
    const code = intent.errorCode === "source_payload_oversized"
      ? "source_payload_oversized"
      : "source_parse_failed";
    return failedState(code, updatedAt);
  }
  if (!Array.isArray(intent.sources)) return failedState("source_parse_failed", updatedAt);
  if (intent.sources.length > AUDIT_SOURCE_MAX_COUNT) {
    return failedState("source_payload_oversized", updatedAt);
  }
  const normalized = normalizeSourceRecords(intent.sources);
  if (!normalized.ok) return failedState("source_parse_failed", updatedAt);
  if (normalized.sources.length === 0) {
    return {
      state: "completed",
      expectedCount: 0,
      writtenCount: 0,
      expectedJson: null,
      errorCode: null,
      attemptCount: 0,
      nextAttemptAt: 0,
      updatedAt
    };
  }
  const expectedJson = JSON.stringify(normalized.sources);
  if (Buffer.byteLength(expectedJson, "utf8") > AUDIT_SOURCE_MAX_BYTES) {
    return failedState("source_payload_oversized", updatedAt);
  }
  const parsedUpdatedAt = Date.parse(updatedAt);
  const nowMs = Number.isFinite(parsedUpdatedAt) ? parsedUpdatedAt : Date.now();
  return {
    state: "pending",
    expectedCount: normalized.sources.length,
    writtenCount: 0,
    expectedJson,
    errorCode: null,
    attemptCount: 0,
    // New pending rows become due at commit time (never 0) so older due rows
    // keep priority under a bounded, fair scan.
    nextAttemptAt: nowMs,
    updatedAt
  };
}

const statementCache = new WeakMap<Database.Database, Map<string, Database.Statement>>();

function cachedStatement(database: Database.Database, key: string, sql: string): Database.Statement {
  let cache = statementCache.get(database);
  if (!cache) {
    cache = new Map();
    statementCache.set(database, cache);
  }
  let statement = cache.get(key);
  if (!statement) {
    statement = database.prepare(sql);
    cache.set(key, statement);
  }
  return statement;
}

type StateRow = {
  source_state: string | null;
  source_expected_count: number | null;
  source_written_count: number | null;
  source_error_code: string | null;
  source_attempt_count: number | null;
  source_next_attempt_at: number | null;
  source_updated_at: string | null;
  source_expected_json: string | null;
};

export function readAuditSourceDeliveryStateRow(
  database: Database.Database,
  accessLogId: number
): AuditSourceDeliveryState | null {
  const row = cachedStatement(
    database,
    "access_log_source_delivery.read_state",
    `SELECT source_state, source_expected_count, source_written_count, source_error_code,
            source_attempt_count, source_next_attempt_at, source_updated_at, source_expected_json
       FROM ${DELIVERY_TABLE} WHERE access_log_id = ?`
  ).get(accessLogId) as StateRow | undefined;
  if (!row || (row.source_state !== "pending" && row.source_state !== "completed" && row.source_state !== "failed")) {
    return null;
  }
  return {
    accessLogId,
    status: row.source_state,
    expectedCount: Number(row.source_expected_count ?? 0),
    writtenCount: Number(row.source_written_count ?? 0),
    errorCode: (row.source_error_code as AuditSourceStateErrorCode | null) ?? null,
    attemptCount: Number(row.source_attempt_count ?? 0),
    nextAttemptAt: Number(row.source_next_attempt_at ?? 0),
    updatedAt: row.source_updated_at ?? null,
    hasExpectedPayload: row.source_expected_json !== null
  };
}

// ─── bounded single-flight delivery runtime ─────────────────────────────────

type DeliveryRuntime = {
  database: Database.Database;
  stopped: boolean;
  draining: boolean;
  timer: NodeJS.Timeout | null;
  timerDue: number;
  inFlight: Promise<void> | null;
  wake: boolean;
  requeueStartup: boolean;
  startupCursor: number;
  consecutiveFailures: number;
  cooldownUntil: number;
  circuitOpen: boolean;
  busyAttempts: number;
  busyUntil: number;
};

const runtimes = new WeakMap<Database.Database, DeliveryRuntime>();
let ledgerSeqResolverForTests: (() => Promise<number | null>) | null = null;

/** Test-only: delay/override the source row ledger sequence resolution. */
export function setAuditSourceLedgerSeqResolverForTests(
  resolver: (() => Promise<number | null>) | null
): void {
  ledgerSeqResolverForTests = resolver;
}

async function sourceLedgerSeq(): Promise<number | null> {
  if (!ledgerSeqResolverForTests) return resolveLedgerSeq();
  try {
    return await ledgerSeqResolverForTests();
  } catch {
    return null;
  }
}

function createRuntime(database: Database.Database): DeliveryRuntime {
  return {
    database,
    stopped: false,
    draining: false,
    timer: null,
    timerDue: 0,
    inFlight: null,
    wake: false,
    requeueStartup: false,
    startupCursor: 0,
    consecutiveFailures: 0,
    cooldownUntil: 0,
    circuitOpen: false,
    busyAttempts: 0,
    busyUntil: 0
  };
}

function deferBusy(runtime: DeliveryRuntime): void {
  runtime.busyAttempts += 1;
  const delay = BUSY_BACKOFF_MS[Math.min(runtime.busyAttempts - 1, BUSY_BACKOFF_MS.length - 1)];
  runtime.busyUntil = Date.now() + delay;
}

function deferralDelay(runtime: DeliveryRuntime): number {
  return Math.max(runtime.cooldownUntil - Date.now(), runtime.busyUntil - Date.now());
}

function clearTimer(runtime: DeliveryRuntime): void {
  if (runtime.timer) {
    clearTimeout(runtime.timer);
    runtime.timer = null;
    runtime.timerDue = 0;
  }
}

function armTimer(database: Database.Database, runtime: DeliveryRuntime, delayMs: number): void {
  if (runtime.stopped || runtime.circuitOpen || runtimes.get(database) !== runtime) return;
  const now = Date.now();
  const targetDue = now + Math.max(0, delayMs);
  if (runtime.timer) {
    if (runtime.timerDue <= targetDue) return;
    clearTimer(runtime);
  }
  const timer = setTimeout(() => {
    runtime.timer = null;
    runtime.timerDue = 0;
    if (runtime.stopped || runtime.circuitOpen || runtimes.get(database) !== runtime) return;
    void runTick(database, runtime);
  }, Math.max(0, targetDue - now));
  timer.unref?.();
  runtime.timer = timer;
  runtime.timerDue = targetDue;
}

function scheduleTick(database: Database.Database, runtime: DeliveryRuntime): void {
  if (runtime.stopped || runtime.circuitOpen || runtimes.get(database) !== runtime) return;
  if (runtime.draining) {
    runtime.wake = true;
    return;
  }
  // New writes may request an earlier wake, but never before the cooldown or
  // transient lock-contention backoff ends.
  armTimer(database, runtime, Math.max(0, deferralDelay(runtime)));
}

/** Non-blocking kick after a new pending state is committed. */
export function scheduleAuditSourceDelivery(database: Database.Database): void {
  let runtime = runtimes.get(database);
  if (!runtime) {
    runtime = createRuntime(database);
    runtimes.set(database, runtime);
  }
  // A new signal is allowed to retry after the circuit opened; it never
  // bypasses an active backoff cooldown or resets the failure counter.
  if (runtime.circuitOpen) {
    runtime.circuitOpen = false;
    runtime.consecutiveFailures = 0;
    runtime.cooldownUntil = 0;
  }
  scheduleTick(database, runtime);
}

/** Startup recovery: bounded requeue of recoverable failures + pending drain. */
export function startAuditSourceDeliveryRecovery(database: Database.Database): void {
  let runtime = runtimes.get(database);
  if (!runtime) {
    runtime = createRuntime(database);
    runtimes.set(database, runtime);
  } else {
    runtime.circuitOpen = false;
    runtime.consecutiveFailures = 0;
    runtime.cooldownUntil = 0;
  }
  runtime.startupCursor = 0;
  runtime.requeueStartup = true;
  scheduleTick(database, runtime);
}

/** Synchronous detach used when the database connection closes. */
export function stopAuditSourceDeliveryRuntime(database: Database.Database): void {
  const runtime = runtimes.get(database);
  if (!runtime) return;
  runtime.stopped = true;
  runtime.wake = false;
  clearTimer(runtime);
  runtimes.delete(database);
}

/** Stop scheduling and wait (bounded) for an in-flight delivery before cleanup. */
export async function suspendAuditSourceDeliveryRuntime(database: Database.Database): Promise<void> {
  const runtime = runtimes.get(database);
  if (!runtime) return;
  stopAuditSourceDeliveryRuntime(database);
  const inFlight = runtime.inFlight;
  if (!inFlight) return;
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, SUSPEND_WAIT_LIMIT_MS);
    timer.unref?.();
    void inFlight.then(finish, finish);
  });
}

function recordTickSuccess(runtime: DeliveryRuntime): void {
  runtime.consecutiveFailures = 0;
  runtime.cooldownUntil = 0;
  runtime.busyAttempts = 0;
  runtime.busyUntil = 0;
}

function recordTickFailure(runtime: DeliveryRuntime, reason: string): void {
  runtime.consecutiveFailures += 1;
  if (runtime.consecutiveFailures >= CIRCUIT_MAX_FAILURES) {
    runtime.circuitOpen = true;
    runtime.cooldownUntil = 0;
    runtime.wake = false;
    clearTimer(runtime);
    console.error("[lucy-proxy] audit source delivery circuit opened", {
      errorCode: "source_delivery_circuit_open",
      consecutiveFailures: runtime.consecutiveFailures,
      reason
    });
    return;
  }
  const backoff = CIRCUIT_BACKOFF_MS[Math.min(runtime.consecutiveFailures - 1, CIRCUIT_BACKOFF_MS.length - 1)];
  runtime.cooldownUntil = Date.now() + backoff;
}

type DeliveryOutcome = "ok" | "failed-recorded" | "failure-unpersisted" | "busy-deferred";

function runTick(database: Database.Database, runtime: DeliveryRuntime): Promise<void> {
  if (runtime.stopped || runtime.circuitOpen || runtimes.get(database) !== runtime) {
    return Promise.resolve();
  }
  if (runtime.draining && runtime.inFlight) {
    runtime.wake = true;
    return runtime.inFlight;
  }
  runtime.draining = true;
  const promise = (async () => {
    let tickFailed = false;
    let tickCompleted = false;
    let busyDeferred = false;
    try {
      let more = false;
      if (runtime.requeueStartup) {
        if (runtime.stopped) return;
        const requeued = requeueRecoverableFailuresBatch(database, runtime);
        if (requeued < DELIVERY_BATCH_LIMIT) runtime.requeueStartup = false;
        else more = true;
      }
      if (runtime.stopped || runtimes.get(database) !== runtime) return;
      const ids = selectDuePendingIds(database, Date.now(), DELIVERY_BATCH_LIMIT);
      if (ids.length >= DELIVERY_BATCH_LIMIT) more = true;
      for (const accessLogId of ids) {
        if (runtime.stopped || runtimes.get(database) !== runtime) return;
        const outcome = await deliverOne(database, accessLogId, runtime);
        if (outcome === "busy-deferred") {
          deferBusy(runtime);
          busyDeferred = true;
          break;
        }
        if (outcome === "failure-unpersisted") {
          tickFailed = true;
          break;
        }
      }
      if (tickFailed) {
        recordTickFailure(runtime, "failure_state_persist_failed");
        runtime.wake = false;
      } else if (busyDeferred) {
        // Transient write-lock contention: defer with bounded backoff without
        // recording a source failure, opening the breaker, or dropping work.
      } else {
        if (more || runtime.requeueStartup) runtime.wake = true;
        tickCompleted = true;
      }
    } catch (error) {
      if (isSqliteBusyError(error)) {
        deferBusy(runtime);
        busyDeferred = true;
      } else {
        tickFailed = true;
        noteAuditWriteFailure("projection");
        console.error("[lucy-proxy] audit source delivery tick failed", {
          errorCode: "source_delivery_tick_failed"
        });
        recordTickFailure(runtime, "tick_error");
        runtime.wake = false;
      }
    } finally {
      runtime.draining = false;
      runtime.inFlight = null;
      if (!runtime.stopped && runtimes.get(database) === runtime) {
        let scheduleOk = true;
        try {
          scheduleNext(database, runtime);
        } catch (error) {
          if (isSqliteBusyError(error)) {
            deferBusy(runtime);
            busyDeferred = true;
            armTimer(database, runtime, Math.max(0, runtime.busyUntil - Date.now()));
          } else {
            scheduleOk = false;
            noteAuditWriteFailure("projection");
            console.error("[lucy-proxy] audit source delivery scheduling failed", {
              errorCode: "source_schedule_failed"
            });
            recordTickFailure(runtime, "schedule_error");
            if (!runtime.circuitOpen) {
              const cooldownDelay = Math.max(0, runtime.cooldownUntil - Date.now());
              armTimer(database, runtime, cooldownDelay);
            }
          }
        }
        // Only clear consecutive failures after both the tick and the next
        // schedule succeeded; a throwing scheduleNext must still trip the breaker.
        if (tickCompleted && !tickFailed && scheduleOk && !busyDeferred) {
          recordTickSuccess(runtime);
        }
      }
    }
  })();
  runtime.inFlight = promise;
  return promise;
}

function scheduleNext(database: Database.Database, runtime: DeliveryRuntime): void {
  if (runtime.stopped || runtime.circuitOpen || runtimes.get(database) !== runtime) return;
  if (runtime.timer) return;
  const deferDelay = deferralDelay(runtime);
  if (deferDelay > 0) {
    armTimer(database, runtime, deferDelay);
    return;
  }
  if (runtime.wake || runtime.requeueStartup) {
    runtime.wake = false;
    armTimer(database, runtime, 0);
    return;
  }
  const row = cachedStatement(
    database,
    "access_log_source_delivery.next_due",
    `SELECT source_next_attempt_at AS due
       FROM ${DELIVERY_TABLE}
      WHERE source_state = 'pending'
      ORDER BY source_next_attempt_at ASC, access_log_id ASC
      LIMIT 1`
  ).get() as { due: number | null } | undefined;
  if (!row) return;
  const delay = Math.max(0, Number(row.due ?? 0) - Date.now());
  armTimer(database, runtime, Math.min(delay, NEXT_RETRY_MAX_DELAY_MS));
}

type PendingRow = {
  id: number;
};

function selectDuePendingIds(database: Database.Database, nowMs: number, limit: number): number[] {
  const rows = cachedStatement(
    database,
    "access_log_source_delivery.select_due",
    `SELECT access_log_id AS id
       FROM ${DELIVERY_TABLE}
      WHERE source_state = 'pending'
        AND source_next_attempt_at <= ?
      ORDER BY source_next_attempt_at ASC, access_log_id ASC
      LIMIT ?`
  ).all(nowMs, limit) as PendingRow[];
  return rows.map((row) => Number(row.id));
}

function requeueRecoverableFailuresBatch(database: Database.Database, runtime: DeliveryRuntime): number {
  const selectStmt = cachedStatement(
    database,
    "access_log_source_delivery.select_requeue",
    `SELECT access_log_id AS id
       FROM ${DELIVERY_TABLE}
      WHERE source_state = 'failed'
        AND source_error_code = 'source_write_failed'
        AND source_expected_json IS NOT NULL
        AND access_log_id > ?
      ORDER BY access_log_id ASC
      LIMIT ?`
  );
  const updateStmt = cachedStatement(
    database,
    "access_log_source_delivery.requeue_one",
    `UPDATE ${DELIVERY_TABLE}
        SET source_state = 'pending',
            source_error_code = NULL,
            source_attempt_count = 0,
            source_next_attempt_at = ?,
            source_updated_at = ?
      WHERE access_log_id = ?
        AND source_state = 'failed'
        AND source_error_code = 'source_write_failed'
        AND source_expected_json IS NOT NULL`
  );
  // Read-only probe first: with nothing to requeue this startup path must not
  // open an immediate write transaction and wait synchronously on a write lock.
  const probeRows = selectStmt.all(runtime.startupCursor, DELIVERY_BATCH_LIMIT) as PendingRow[];
  if (probeRows.length === 0) return 0;
  const tx = database.transaction((): { count: number; lastId: number } => {
    // Re-check inside the immediate transaction: concurrent writers may have
    // changed the rows between the probe and acquiring the write lock.
    const rows = selectStmt.all(runtime.startupCursor, DELIVERY_BATCH_LIMIT) as PendingRow[];
    if (rows.length === 0) return { count: 0, lastId: runtime.startupCursor };
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    let lastId = runtime.startupCursor;
    for (const row of rows) {
      const id = Number(row.id);
      const updated = updateStmt.run(nowMs, nowIso, id);
      if (updated.changes !== 1) throw new Error("source_requeue_update_failed");
      lastId = id;
    }
    return { count: rows.length, lastId };
  });
  const result = runImmediateNoWait(database, () => tx.immediate());
  runtime.startupCursor = result.lastId;
  return result.count;
}

type DeliveryRow = {
  ts: string;
  user_id: string;
  tool: string;
  source_expected_count: number | null;
  source_expected_json: string | null;
};

function parseExpectedSources(json: string | null, expectedCount: number): AuditSourceRecord[] {
  if (json === null) throw new Error("source_payload_invalid");
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error("source_payload_invalid");
  }
  const normalized = normalizeSourceRecords(raw);
  if (!normalized.ok) throw new Error("source_payload_invalid");
  if (normalized.sources.length !== expectedCount) throw new Error("source_payload_invalid");
  return normalized.sources;
}

function markPayloadInvalid(database: Database.Database, accessLogId: number): void {
  const updated = cachedStatement(
    database,
    "access_log_source_delivery.mark_invalid",
    `UPDATE ${DELIVERY_TABLE}
        SET source_state = 'failed',
            source_written_count = 0,
            source_expected_json = NULL,
            source_error_code = 'source_payload_invalid',
            source_attempt_count = 0,
            source_next_attempt_at = 0,
            source_updated_at = ?
      WHERE access_log_id = ? AND source_state = 'pending'`
  ).run(new Date().toISOString(), accessLogId);
  if (updated.changes !== 1) throw new Error("source_invalid_state_update_failed");
}

async function deliverOne(
  database: Database.Database,
  accessLogId: number,
  runtime: DeliveryRuntime
): Promise<DeliveryOutcome> {
  if (runtime.stopped || runtimes.get(database) !== runtime) return "ok";
  const ledgerSeq = await sourceLedgerSeq();
  if (runtime.stopped || runtimes.get(database) !== runtime) return "ok";
  try {
    const delivery = database.transaction((): DeliveryOutcome => {
      if (runtime.stopped || runtimes.get(database) !== runtime) return "ok";
      const row = cachedStatement(
        database,
        "access_log_source_delivery.select_delivery_row",
        `SELECT al.ts, al.user_id, al.tool,
                d.source_expected_count, d.source_expected_json
           FROM ${DELIVERY_TABLE} d
           JOIN access_log al ON al.id = d.access_log_id
          WHERE d.access_log_id = ? AND d.source_state = 'pending'`
      ).get(accessLogId) as DeliveryRow | undefined;
      if (!row) return "ok";
      let expected: AuditSourceRecord[];
      try {
        expected = parseExpectedSources(
          row.source_expected_json,
          Number(row.source_expected_count ?? 0)
        );
      } catch {
        markPayloadInvalid(database, accessLogId);
        noteAuditWriteFailure("projection");
        return "ok";
      }
      const selectActual = cachedStatement(
        database,
        "access_log_sources.select_by_log",
        `SELECT connection_id, schema_name, source_name, physical_table, extraction_method, confidence
           FROM access_log_sources
          WHERE access_log_id = ?`
      );
      const insertStmt = cachedStatement(
        database,
        "audit_source_delivery.insert_source",
        `INSERT INTO access_log_sources
          (access_log_id, ts, user_id, tool, connection_id, schema_name, source_name,
           physical_table, extraction_method, confidence, created_at, ledger_seq)
         VALUES
          (@accessLogId, @ts, @userId, @tool, @connectionId, @schemaName, @sourceName,
           @physicalTable, @extractionMethod, @confidence, @createdAt, @ledgerSeq)`
      );
      const expectedByKey = new Map<string, AuditSourceRecord>();
      for (const source of expected) expectedByKey.set(expectedSourceKey(source), source);
      const existingBefore = selectActual.all(accessLogId) as ActualSourceRow[];
      const existingKeys = new Set<string>();
      for (const actual of existingBefore) {
        const key = actualSourceKey(actual);
        if (key === null || !expectedByKey.has(key) || existingKeys.has(key)) {
          throw new Error("source_set_mismatch");
        }
        existingKeys.add(key);
      }
      const createdAt = new Date().toISOString();
      for (const [key, source] of expectedByKey) {
        if (existingKeys.has(key)) continue;
        const inserted = insertStmt.run({
          accessLogId,
          ts: row.ts,
          userId: row.user_id,
          tool: row.tool,
          connectionId: source.connectionId ?? null,
          schemaName: source.schemaName ?? null,
          sourceName: source.sourceName ?? null,
          physicalTable: source.physicalTable,
          extractionMethod: source.extractionMethod,
          confidence: source.confidence,
          createdAt,
          ledgerSeq
        });
        if (inserted.changes !== 1) throw new Error("source_insert_failed");
      }
      // Verify the exact physical set for this access_log_id before committing:
      // no missing rows, no extras, no duplicates.
      const actualAfter = selectActual.all(accessLogId) as ActualSourceRow[];
      if (!sourceSetMatches(expected, actualAfter)) {
        throw new Error("source_set_mismatch");
      }
      const completed = cachedStatement(
        database,
        "access_log_source_delivery.complete",
        `UPDATE ${DELIVERY_TABLE}
            SET source_state = 'completed',
                source_written_count = ?,
                source_expected_json = NULL,
                source_error_code = NULL,
                source_attempt_count = 0,
                source_next_attempt_at = 0,
                source_updated_at = ?
          WHERE access_log_id = ? AND source_state = 'pending'`
      ).run(expected.length, new Date().toISOString(), accessLogId);
      if (completed.changes !== 1) throw new Error("source_completion_update_failed");
      return "ok";
    });
    return runImmediateNoWait(database, () => delivery.immediate());
  } catch (error) {
    if (isSqliteBusyError(error)) return "busy-deferred";
    noteAuditWriteFailure("projection");
    console.error("[lucy-proxy] audit source delivery failed", {
      accessLogId,
      errorCode: "source_write_failed"
    });
    try {
      return recordDeliveryFailure(database, accessLogId);
    } catch (error) {
      if (isSqliteBusyError(error)) return "busy-deferred";
      console.error("[lucy-proxy] failed to record audit source delivery failure", {
        accessLogId,
        errorCode: "source_state_update_failed"
      });
      return "failure-unpersisted";
    }
  }
}

function recordDeliveryFailure(database: Database.Database, accessLogId: number): DeliveryOutcome {
  const tx = database.transaction((): DeliveryOutcome => {
    const row = cachedStatement(
      database,
      "access_log_source_delivery.select_failure_state",
      `SELECT source_state, source_attempt_count
         FROM ${DELIVERY_TABLE} WHERE access_log_id = ?`
    ).get(accessLogId) as { source_state: string | null; source_attempt_count: number | null } | undefined;
    if (!row || row.source_state !== "pending") return "ok";
    const attempts = Number(row.source_attempt_count ?? 0) + 1;
    const terminal = attempts >= MAX_AUTO_ATTEMPTS;
    const now = Date.now();
    const backoff = RETRY_BACKOFF_MS[Math.min(attempts - 1, RETRY_BACKOFF_MS.length - 1)];
    const nextAttemptAt = terminal ? 0 : now + backoff;
    const updated = cachedStatement(
      database,
      "access_log_source_delivery.record_failure",
      `UPDATE ${DELIVERY_TABLE}
          SET source_state = ?,
              source_error_code = 'source_write_failed',
              source_attempt_count = ?,
              source_next_attempt_at = ?,
              source_updated_at = ?
        WHERE access_log_id = ? AND source_state = 'pending'`
    ).run(
      terminal ? "failed" : "pending",
      attempts,
      nextAttemptAt,
      new Date(now).toISOString(),
      accessLogId
    );
    if (updated.changes !== 1) throw new Error("source_failure_state_update_failed");
    if (terminal) {
      console.error("[lucy-proxy] audit source delivery exhausted retries", {
        accessLogId,
        errorCode: "source_write_failed",
        attempts
      });
    }
    return "failed-recorded";
  });
  return runImmediateNoWait(database, () => tx.immediate());
}
