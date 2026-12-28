/**
 * REQ-0219 D4/D5 — ingress reconciliation and delivery-terminal read.
 *
 * The canonical set is the HTTP ingress ledger (`received` events in
 * `security.sqlite`, read-only). The audit database holds the two projections
 * this module reads by operation id: the access-log ingress row (with the D1
 * `direct_write` observation) and the security-operation projection. In-flight
 * detection is process memory only; a restart leaves no operation in flight.
 *
 * Only summaries and gap keys are persisted. Terminal delivery state is derived
 * on read (D5), never copied into a projection.
 */

import type Database from "better-sqlite3";
import type { SecurityEvent, SecurityResult } from "../security/types.js";
import { AUDIT_PROJECTOR_NAME } from "../security/projector.js";
import type { SecurityStore } from "../security/store.js";
import { ENDPOINT_REGISTRY, isEndpointId } from "./ingress-registry.js";
import { dailySqlite } from "../runtime/daily-writer.js";

export const INGRESS_RECONCILE_WINDOW_MS = 60 * 60_000;
export const INGRESS_SETTLE_GRACE_MS = 15 * 60_000;
export const INGRESS_RETENTION_MS = 365 * 24 * 60 * 60_000;
export const INGRESS_LEDGER_READ_BATCH_SIZE = 500;
export const INGRESS_LEDGER_READ_BUDGET_MS = 1_000;
/** Clock skew tolerance when seeking a window start on the seq primary key. */
export const INGRESS_LEDGER_SEEK_RETREAT_SEQ = INGRESS_LEDGER_READ_BATCH_SIZE;
/**
 * Hard cap on in-window ingress rows held by one window read. Overflow fails the
 * read as `window_too_large` (explicit pending) instead of truncating: a
 * truncating checkpoint would resume with a full array and never progress.
 */
export const INGRESS_RESUME_RECEIVED_MAX = 50_000;

/** Persistent per-window summary. Bounded by the §2.4 "reconcile results" row. */
export const INGRESS_RECONCILE_TABLE = "ingress_reconcile_window";

const TERMINAL_PROJECTION_STATES = new Set(["delivered", "failed", "interrupted"]);

export type IngressReconcileState = "pending" | "settled";
export type IngressPendingReason = "in_flight" | "cursor_lag" | "read_budget_exceeded";

export type IngressReconcileSummary = {
  windowStartMs: number;
  windowEndMs: number;
  state: IngressReconcileState;
  pendingReasons: IngressPendingReason[];
  oldestLiveAtMs?: number;
  ingressCount: number;
  missingCount: number;
  duplicateCount: number;
  noTerminalCount: number;
  missingKeys: string[];
  duplicateKeys: string[];
  noTerminalKeys: string[];
  lateCount: number;
  metadataOnlyCount: number;
  settledAtMs?: number;
  updatedAtMs: number;
  /** Bounded read checkpoint; only present while a read is incomplete. */
  resume?: IngressLedgerReadResume;
};

export type IngressLedgerRecord = {
  operationId: string;
  receivedAt: number;
  /** Last durable ledger sequence for this operation. */
  lastLedgerSeq: number;
  actor?: string;
  actorType?: string;
  endpointId?: string;
  attemptId?: string;
  method?: string;
  sessionId?: string;
  ingressKind?: string;
};

export type IngressAccessProjectionRow = {
  operationId: string;
  directWrite: boolean;
  reconstructedFromLedger: boolean;
};

export type SecurityOperationProjectionRow = {
  operationId: string;
  state: string;
  lastSeq: number;
  detail: string;
};

export type IngressReconcileWindowInput = {
  windowStartMs: number;
  windowEndMs: number;
  nowMs: number;
  retentionCutoffMs: number;
  ledgerEntries: ReadonlyArray<IngressLedgerRecord>;
  windowMaxLedgerSeq: number;
  sopCursor: number;
  accessRows: ReadonlyArray<IngressAccessProjectionRow>;
  sopRows: ReadonlyArray<SecurityOperationProjectionRow>;
  liveOperationIds: ReadonlySet<string>;
  previous?: IngressReconcileSummary;
  /** The window read hit its time budget; keep the window pending. */
  readBudgetExceeded?: boolean;
  /** Read checkpoint from the incomplete ledger read; persisted while pending. */
  resume?: IngressLedgerReadResume;
};

export type IngressDeliveryTerminal =
  | { state: "delivered" }
  | { state: "failed"; reason: string }
  | { state: "interrupted" }
  | { state: "pending"; reason: "in_flight" | "cursor_lag" | "window_not_settled" }
  | {
      state: "unknown";
      reason: "admission_direct_write" | "no_terminal" | "legacy";
    };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS ${INGRESS_RECONCILE_TABLE} (
  window_start_ms      INTEGER PRIMARY KEY,
  window_end_ms        INTEGER NOT NULL,
  state                TEXT NOT NULL CHECK (state IN ('pending', 'settled')),
  pending_reasons      TEXT NOT NULL DEFAULT '[]',
  oldest_live_at_ms    INTEGER,
  ingress_count        INTEGER NOT NULL DEFAULT 0,
  missing_count        INTEGER NOT NULL DEFAULT 0,
  duplicate_count      INTEGER NOT NULL DEFAULT 0,
  no_terminal_count    INTEGER NOT NULL DEFAULT 0,
  missing_keys         TEXT NOT NULL DEFAULT '[]',
  duplicate_keys       TEXT NOT NULL DEFAULT '[]',
  no_terminal_keys     TEXT NOT NULL DEFAULT '[]',
  late_count           INTEGER NOT NULL DEFAULT 0,
  metadata_only_count  INTEGER NOT NULL DEFAULT 0,
  settled_at_ms        INTEGER,
  updated_at_ms        INTEGER NOT NULL,
  resume_seq           INTEGER,
  resume_max_ledger_seq INTEGER,
  resume_stage         TEXT,
  resume_received_json TEXT,
  resume_last_seq_json TEXT,
  resume_last_seq_offset INTEGER
);
CREATE INDEX IF NOT EXISTS idx_irw_window_end ON ${INGRESS_RECONCILE_TABLE}(window_end_ms);
`;

const RESUME_COLUMNS: ReadonlyArray<[string, string]> = [
  ["resume_seq", "INTEGER"],
  ["resume_max_ledger_seq", "INTEGER"],
  ["resume_stage", "TEXT"],
  ["resume_received_json", "TEXT"],
  ["resume_last_seq_json", "TEXT"],
  ["resume_last_seq_offset", "INTEGER"]
];

const schemaReady = new WeakSet<Database.Database>();

export function ensureIngressReconcileSchema(database: Database.Database): void {
  if (schemaReady.has(database)) return;
  database.exec(SCHEMA);
  const existing = new Set(
    (database.prepare(`PRAGMA table_info(${INGRESS_RECONCILE_TABLE})`).all() as Array<{ name: string }>).map(
      (column) => column.name
    )
  );
  for (const [name, type] of RESUME_COLUMNS) {
    if (existing.has(name)) continue;
    database.exec(`ALTER TABLE ${INGRESS_RECONCILE_TABLE} ADD COLUMN ${name} ${type}`);
  }
  schemaReady.add(database);
}

export function ingressReconcileWindowStart(atMs: number): number {
  return Math.floor(atMs / INGRESS_RECONCILE_WINDOW_MS) * INGRESS_RECONCILE_WINDOW_MS;
}

function sortedKeys(values: Iterable<string>): string[] {
  return [...values].sort();
}

function terminalOf(row: SecurityOperationProjectionRow | undefined): boolean {
  return row !== undefined && TERMINAL_PROJECTION_STATES.has(row.state);
}

/**
 * §2.3 order. The table's order is normative: a `delivered`/`failed`
 * projection wins, then the D1 direct-write observation, then `interrupted`,
 * then pending, then `no_terminal`, then `legacy`.
 */
export function resolveIngressDeliveryTerminal(input: {
  operationId: string;
  ledger?: { lastLedgerSeq: number } | null;
  accessRows?: ReadonlyArray<IngressAccessProjectionRow>;
  sopRow?: SecurityOperationProjectionRow | null;
  sopCursor: number;
  liveOperationIds?: ReadonlySet<string>;
  windowSettled: boolean;
}): IngressDeliveryTerminal {
  if (!input.ledger) return { state: "unknown", reason: "legacy" };
  const sop = input.sopRow ?? undefined;
  if (sop?.state === "delivered") return { state: "delivered" };
  if (sop?.state === "failed") {
    return { state: "failed", reason: sop.detail || "failed" };
  }
  if ((input.accessRows ?? []).some((row) => row.directWrite)) {
    return { state: "unknown", reason: "admission_direct_write" };
  }
  if (sop?.state === "interrupted") return { state: "interrupted" };
  if (input.liveOperationIds?.has(input.operationId)) {
    return { state: "pending", reason: "in_flight" };
  }
  if (input.ledger.lastLedgerSeq > input.sopCursor) {
    return { state: "pending", reason: "cursor_lag" };
  }
  if (!input.windowSettled) return { state: "pending", reason: "window_not_settled" };
  return { state: "unknown", reason: "no_terminal" };
}

/**
 * Pure hourly-window reconciliation. `previous` makes a late re-run idempotent
 * and increments `late_count` only for gaps that were actually resolved after
 * the first settlement.
 */
export function reconcileIngressWindow(
  input: IngressReconcileWindowInput
): IngressReconcileSummary {
  const eligible = input.ledgerEntries.filter(
    (entry) =>
      entry.receivedAt >= input.retentionCutoffMs &&
      entry.receivedAt >= input.windowStartMs &&
      entry.receivedAt < input.windowEndMs
  );
  const eligibleIds = new Set(eligible.map((entry) => entry.operationId));
  const live = eligible.filter((entry) => input.liveOperationIds.has(entry.operationId));
  const cursorLag = input.sopCursor < input.windowMaxLedgerSeq;
  const settled =
    input.nowMs >= input.windowEndMs + INGRESS_SETTLE_GRACE_MS &&
    live.length === 0 &&
    !cursorLag &&
    !input.readBudgetExceeded;

  if (!settled) {
    const pendingReasons: IngressPendingReason[] = [];
    if (live.length > 0) pendingReasons.push("in_flight");
    if (cursorLag) pendingReasons.push("cursor_lag");
    if (input.readBudgetExceeded) pendingReasons.push("read_budget_exceeded");
    return {
      windowStartMs: input.windowStartMs,
      windowEndMs: input.windowEndMs,
      state: "pending",
      pendingReasons,
      oldestLiveAtMs: live.length > 0 ? Math.min(...live.map((entry) => entry.receivedAt)) : undefined,
      ingressCount: eligible.length,
      missingCount: input.previous?.missingCount ?? 0,
      duplicateCount: input.previous?.duplicateCount ?? 0,
      noTerminalCount: input.previous?.noTerminalCount ?? 0,
      missingKeys: input.previous?.missingKeys ?? [],
      duplicateKeys: input.previous?.duplicateKeys ?? [],
      noTerminalKeys: input.previous?.noTerminalKeys ?? [],
      lateCount: input.previous?.lateCount ?? 0,
      metadataOnlyCount: input.previous?.metadataOnlyCount ?? 0,
      settledAtMs: input.previous?.settledAtMs,
      updatedAtMs: input.nowMs,
      resume: input.readBudgetExceeded ? input.resume : undefined
    };
  }

  const accessByOperation = new Map<string, IngressAccessProjectionRow[]>();
  for (const row of input.accessRows) {
    if (!eligibleIds.has(row.operationId)) continue;
    const group = accessByOperation.get(row.operationId);
    if (group) group.push(row);
    else accessByOperation.set(row.operationId, [row]);
  }
  const sopByOperation = new Map<string, SecurityOperationProjectionRow>();
  for (const row of input.sopRows) {
    if (eligibleIds.has(row.operationId)) sopByOperation.set(row.operationId, row);
  }

  const missing = new Set<string>();
  const duplicate = new Set<string>();
  const noTerminal = new Set<string>();
  const metadataOnly = new Set<string>();
  for (const entry of eligible) {
    const rows = accessByOperation.get(entry.operationId) ?? [];
    if (rows.length === 0) missing.add(entry.operationId);
    if (rows.length > 1) duplicate.add(entry.operationId);
    if (rows.some((row) => row.reconstructedFromLedger)) metadataOnly.add(entry.operationId);
    if (!rows.some((row) => row.directWrite) && !terminalOf(sopByOperation.get(entry.operationId))) {
      noTerminal.add(entry.operationId);
    }
  }

  let lateCount = input.previous?.lateCount ?? 0;
  if (input.previous) {
    const resolved = new Set<string>();
    for (const key of input.previous.missingKeys) if (!missing.has(key)) resolved.add(key);
    for (const key of input.previous.noTerminalKeys) if (!noTerminal.has(key)) resolved.add(key);
    for (const key of input.previous.duplicateKeys) if (!duplicate.has(key)) resolved.add(key);
    lateCount += resolved.size;
  }

  return {
    windowStartMs: input.windowStartMs,
    windowEndMs: input.windowEndMs,
    state: "settled",
    pendingReasons: [],
    oldestLiveAtMs: undefined,
    ingressCount: eligible.length,
    missingCount: missing.size,
    duplicateCount: duplicate.size,
    noTerminalCount: noTerminal.size,
    missingKeys: sortedKeys(missing),
    duplicateKeys: sortedKeys(duplicate),
    noTerminalKeys: sortedKeys(noTerminal),
    lateCount,
    metadataOnlyCount: metadataOnly.size,
    settledAtMs: input.previous?.settledAtMs ?? input.nowMs,
    updatedAtMs: input.nowMs
  };
}

function parseJsonKeys(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === "string") : [];
  } catch {
    return [];
  }
}

/** Corrupt or partially invalid payload returns undefined so the whole resume is discarded. */
function parseResumeReceived(raw: string): SecurityEvent[] | undefined {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length > INGRESS_RESUME_RECEIVED_MAX) return undefined;
    const valid = parsed.every(
      (value) =>
        typeof value === "object" &&
        value !== null &&
        typeof (value as SecurityEvent).seq === "number" &&
        typeof (value as SecurityEvent).operationId === "string" &&
        typeof (value as SecurityEvent).createdAt === "number"
    );
    return valid ? (parsed as SecurityEvent[]) : undefined;
  } catch {
    return undefined;
  }
}

/** Persist only the fields the window read consumes; keeps the row small. */
function compactResumeReceived(received: ReadonlyArray<SecurityEvent>): string {
  return JSON.stringify(
    received.map((event) => ({
      seq: event.seq,
      operationId: event.operationId,
      createdAt: event.createdAt,
      actor: event.actor,
      actorType: event.actorType,
      endpointId: event.endpointId,
      resultSummary: event.resultSummary
    }))
  );
}

function parseLastSeq(raw: string): Record<string, number> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "number") out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

function rowToSummary(row: Record<string, unknown>): IngressReconcileSummary {
  const resumeSeq = row.resume_seq === null || row.resume_seq === undefined ? undefined : Number(row.resume_seq);
  const resumeReceived =
    resumeSeq === undefined ? undefined : parseResumeReceived(String(row.resume_received_json ?? "[]"));
  return {
    windowStartMs: Number(row.window_start_ms),
    windowEndMs: Number(row.window_end_ms),
    state: row.state === "settled" ? "settled" : "pending",
    pendingReasons: parseJsonKeys(String(row.pending_reasons ?? "[]")) as IngressPendingReason[],
    oldestLiveAtMs:
      row.oldest_live_at_ms === null || row.oldest_live_at_ms === undefined
        ? undefined
        : Number(row.oldest_live_at_ms),
    ingressCount: Number(row.ingress_count ?? 0),
    missingCount: Number(row.missing_count ?? 0),
    duplicateCount: Number(row.duplicate_count ?? 0),
    noTerminalCount: Number(row.no_terminal_count ?? 0),
    missingKeys: parseJsonKeys(String(row.missing_keys ?? "[]")),
    duplicateKeys: parseJsonKeys(String(row.duplicate_keys ?? "[]")),
    noTerminalKeys: parseJsonKeys(String(row.no_terminal_keys ?? "[]")),
    lateCount: Number(row.late_count ?? 0),
    metadataOnlyCount: Number(row.metadata_only_count ?? 0),
    settledAtMs:
      row.settled_at_ms === null || row.settled_at_ms === undefined ? undefined : Number(row.settled_at_ms),
    updatedAtMs: Number(row.updated_at_ms ?? 0),
    resume:
      resumeSeq === undefined || resumeReceived === undefined
        ? undefined
        : {
            afterSeq: resumeSeq,
            maxLedgerSeq: Number(row.resume_max_ledger_seq ?? 0),
            stage: String(row.resume_stage ?? "events") === "last_seq" ? "last_seq" : "events",
            received: resumeReceived,
            lastSeq: parseLastSeq(String(row.resume_last_seq_json ?? "{}")),
            lastSeqOffset: Number(row.resume_last_seq_offset ?? 0)
          }
  };
}

export function readIngressReconcileWindow(
  database: Database.Database,
  windowStartMs: number
): IngressReconcileSummary | undefined {
  ensureIngressReconcileSchema(database);
  const row = database
    .prepare(`SELECT * FROM ${INGRESS_RECONCILE_TABLE} WHERE window_start_ms = ?`)
    .get(windowStartMs) as Record<string, unknown> | undefined;
  return row ? rowToSummary(row) : undefined;
}

async function persistSummary(database: Database.Database, summary: IngressReconcileSummary): Promise<void> {
  await dailySqlite(database, "ingress-reconcile", () =>
    database
    .prepare(
      `INSERT INTO ${INGRESS_RECONCILE_TABLE}
         (window_start_ms, window_end_ms, state, pending_reasons, oldest_live_at_ms,
          ingress_count, missing_count, duplicate_count, no_terminal_count,
          missing_keys, duplicate_keys, no_terminal_keys, late_count,
          metadata_only_count, settled_at_ms, updated_at_ms,
          resume_seq, resume_max_ledger_seq, resume_stage, resume_received_json,
          resume_last_seq_json, resume_last_seq_offset)
       VALUES
         (@windowStartMs, @windowEndMs, @state, @pendingReasons, @oldestLiveAtMs,
          @ingressCount, @missingCount, @duplicateCount, @noTerminalCount,
          @missingKeys, @duplicateKeys, @noTerminalKeys, @lateCount,
          @metadataOnlyCount, @settledAtMs, @updatedAtMs,
          @resumeSeq, @resumeMaxLedgerSeq, @resumeStage, @resumeReceivedJson,
          @resumeLastSeqJson, @resumeLastSeqOffset)
       ON CONFLICT(window_start_ms) DO UPDATE SET
         window_end_ms = excluded.window_end_ms,
         state = excluded.state,
         pending_reasons = excluded.pending_reasons,
         oldest_live_at_ms = excluded.oldest_live_at_ms,
         ingress_count = excluded.ingress_count,
         missing_count = excluded.missing_count,
         duplicate_count = excluded.duplicate_count,
         no_terminal_count = excluded.no_terminal_count,
         missing_keys = excluded.missing_keys,
         duplicate_keys = excluded.duplicate_keys,
         no_terminal_keys = excluded.no_terminal_keys,
         late_count = excluded.late_count,
         metadata_only_count = excluded.metadata_only_count,
         settled_at_ms = excluded.settled_at_ms,
         updated_at_ms = excluded.updated_at_ms,
         resume_seq = excluded.resume_seq,
         resume_max_ledger_seq = excluded.resume_max_ledger_seq,
         resume_stage = excluded.resume_stage,
         resume_received_json = excluded.resume_received_json,
         resume_last_seq_json = excluded.resume_last_seq_json,
         resume_last_seq_offset = excluded.resume_last_seq_offset`
    )
    .run({
      windowStartMs: summary.windowStartMs,
      windowEndMs: summary.windowEndMs,
      state: summary.state,
      pendingReasons: JSON.stringify(summary.pendingReasons),
      oldestLiveAtMs: summary.oldestLiveAtMs ?? null,
      ingressCount: summary.ingressCount,
      missingCount: summary.missingCount,
      duplicateCount: summary.duplicateCount,
      noTerminalCount: summary.noTerminalCount,
      missingKeys: JSON.stringify(summary.missingKeys),
      duplicateKeys: JSON.stringify(summary.duplicateKeys),
      noTerminalKeys: JSON.stringify(summary.noTerminalKeys),
      lateCount: summary.lateCount,
      metadataOnlyCount: summary.metadataOnlyCount,
      settledAtMs: summary.settledAtMs ?? null,
      updatedAtMs: summary.updatedAtMs,
      resumeSeq: summary.resume?.afterSeq ?? null,
      resumeMaxLedgerSeq: summary.resume?.maxLedgerSeq ?? null,
      resumeStage: summary.resume?.stage ?? null,
      resumeReceivedJson: summary.resume ? compactResumeReceived(summary.resume.received) : null,
      resumeLastSeqJson: summary.resume ? JSON.stringify(summary.resume.lastSeq) : null,
      resumeLastSeqOffset: summary.resume?.lastSeqOffset ?? null
    })
  );
}

function chunks<T>(values: ReadonlyArray<T>, size = 500): T[][] {
  const out: T[][] = [];
  for (let offset = 0; offset < values.length; offset += size) {
    out.push(values.slice(offset, offset + size) as T[]);
  }
  return out;
}

function readAccessRows(
  database: Database.Database,
  operationIds: ReadonlyArray<string>
): IngressAccessProjectionRow[] {
  const out: IngressAccessProjectionRow[] = [];
  for (const part of chunks(operationIds)) {
    const marks = part.map(() => "?").join(", ");
    const rows = database
      .prepare(
        `SELECT operation_id, direct_write, reconstructed_from_ledger
           FROM access_log
          WHERE operation_id IN (${marks})`
      )
      .all(...part) as Array<{
      operation_id: string;
      direct_write: number | null;
      reconstructed_from_ledger: number | null;
    }>;
    for (const row of rows) {
      out.push({
        operationId: row.operation_id,
        directWrite: Number(row.direct_write) === 1,
        reconstructedFromLedger: Number(row.reconstructed_from_ledger) === 1
      });
    }
  }
  return out;
}

function readSopRows(
  database: Database.Database,
  operationIds: ReadonlyArray<string>
): SecurityOperationProjectionRow[] {
  const out: SecurityOperationProjectionRow[] = [];
  for (const part of chunks(operationIds)) {
    const marks = part.map(() => "?").join(", ");
    const rows = database
      .prepare(
        `SELECT operation_id, state, last_seq, detail
           FROM security_operation_projection
          WHERE operation_id IN (${marks})`
      )
      .all(...part) as Array<{ operation_id: string; state: string; last_seq: number; detail: string }>;
    for (const row of rows) {
      out.push({
        operationId: row.operation_id,
        state: row.state,
        lastSeq: Number(row.last_seq),
        detail: row.detail ?? ""
      });
    }
  }
  return out;
}

function readSopCursor(database: Database.Database): number {
  const row = database
    .prepare("SELECT last_seq FROM security_projection_cursor WHERE projector = ?")
    .get(AUDIT_PROJECTOR_NAME) as { last_seq: number } | undefined;
  return row?.last_seq ?? 0;
}

export type RunIngressReconcileInput = {
  windowStartMs: number;
  windowEndMs: number;
  nowMs: number;
  retentionCutoffMs: number;
  ledgerEntries: ReadonlyArray<IngressLedgerRecord>;
  windowMaxLedgerSeq: number;
  liveOperationIds: ReadonlySet<string>;
  readBudgetExceeded?: boolean;
  resume?: IngressLedgerReadResume;
};

/**
 * Read both projections, reconcile, and upsert the window summary. Returns the
 * summary even when no ingress survives the retention cutoff; such a window is
 * not persisted so empty hourly rows never accumulate.
 */
export async function runIngressReconcileWindow(
  database: Database.Database,
  input: RunIngressReconcileInput
): Promise<IngressReconcileSummary> {
  await dailySqlite(database, "ingress-reconcile", () => ensureIngressReconcileSchema(database));
  const eligible = input.ledgerEntries.filter(
    (entry) => entry.receivedAt >= input.retentionCutoffMs
  );
  const operationIds = eligible.map((entry) => entry.operationId);
  const previous = readIngressReconcileWindow(database, input.windowStartMs);
  const summary = reconcileIngressWindow({
    ...input,
    sopCursor: readSopCursor(database),
    accessRows: readAccessRows(database, operationIds),
    sopRows: readSopRows(database, operationIds),
    previous
  });
  if (eligible.length > 0 || summary.resume) await persistSummary(database, summary);
  return summary;
}

/**
 * Manual backfill for a reconciled gap. It writes one access-log row with only
 * ledger-known fields, marks `reconstructed_from_ledger`, and records no
 * direct-write observation. Delivery therefore reads as `unknown` (`no_terminal`).
 */
export async function insertReconstructedIngressRow(
  database: Database.Database,
  record: {
    operationId: string;
    receivedAt: number;
    actor?: string;
    endpointId?: string;
    attemptId?: string;
    ingressKind?: string;
    tool?: string;
  }
): Promise<boolean> {
  const existing = database
    .prepare("SELECT id FROM access_log WHERE operation_id = ?")
    .get(record.operationId);
  if (existing) return false;
  return dailySqlite(database, "ingress-reconcile", () => {
    database
    .prepare(
      `INSERT INTO access_log
         (ts, user_id, tool, outcome, duration_ms, request_id,
          operation_id, ingress_event_id, endpoint_id, attempt_id, ingress_kind,
          direct_write, reconstructed_from_ledger)
       VALUES
         (@ts, @userId, @tool, 'unknown', 0, @requestId,
          @operationId, @ingressEventId, @endpointId, @attemptId, @ingressKind,
          0, 1)`
    )
    .run({
      ts: new Date(record.receivedAt).toISOString(),
      userId: record.actor ?? "unknown",
      tool: record.tool ?? "unknown",
      requestId: record.operationId,
      operationId: record.operationId,
      ingressEventId: `${record.operationId}:received`,
      endpointId: record.endpointId ?? null,
      attemptId: record.attemptId ?? null,
      ingressKind: record.ingressKind ?? null
    });
    return true;
  });
}

export type IngressLedgerWindow = {
  entries: IngressLedgerRecord[];
  maxLedgerSeq: number;
};

export type IngressLedgerReadResume = {
  afterSeq: number;
  maxLedgerSeq: number;
  received: SecurityEvent[];
  lastSeq: Record<string, number>;
  lastSeqOffset: number;
  stage: "events" | "last_seq";
};

export type IngressLedgerReadOptions = {
  batchSize?: number;
  budgetMs?: number;
  now?: () => number;
  yield?: () => Promise<void>;
  resume?: IngressLedgerReadResume;
  /** Cap on in-window ingress rows for one read; overflow returns `window_too_large`. */
  maxReceived?: number;
  /** Test hook: number of ledger rows returned by each seq-range read. */
  onRowsRead?: (rows: number) => void;
};

export type LedgerWindowResult =
  | { ok: true; value: IngressLedgerWindow }
  | { ok: false; reason: string; resume?: IngressLedgerReadResume };

function parseSummary(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * Read the HTTP ingress set for a window from the canonical ledger. Read-only:
 * no `received`, cursor, or recovery event is written here.
 *
 * Batches are seq-cursor bounded and yield between batches. The time budget
 * returns `read_budget_exceeded` with a resume checkpoint; callers must keep
 * the window pending instead of settling a partial read.
 *
 * HTTP universe: `appendIngressReceived` is the only writer of `received`
 * (`webui/server/proxy/mcp-proxy.ts:10832`, the HTTP ingress route). The
 * ledger endpoint field is still checked so a non-HTTP writer cannot enter
 * the canonical set.
 */
export async function readIngressLedgerWindow(
  store: SecurityStore,
  windowStartMs: number,
  windowEndMs: number,
  options: IngressLedgerReadOptions = {}
): Promise<LedgerWindowResult> {
  const batchSize = Math.max(1, Math.min(options.batchSize ?? INGRESS_LEDGER_READ_BATCH_SIZE, 1_000));
  const budgetMs = options.budgetMs ?? INGRESS_LEDGER_READ_BUDGET_MS;
  const now = options.now ?? Date.now;
  const yieldToEventLoop =
    options.yield ?? (() => new Promise<void>((resolve) => setImmediate(resolve)));
  const startedAt = now();
  const maxReceived = options.maxReceived ?? INGRESS_RESUME_RECEIVED_MAX;

  const resume = options.resume;
  const max = store.maxEventSeq();
  if (!max.ok) return { ok: false, reason: `max_seq_failed:${max.reason}` };
  let maxLedgerSeq = Math.max(max.value, resume?.maxLedgerSeq ?? 0);
  if (maxLedgerSeq === 0) return { ok: true, value: { entries: [], maxLedgerSeq: 0 } };

  let afterSeq = resume?.afterSeq ?? 0;
  const received: SecurityEvent[] = resume?.received ? [...resume.received] : [];
  let stage: IngressLedgerReadResume["stage"] = resume?.stage ?? "events";

  if (!resume && stage === "events") {
    const seek = seekWindowStartSeq(store, maxLedgerSeq, windowStartMs);
    if (!seek.ok) return seek;
    afterSeq = seek.afterSeq;
  }

  const checkpoint = (
    reason: string,
    nextAfterSeq: number,
    lastSeq: Record<string, number> = resume?.lastSeq ?? {},
    lastSeqOffset = resume?.lastSeqOffset ?? 0
  ): LedgerWindowResult => ({
    ok: false,
    reason,
    resume: {
      afterSeq: nextAfterSeq,
      maxLedgerSeq,
      received,
      lastSeq,
      lastSeqOffset,
      stage
    }
  });

  if (stage === "events") {
    let pastWindowEnd = false;
    let endLookahead = 1;
    while (afterSeq < maxLedgerSeq) {
      if (now() - startedAt > budgetMs) {
        return checkpoint("read_budget_exceeded", afterSeq);
      }
      const events: SecurityResult<SecurityEvent[]> = store.listReceivedEventsBySeqRange(
        afterSeq,
        maxLedgerSeq,
        batchSize
      );
      if (!events.ok) return { ok: false, reason: `list_events_failed:${events.reason}` };
      options.onRowsRead?.(events.value.length);
      if (events.value.length === 0) break;
      for (const event of events.value) {
        if (!isHttpIngressEvent(event)) continue;
        if (event.createdAt < windowStartMs) continue;
        if (event.createdAt >= windowEndMs) {
          pastWindowEnd = true;
          continue;
        }
        received.push(event);
      }
      afterSeq = events.value[events.value.length - 1]!.seq;
      if (received.length > maxReceived) {
        return { ok: false, reason: "window_too_large" };
      }
      if (events.value.length < batchSize) break;
      if (pastWindowEnd && endLookahead-- <= 0) break;
      await yieldToEventLoop();
    }
    stage = "last_seq";
  }

  const lastSeq: Record<string, number> = { ...(resume?.lastSeq ?? {}) };
  let lastSeqOffset = resume?.lastSeqOffset ?? 0;
  const operationIds = received.map((event) => event.operationId);
  while (lastSeqOffset < operationIds.length) {
    if (now() - startedAt > budgetMs) {
      return checkpoint("read_budget_exceeded", afterSeq, lastSeq, lastSeqOffset);
    }
    const part = operationIds.slice(lastSeqOffset, lastSeqOffset + batchSize);
    const marks = store.lastEventSeqByOperations(part);
    if (!marks.ok) return { ok: false, reason: `last_seq_failed:${marks.reason}` };
    Object.assign(lastSeq, marks.value);
    lastSeqOffset += part.length;
    if (lastSeqOffset < operationIds.length) await yieldToEventLoop();
  }

  return {
    ok: true,
    value: {
      maxLedgerSeq,
      entries: received.map((event) => {
        const summary = parseSummary(event.resultSummary);
        const summaryEndpointId = typeof summary.endpoint_id === "string" ? summary.endpoint_id : undefined;
        return {
          operationId: event.operationId,
          receivedAt: event.createdAt,
          lastLedgerSeq: lastSeq[event.operationId] ?? event.seq,
          actor: event.actor,
          actorType: event.actorType,
          endpointId: summaryEndpointId ?? event.endpointId ?? "unknown",
          attemptId: typeof summary.attempt_id === "string" ? summary.attempt_id : undefined,
          method: typeof summary.method === "string" ? summary.method : undefined,
          sessionId: typeof summary.session_id === "string" ? summary.session_id : undefined
        };
      })
    }
  };
}

function isHttpIngressEvent(event: SecurityEvent): boolean {
  const endpointId = event.endpointId;
  // Legacy rows may predate endpoint registration. NULL is not evidence of a
  // stdio ingress, so keep it in the canonical set as `unknown` rather than
  // silently dropping a legitimate HTTP admission.
  if (endpointId === null || endpointId === undefined) return true;
  if (!isEndpointId(endpointId)) return false;
  return ENDPOINT_REGISTRY[endpointId].transport !== "stdio";
}

/**
 * Locate the first sequence whose event time can reach `windowStartMs`.
 *
 * Time is monotonic on the autoincrement `seq` because `insertEvent` stamps
 * `created_at` from the store clock at insert (`security/store.ts:598`). The
 * clock can step backwards, so the result retreats one batch and the caller
 * still filters in memory; the seek only avoids scanning the whole ledger.
 */
function seekWindowStartSeq(
  store: SecurityStore,
  maxLedgerSeq: number,
  windowStartMs: number
): { ok: true; afterSeq: number } | { ok: false; reason: string } {
  let lo = 1;
  let hi = maxLedgerSeq + 1;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const at = store.eventCreatedAtAtSeq(mid);
    if (!at.ok) return { ok: false, reason: `seek_time_failed:${at.reason}` };
    if (at.value === undefined || at.value >= windowStartMs) hi = mid;
    else lo = mid + 1;
  }
  return { ok: true, afterSeq: Math.max(0, lo - 1 - INGRESS_LEDGER_SEEK_RETREAT_SEQ) };
}
