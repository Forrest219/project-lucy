/**
 * Trace / Evidence Kernel — 202608-01 P0 MVP
 *
 * Append-only event store for `trace_events` and `evidence_events` tables.
 * Backed by the same `.ktx-ui/audit.sqlite` used by `webui/server/admin/audit.ts`
 * (no second audit database).
 *
 * Hard rules:
 *  - Events are append-only. There is no UPDATE path; corrections use new
 *    `superseded` / `reviewer_override` evidence rows.
 *  - Hot store data boundary:
 *      Allowed: Trace Envelope, Evidence Ref, Policy Decision, Artifact Hashes,
 *               Reviewer / Override signatures, redacted metadata,
 *               SQL AST hash / normalized summary / redacted structural metadata.
 *      Forbidden: 物理结果集明细, 原始 SQL AST, 未脱敏 Token / secret,
 *                 完整原始问题, 数据库凭据, 客户行级样本, SQL AST 原文.
 *  - New SQLite files MUST set `PRAGMA auto_vacuum = INCREMENTAL` before table
 *    creation. Existing files that do not match only WARN, never auto-`VACUUM`.
 *  - All connections set `busyTimeout: 5000` so concurrent writers wait briefly
 *    instead of surfacing SQLITE_BUSY to callers.
 *  - Test code MUST use `:memory:` or a unique temp file; this module never
 *    resolves a real `.ktx-ui/audit.sqlite` on its own — it accepts an
 *    explicit `database` handle from the caller so tests stay isolated.
 */
import type Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { noteAuditWriteFailure } from "../proxy/audit-write-health.js";

export type LucySpanType =
  | "reindex"
  | "mcp_initialize"
  | "mcp_tools_list"
  | "mcp_tools_call"
  | "policy_decision"
  | "ktx_retrieval"
  | "sql_plan"
  | "sql_execute"
  | "eval_run"
  | "publish_gate"
  | "copilot_candidate";

export type LucySpanStatus = "ok" | "error" | "denied" | "running";
export type LucyActorKind = "agent" | "admin" | "system" | "reviewer";

export type EvidenceRelation =
  | "observed"
  | "used"
  | "denied_by"
  | "superseded"
  | "reviewer_override"
  | "promoted";

export interface PolicyDecisionMetadata {
  allowed: boolean;
  reason?: string;
  toolName?: string;
  permissionSnapshotHash?: string;
  matchedRule?: string;
  source?: "access_policy" | "rate_limit" | "tool_exposure" | "wiki_acl" | "other";
}

export interface WriteTraceEventInput {
  traceId: string;
  spanId: string;
  parentSpanId?: string | null;
  spanType: LucySpanType;
  actorKind: LucyActorKind;
  actorId?: string | null;
  status: LucySpanStatus;
  startedAt: string;
  endedAt?: string | null;
  sessionId?: string | null;
  turnId?: string | null;
  requestId?: string | null;
  policyDecision?: PolicyDecisionMetadata | null;
  artifactHashes?: string[];
  metadata?: Record<string, unknown>;
}

export interface WriteEvidenceRefInput {
  traceEventId?: number | null;
  traceId: string;
  evidenceKind: string;
  evidenceRef: string;
  evidenceVersion?: string | null;
  evidenceHash?: string | null;
  relation: EvidenceRelation;
  reviewer?: Record<string, unknown> | null;
  metadata?: Record<string, unknown>;
}

export interface TraceEventRow {
  id: number;
  traceId: string;
  sessionId: string | null;
  turnId: string | null;
  spanId: string;
  parentSpanId: string | null;
  spanType: LucySpanType;
  actorKind: LucyActorKind;
  actorId: string | null;
  status: LucySpanStatus;
  startedAt: string;
  endedAt: string | null;
  requestId: string | null;
  policyDecision: PolicyDecisionMetadata | null;
  artifactHashes: string[];
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface EvidenceEventRow {
  id: number;
  traceEventId: number | null;
  traceId: string;
  evidenceKind: string;
  evidenceRef: string;
  evidenceVersion: string | null;
  evidenceHash: string | null;
  relation: EvidenceRelation;
  reviewer: Record<string, unknown> | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface ListTraceEventsFilter {
  traceId?: string;
  turnId?: string;
  spanType?: LucySpanType;
  status?: LucySpanStatus;
  limit?: number;
}

// Retention defaults are referenced from `docs/specs/lucy-202608-reliable-delivery-upgrade-spec.md`
// and `webui/docs/62-trace-evidence-kernel-spec.md`. We expose them so the verifier
// can assert them at runtime without hard-coding magic numbers.
export const TRACE_RETENTION_DAYS = 365;
export const TRACE_MAX_ROWS = 500_000;
export const TRACE_MAX_BYTES = 1_073_741_824; // 1 GiB

const MAX_METADATA_KEYS = 64;
const MAX_METADATA_STRING_CHARS = 4_096;
const MAX_ARTIFACT_HASHES = 32;
const SENSITIVE_KEY_RE = /(?:password|passwd|pwd|token|secret|api[-_]?key|authorization|credential|private[-_]?key|cert)/i;
const SENSITIVE_VALUE_RE = /\b(password|passwd|pwd|token|secret|api[-_]?key|authorization|credential|private[-_]?key|cert)\b\s*[:=]\s*(?:Bearer\s+)?([^,\s;]+)/gi;
const BEARER_VALUE_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi;
const HIGH_ENTROPY_SECRET_RE = /\b(?:sk|pk|ak|rk|pat|ghp|gho|glpat|xox[baprs]?|eyJ)[A-Za-z0-9._~+/=-]{16,}\b/g;
const BLACKLIST_EVIDENCE_KEYS = new Set([
  "raw_sql_ast",
  "raw_query",
  "raw_token",
  "raw_result_row",
  "full_question_payload",
  "database_credential"
]);
const BLACKLIST_EVIDENCE_KINDS = new Set([
  "raw_sql_ast",
  "raw_token",
  "raw_result_row",
  "full_question_payload"
]);

let warnedNonIncrementalVacuum = false;

/**
 * P1-47 B-line (FDE R07 / F2++): keep automatic WAL checkpoints small so a rebuild
 * write-slice commit cannot copy ~4 MiB (SQLite default 1000 pages) in one
 * synchronous stretch on a throttled disk.
 * 25 pages ≈ 100 KiB (was 50 after F2+; r07-p99-2 livez p99 441 still > 400).
 */
export const AUDIT_WAL_AUTOCHECKPOINT_PAGES = 25;

/**
 * Prepare a database connection for use as the trace / evidence hot store.
 *
 * MUST be called immediately after opening a new `better-sqlite3` connection,
 * BEFORE the first `CREATE TABLE`. Sets `journal_mode = WAL`, `busy_timeout = 5000`,
 * `wal_autocheckpoint = AUDIT_WAL_AUTOCHECKPOINT_PAGES`, and `auto_vacuum = INCREMENTAL`
 * on fresh databases. For existing databases where the auto_vacuum mode does not match,
 * this emits a one-time warning instead of triggering a long full VACUUM on a live
 * production file.
 */
export function prepareTraceDatabase(database: Database.Database, timeoutMs = 5000): void {
  const timeout = Math.max(0, Math.floor(timeoutMs));
  database.pragma("journal_mode = WAL");
  if (process.env.LUCY_SPLIT_READONLY_TEST === "1") {
    // Keep a competing writer and checkpoint from occupying the Proxy event loop for seconds.
    database.pragma(`busy_timeout = ${Math.min(75, timeout)}`);
    database.pragma("wal_autocheckpoint = 1000");
  } else {
    database.pragma(`busy_timeout = ${timeout}`);
    database.pragma(`wal_autocheckpoint = ${AUDIT_WAL_AUTOCHECKPOINT_PAGES}`);
  }
  configureIncrementalVacuum(database);
}

/**
 * Ensure `trace_events` and `evidence_events` exist on the given database.
 * Idempotent: safe to run on every connection. The caller owns the connection
 * (and therefore the `busyTimeout` / WAL settings).
 */
export function ensureTraceEvidenceSchema(database: Database.Database): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS trace_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      trace_id TEXT NOT NULL,
      session_id TEXT,
      turn_id TEXT,
      span_id TEXT NOT NULL,
      parent_span_id TEXT,
      span_type TEXT NOT NULL,
      actor_kind TEXT NOT NULL,
      actor_id TEXT,
      status TEXT NOT NULL,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      request_id TEXT,
      policy_decision_json TEXT,
      artifact_hashes_json TEXT NOT NULL DEFAULT '[]',
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_trace_events_trace ON trace_events(trace_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_trace_events_turn ON trace_events(turn_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_trace_events_type_status ON trace_events(span_type, status, created_at);
    CREATE INDEX IF NOT EXISTS idx_trace_events_created ON trace_events(created_at, trace_id);

    CREATE TABLE IF NOT EXISTS evidence_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      trace_event_id INTEGER,
      trace_id TEXT NOT NULL,
      evidence_kind TEXT NOT NULL,
      evidence_ref TEXT NOT NULL,
      evidence_version TEXT,
      evidence_hash TEXT,
      relation TEXT NOT NULL,
      reviewer_json TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      FOREIGN KEY(trace_event_id) REFERENCES trace_events(id)
    );
    CREATE INDEX IF NOT EXISTS idx_evidence_events_trace ON evidence_events(trace_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_evidence_events_relation ON evidence_events(relation, created_at);
  `);
}

/**
 * Configure `auto_vacuum = INCREMENTAL` only when the database file is empty
 * (newly created) so that we don't trigger a long-running full VACUUM on a
 * real `.ktx-ui/audit.sqlite`. Existing non-matching files get a single
 * warning that we never re-emit.
 *
 * IMPORTANT: SQLite only honours `auto_vacuum` changes that happen before any
 * table is created. We rely on callers using `prepareTraceDatabase()` first.
 * For databases that already have tables, we warn and skip the change.
 */
function configureIncrementalVacuum(database: Database.Database): void {
  const current = (database.pragma("auto_vacuum", { simple: true }) as unknown) as number | string;
  // SQLite returns 0 (NONE), 1 (FULL), 2 (INCREMENTAL). Stringify to normalise.
  const normalized = typeof current === "string" ? current.toLowerCase() : String(current);
  if (normalized === "2" || normalized === "incremental") return;

  // Distinguish "no tables yet" (safe to set) from "tables exist" (warn only).
  const tables = database
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
    .all() as Array<{ name: string }>;
  if (tables.length === 0) {
    // SQLite only persists the new auto_vacuum setting into the file header
    // after a VACUUM. On an empty brand-new DB this is instant (no pages to
    // rewrite) and safe. We still gate on `tables.length === 0` so we never
    // run a full VACUUM on a production-sized audit.sqlite.
    database.pragma("auto_vacuum = INCREMENTAL");
    database.exec(`VACUUM`);
    return;
  }

  if (claimAutoVacuumWarn(Date.now(), database)) {
    warnedNonIncrementalVacuum = true;
    // eslint-disable-next-line no-console
    console.warn(
      "[trace-evidence] existing audit.sqlite is not in auto_vacuum=INCREMENTAL mode; " +
        "skipping full VACUUM. New databases will set INCREMENTAL automatically."
    );
  }
}

/**
 * Append a single trace event. Returns the inserted row id.
 *
 * Synchronous primitive for a writer-owned connection. Exceptions propagate
 * so dependent evidence and parent events roll back together.
 */
export function writeTraceEvent(
  database: Database.Database,
  input: WriteTraceEventInput
): number {
  ensureTraceEvidenceSchema(database);
  const now = new Date().toISOString();
  const sanitizedMetadata = sanitizeMetadata(input.metadata);
  const artifactHashes = sanitizeArtifactHashes(input.artifactHashes ?? []);
  const policyDecision = sanitizePolicyDecision(input.policyDecision ?? null);
  let result: { lastInsertRowid: number | bigint };
  try {
    result = database
      .prepare(
        `INSERT INTO trace_events
          (trace_id, session_id, turn_id, span_id, parent_span_id, span_type,
           actor_kind, actor_id, status, started_at, ended_at, request_id,
           policy_decision_json, artifact_hashes_json, metadata_json, created_at)
         VALUES
          (@trace_id, @session_id, @turn_id, @span_id, @parent_span_id, @span_type,
           @actor_kind, @actor_id, @status, @started_at, @ended_at, @request_id,
           @policy_decision_json, @artifact_hashes_json, @metadata_json, @created_at)`
      )
      .run({
        trace_id: input.traceId,
        session_id: input.sessionId ?? null,
        turn_id: input.turnId ?? null,
        span_id: input.spanId,
        parent_span_id: input.parentSpanId ?? null,
        span_type: input.spanType,
        actor_kind: input.actorKind,
        actor_id: input.actorId ?? null,
        status: input.status,
        started_at: input.startedAt,
        ended_at: input.endedAt ?? null,
        request_id: input.requestId ?? null,
        policy_decision_json: policyDecision === null ? null : JSON.stringify(policyDecision),
        artifact_hashes_json: JSON.stringify(artifactHashes),
        metadata_json: JSON.stringify(sanitizedMetadata),
        created_at: now
      });
    addAuxiliaryTraceBytes(
      database,
      utf8Bytes(input.traceId) +
        utf8Bytes(input.sessionId) +
        utf8Bytes(input.turnId) +
        utf8Bytes(input.spanId) +
        utf8Bytes(input.parentSpanId) +
        utf8Bytes(input.spanType) +
        utf8Bytes(input.actorKind) +
        utf8Bytes(input.actorId) +
        utf8Bytes(input.status) +
        utf8Bytes(input.startedAt) +
        utf8Bytes(input.endedAt) +
        utf8Bytes(input.requestId) +
        utf8Bytes(policyDecision === null ? null : JSON.stringify(policyDecision)) +
        utf8Bytes(JSON.stringify(artifactHashes)) +
        utf8Bytes(JSON.stringify(sanitizedMetadata)) +
        utf8Bytes(now)
    );
  } catch (error) {
    noteAuditWriteFailure("trace_events");
    throw error;
  }
  return typeof result.lastInsertRowid === "number"
    ? result.lastInsertRowid
    : Number(result.lastInsertRowid);
}

/**
 * Append one or more evidence rows tied to a trace event (or to a traceId alone
 * for events that don't need a parent span). Returns the inserted row ids in
 * the same order as the input.
 */
export function writeEvidenceEvents(
  database: Database.Database,
  refs: WriteEvidenceRefInput[]
): number[] {
  ensureTraceEvidenceSchema(database);
  if (refs.length === 0) return [];
  const insert = database.prepare(
    `INSERT INTO evidence_events
      (trace_event_id, trace_id, evidence_kind, evidence_ref, evidence_version,
       evidence_hash, relation, reviewer_json, metadata_json, created_at)
     VALUES
      (@trace_event_id, @trace_id, @evidence_kind, @evidence_ref, @evidence_version,
       @evidence_hash, @relation, @reviewer_json, @metadata_json, @created_at)`
  );
  const now = new Date().toISOString();
  const tx = database.transaction((entries: WriteEvidenceRefInput[]) => {
    const ids: number[] = [];
    for (const entry of entries) {
      if (!isEvidenceRefAllowed(entry)) {
        throw new Error(
          `[trace-evidence] refused blacklisted evidence kind=${entry.evidenceKind} ref=${entry.evidenceRef}`
        );
      }
      const result = insert.run({
        trace_event_id: entry.traceEventId ?? null,
        trace_id: entry.traceId,
        evidence_kind: entry.evidenceKind,
        evidence_ref: entry.evidenceRef,
        evidence_version: entry.evidenceVersion ?? null,
        evidence_hash: entry.evidenceHash ?? null,
        relation: entry.relation,
        reviewer_json: entry.reviewer ? JSON.stringify(sanitizeMetadata(entry.reviewer)) : null,
        metadata_json: JSON.stringify(sanitizeMetadata(entry.metadata ?? {})),
        created_at: now
      });
      addAuxiliaryTraceBytes(
        database,
        utf8Bytes(entry.traceId) +
          utf8Bytes(entry.evidenceKind) +
          utf8Bytes(entry.evidenceRef) +
          utf8Bytes(entry.evidenceVersion) +
          utf8Bytes(entry.evidenceHash) +
          utf8Bytes(entry.relation) +
          utf8Bytes(entry.reviewer ? JSON.stringify(sanitizeMetadata(entry.reviewer)) : null) +
          utf8Bytes(JSON.stringify(sanitizeMetadata(entry.metadata ?? {}))) +
          utf8Bytes(now)
      );
      ids.push(
        typeof result.lastInsertRowid === "number"
          ? result.lastInsertRowid
          : Number(result.lastInsertRowid)
      );
    }
    return ids;
  });
  return tx(refs);
}

export function listTraceEvents(
  database: Database.Database,
  filter: ListTraceEventsFilter = {}
): { events: TraceEventRow[]; evidence: EvidenceEventRow[] } {
  ensureTraceEvidenceSchema(database);
  const conditions: string[] = [];
  const params: Record<string, unknown> = {};
  if (filter.traceId) {
    conditions.push("trace_id = @traceId");
    params.traceId = filter.traceId;
  }
  if (filter.turnId) {
    conditions.push("turn_id = @turnId");
    params.turnId = filter.turnId;
  }
  if (filter.spanType) {
    conditions.push("span_type = @spanType");
    params.spanType = filter.spanType;
  }
  if (filter.status) {
    conditions.push("status = @status");
    params.status = filter.status;
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
  const eventRows = database
    .prepare(
      `SELECT id, trace_id, session_id, turn_id, span_id, parent_span_id, span_type,
              actor_kind, actor_id, status, started_at, ended_at, request_id,
              policy_decision_json, artifact_hashes_json, metadata_json, created_at
       FROM trace_events ${where}
       ORDER BY created_at ASC
       LIMIT ${limit}`
    )
    .all(params) as Array<{
      id: number;
      trace_id: string;
      session_id: string | null;
      turn_id: string | null;
      span_id: string;
      parent_span_id: string | null;
      span_type: string;
      actor_kind: string;
      actor_id: string | null;
      status: string;
      started_at: string;
      ended_at: string | null;
      request_id: string | null;
      policy_decision_json: string | null;
      artifact_hashes_json: string;
      metadata_json: string;
      created_at: string;
    }>;
  const events: TraceEventRow[] = eventRows.map((row) => ({
    id: row.id,
    traceId: row.trace_id,
    sessionId: row.session_id,
    turnId: row.turn_id,
    spanId: row.span_id,
    parentSpanId: row.parent_span_id,
    spanType: row.span_type as LucySpanType,
    actorKind: row.actor_kind as LucyActorKind,
    actorId: row.actor_id,
    status: row.status as LucySpanStatus,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    requestId: row.request_id,
    policyDecision: row.policy_decision_json
      ? (JSON.parse(row.policy_decision_json) as PolicyDecisionMetadata)
      : null,
    artifactHashes: safeJsonArray(row.artifact_hashes_json),
    metadata: safeJsonObject(row.metadata_json),
    createdAt: row.created_at
  }));

  const traceIds = Array.from(new Set(events.map((event) => event.traceId)));
  let evidence: EvidenceEventRow[] = [];
  if (traceIds.length > 0) {
    const placeholders = traceIds.map((_, index) => `@trace${index}`).join(",");
    const evidenceParams: Record<string, unknown> = {};
    traceIds.forEach((id, index) => {
      evidenceParams[`trace${index}`] = id;
    });
    const evidenceRows = database
      .prepare(
        `SELECT id, trace_event_id, trace_id, evidence_kind, evidence_ref, evidence_version,
                evidence_hash, relation, reviewer_json, metadata_json, created_at
         FROM evidence_events
         WHERE trace_id IN (${placeholders})
         ORDER BY created_at ASC
         LIMIT ${Math.min(limit * 4, 2000)}`
      )
      .all(evidenceParams) as Array<{
        id: number;
        trace_event_id: number | null;
        trace_id: string;
        evidence_kind: string;
        evidence_ref: string;
        evidence_version: string | null;
        evidence_hash: string | null;
        relation: string;
        reviewer_json: string | null;
        metadata_json: string;
        created_at: string;
      }>;
    evidence = evidenceRows.map((row) => ({
      id: row.id,
      traceEventId: row.trace_event_id,
      traceId: row.trace_id,
      evidenceKind: row.evidence_kind,
      evidenceRef: row.evidence_ref,
      evidenceVersion: row.evidence_version,
      evidenceHash: row.evidence_hash,
      relation: row.relation as EvidenceRelation,
      reviewer: row.reviewer_json ? safeJsonObject(row.reviewer_json) : null,
      metadata: safeJsonObject(row.metadata_json),
      createdAt: row.created_at
    }));
  }

  return { events, evidence };
}

/**
 * Stable hash for opaque artifact references. We use SHA-256 hex truncated to
 * 32 chars so it's easy to log without dominating a CSV cell.
 */
export function hashArtifact(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 32);
}

function sanitizeMetadata(input: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!input) return {};
  const entries = Object.entries(input).slice(0, MAX_METADATA_KEYS);
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of entries) {
    if (SENSITIVE_KEY_RE.test(key)) {
      sanitized[key] = "[REDACTED]";
      continue;
    }
    sanitized[key] = sanitizeValue(value);
  }
  return sanitized;
}

function sanitizeValue(value: unknown): unknown {
  if (typeof value === "string") {
    const redacted = value
      .replace(SENSITIVE_VALUE_RE, "$1=[REDACTED]")
      .replace(BEARER_VALUE_RE, "Bearer [REDACTED]")
      .replace(HIGH_ENTROPY_SECRET_RE, "[REDACTED]");
    return redacted.length > MAX_METADATA_STRING_CHARS
      ? `${redacted.slice(0, MAX_METADATA_STRING_CHARS)}…[truncated]`
      : redacted;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 32).map(sanitizeValue);
  }
  if (value && typeof value === "object") {
    return sanitizeMetadata(value as Record<string, unknown>);
  }
  return value;
}

function sanitizeArtifactHashes(hashes: string[]): string[] {
  return hashes
    .filter((hash): hash is string => typeof hash === "string" && /^[a-f0-9]{8,128}$/i.test(hash))
    .slice(0, MAX_ARTIFACT_HASHES);
}

function sanitizePolicyDecision(input: PolicyDecisionMetadata | null): PolicyDecisionMetadata | null {
  if (!input) return null;
  return {
    allowed: Boolean(input.allowed),
    reason: typeof input.reason === "string" ? input.reason.slice(0, 256) : undefined,
    toolName: typeof input.toolName === "string" ? input.toolName.slice(0, 128) : undefined,
    permissionSnapshotHash:
      typeof input.permissionSnapshotHash === "string" ? input.permissionSnapshotHash.slice(0, 128) : undefined,
    matchedRule: typeof input.matchedRule === "string" ? input.matchedRule.slice(0, 128) : undefined,
    source: input.source
  };
}

function isEvidenceRefAllowed(ref: WriteEvidenceRefInput): boolean {
  const normalizedKind = ref.evidenceKind.toLowerCase();
  if (BLACKLIST_EVIDENCE_KINDS.has(normalizedKind)) return false;
  if (ref.evidenceKind && BLACKLIST_EVIDENCE_KEYS.has(ref.evidenceKind)) return false;
  if (ref.evidenceRef && typeof ref.evidenceRef === "string") {
    const lower = ref.evidenceRef.toLowerCase();
    if (
      lower.includes("raw_sql_ast=") ||
      lower.includes("raw_token=") ||
      lower.includes("raw_result_row=") ||
      lower.includes("full_question_payload=")
    ) {
      return false;
    }
  }
  return true;
}

function safeJsonArray(value: string): string[] {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === "string") : [];
  } catch {
    return [];
  }
}

function safeJsonObject(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/**
 * Convenience: build a `mcp_tools_call` + optional `policy_decision` trace pair
 * for a single MCP request. The MCP proxy hot path uses this so it doesn't
 * have to know the full kernel contract.
 */
export interface RecordMcpToolsCallInput {
  traceId: string;
  spanId: string;
  sessionId?: string | null;
  turnId?: string | null;
  requestId?: string | null;
  actorId: string;
  toolName: string;
  startedAt: string;
  endedAt: string;
  status: LucySpanStatus;
  policyDecision?: PolicyDecisionMetadata | null;
  metadata?: Record<string, unknown>;
  /** Bounded result-size summary. Written as `result_snapshot_hash` only when row or column count is known. */
  resultSnapshot?: {
    rowCount?: number | null;
    columnCount?: number | null;
    responseBytes?: number | null;
    truncated?: boolean | null;
  } | null;
  /** Structured source refs already available for the call (from access_log_sources extraction). */
  sourceRefs?: Array<{
    connectionId?: string | null;
    schema?: string | null;
    sourceName?: string | null;
    physicalTable: string;
    confidence?: string | null;
  }> | null;
}

type CallIds = { callEventId: number; policyEventId: number | null };
export type TraceBundle = { event?: WriteTraceEventInput; refs: WriteEvidenceRefInput[] };

export async function submitTrace<T>(kind: "trace.bundle" | "trace.gate" | "trace.mcp" | "trace.purge", payload: unknown): Promise<T> {
  const { runWrite } = await import("../persistence/writer.js");
  try {
    return await runWrite<T>("audit", kind, payload);
  } catch (error) {
    if (kind !== "trace.purge") noteAuditWriteFailure("trace_events");
    throw error;
  }
}

export function traceTransaction<T>(database: Database.Database, write: () => T): T {
  const bytes = auxiliaryTraceByteCounters.get(database);
  try {
    return database.transaction(write).immediate();
  } catch (error) {
    if (bytes !== undefined) auxiliaryTraceByteCounters.set(database, bytes);
    throw error;
  }
}

export function recordMcpToolsCall(database: null, input: RecordMcpToolsCallInput): Promise<CallIds>;
export function recordMcpToolsCall(database: Database.Database, input: RecordMcpToolsCallInput): CallIds;
export function recordMcpToolsCall(database: Database.Database | null, input: RecordMcpToolsCallInput): CallIds | Promise<CallIds> {
  if (!database) return submitTrace<CallIds>("trace.mcp", input);
  return traceTransaction(database, () => writeCall(database, input));
}

function writeCall(database: Database.Database, input: RecordMcpToolsCallInput): CallIds {
  const callEventId = writeTraceEvent(database, {
    traceId: input.traceId,
    spanId: input.spanId,
    spanType: "mcp_tools_call",
    actorKind: "agent",
    actorId: input.actorId,
    status: input.status,
    startedAt: input.startedAt,
    endedAt: input.endedAt,
    sessionId: input.sessionId ?? null,
    turnId: input.turnId ?? null,
    requestId: input.requestId ?? null,
    metadata: {
      ...(input.metadata ?? {}),
      tool_name: input.toolName
    }
  });

  let policyEventId: number | null = null;
  if (input.policyDecision) {
    policyEventId = writeTraceEvent(database, {
      traceId: input.traceId,
      spanId: `${input.spanId}:policy`,
      parentSpanId: input.spanId,
      spanType: "policy_decision",
      actorKind: "system",
      actorId: null,
      status: input.policyDecision.allowed ? "ok" : "denied",
      startedAt: input.startedAt,
      endedAt: input.endedAt,
      sessionId: input.sessionId ?? null,
      turnId: input.turnId ?? null,
      requestId: input.requestId ?? null,
      policyDecision: input.policyDecision,
      artifactHashes: input.policyDecision.permissionSnapshotHash
        ? [input.policyDecision.permissionSnapshotHash]
        : []
    });
    writeEvidenceEvents(database, [
      {
        traceEventId: policyEventId,
        traceId: input.traceId,
        evidenceKind: input.policyDecision.source ?? "access_policy",
        evidenceRef: input.toolName,
        evidenceHash: input.policyDecision.permissionSnapshotHash ?? null,
        relation: input.policyDecision.allowed ? "used" : "denied_by",
        metadata: {
          reason: input.policyDecision.reason ?? null,
          matchedRule: input.policyDecision.matchedRule ?? null
        }
      }
    ]);
  }

  const extraEvidence: WriteEvidenceRefInput[] = [];

  const rowCount = input.resultSnapshot?.rowCount;
  const columnCount = input.resultSnapshot?.columnCount;
  if (
    (typeof rowCount === "number" && Number.isFinite(rowCount)) ||
    (typeof columnCount === "number" && Number.isFinite(columnCount))
  ) {
    const summary = {
      rowCount: typeof rowCount === "number" && Number.isFinite(rowCount) ? rowCount : null,
      columnCount: typeof columnCount === "number" && Number.isFinite(columnCount) ? columnCount : null,
      responseBytes:
        typeof input.resultSnapshot?.responseBytes === "number" && Number.isFinite(input.resultSnapshot.responseBytes)
          ? input.resultSnapshot.responseBytes
          : null,
      truncated: input.resultSnapshot?.truncated === true
    };
    const snapshotHash = hashArtifact(JSON.stringify(summary));
    extraEvidence.push({
      traceEventId: callEventId,
      traceId: input.traceId,
      evidenceKind: "result_snapshot_hash",
      evidenceRef: `rows=${summary.rowCount ?? "?"};cols=${summary.columnCount ?? "?"}`,
      evidenceHash: snapshotHash,
      relation: "observed",
      metadata: summary
    });
  }

  if (input.sourceRefs && input.sourceRefs.length > 0) {
    const seen = new Set<string>();
    for (const ref of input.sourceRefs) {
      const physicalTable = typeof ref.physicalTable === "string" ? ref.physicalTable.trim() : "";
      if (!physicalTable) continue;
      const sourceName = typeof ref.sourceName === "string" && ref.sourceName.trim() ? ref.sourceName.trim() : null;
      const connectionId =
        typeof ref.connectionId === "string" && ref.connectionId.trim() ? ref.connectionId.trim() : null;
      const schema = typeof ref.schema === "string" && ref.schema.trim() ? ref.schema.trim() : null;
      const evidenceRef = sourceName
        ? [connectionId, schema, sourceName].filter(Boolean).join("/") || sourceName
        : physicalTable;
      const dedupeKey = `${evidenceRef}|${physicalTable}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      extraEvidence.push({
        traceEventId: callEventId,
        traceId: input.traceId,
        evidenceKind: "semantic_yaml_node",
        evidenceRef,
        evidenceHash: hashArtifact(
          JSON.stringify({
            connectionId,
            schema,
            sourceName,
            physicalTable
          })
        ),
        relation: input.policyDecision?.allowed === false ? "denied_by" : "used",
        metadata: {
          physicalTable,
          connectionId,
          schema,
          sourceName,
          confidence: ref.confidence ?? null
        }
      });
    }
  }

  if (extraEvidence.length > 0) {
    writeEvidenceEvents(database, extraEvidence);
  }

  return { callEventId, policyEventId };
}

export interface PurgeTraceEvidenceOptions {
  now?: Date;
  retentionDays?: number;
  maxRows?: number;
  maxBytes?: number;
  /** Extra trace IDs that must not be purged (e.g. active release packages). */
  protectedTraceIds?: Iterable<string>;
  /**
   * Per-chunk `PRAGMA incremental_vacuum` step in pages (REQ-0133 Phase C).
   * Vacuum runs in small steps between chunks instead of one big call at the
   * end. Clamped to [0, 32]; ignored unless the database is already in
   * `auto_vacuum=INCREMENTAL` mode (otherwise the pragma would be a no-op).
   */
  incrementalVacuumPages?: number;
  /** Max trace_ids deleted per transaction (REQ-0133 Phase C). Default 50. */
  chunkSize?: number;
  /** Max rows deleted per transaction (REQ-0133 Phase C). Default 1000. */
  maxRowsPerChunk?: number;
  /** Candidate page size. Default 200. */
  pageLimit?: number;
  /** Per-round wall budget. Default 150ms. */
  roundBudgetMs?: number;
  /** Writer-path slice: stop after this many chunks so foreground work can run. */
  maxChunks?: number;
}

/** REQ-0133 D12 — shared eviction maintenance log identity (REQ-0219 D12 owns the log contract). */
export const TRACE_EVICTION_MAINTENANCE_ACTOR = "system:audit-retention";
export const TRACE_EVICTION_ALGORITHM_VERSION = "req-0219-retention-v1";

/**
 * REQ-0133 — capacity is reported in two distinct parts so callers cannot
 * confuse the whole SQLite file (which also contains 365-day obligation tables
 * and freelist/free pages) with the auxiliary trace bytes that capacity purge
 * is actually allowed to reclaim.
 */
export interface TraceCapacityMeasurement {
  /** Whole database file allocation (`page_count * page_size`). `null` when unreadable. */
  storeBytes: number | null;
  /**
   * Bytes allocated to the auxiliary trace store objects (`trace_events`,
   * `evidence_events` and their indexes). Excludes obligation tables and free
   * pages. `null` when unreadable (never silently coerced to 0).
   */
  auxiliaryTraceBytes: number | null;
  /** Freelist pages in bytes, for diagnostic disclosure. `null` when unreadable. */
  freeBytes: number | null;
  /** First capacity read error, if any. Non-null means capacity is unknown, not zero. */
  readError: string | null;
}

export interface PurgeTraceEvidenceResult {
  deletedTraceEvents: number;
  deletedEvidenceEvents: number;
  protectedTraceCount: number;
  candidateTraceCount: number;
  vacuumPages: number;
  reason: "noop" | "retention_days" | "max_rows" | "max_bytes" | "mixed" | "capacity_unavailable";
  /** REQ-0219 D12: evicted `trace_events.created_at` span, for the maintenance log. */
  evictedTraceRange: { from: string; to: string } | null;
  /**
   * REQ-0133 Phase C: true when the store is still above retention caps after
   * this pass, i.e. more purge work remains (purge lags behind writes, or
   * protected traces occupy the retention budget). Also true when capacity
   * could not be read, because capped status cannot be claimed.
   */
  hasMore: boolean;
  /** Whole-file vs auxiliary-trace capacity readings used by this pass. */
  capacity: TraceCapacityMeasurement;
  /** Row id of the `audit_maintenance_log` entry written for actual deletions. */
  maintenanceLogId: number | null;
}

const PURGE_CHUNK_TRACE_LIMIT = 50;
const PURGE_CHUNK_ROW_LIMIT = 1000;
const PURGE_VACUUM_STEP_PAGES = 32;
const PURGE_VACUUM_STEP_PAGE_CAP = 32;
const PURGE_SELECT_PAGE_LIMIT = 200;
const PURGE_ROUND_BUDGET_MS = 150;
const AUTO_VACUUM_WARN_INTERVAL_MS = 24 * 60 * 60 * 1000;
const AUTO_VACUUM_MIGRATE_MAX_BYTES = 512 * 1024 * 1024;

let warnedPurgeVacuumUnavailable = false;
let lastAutoVacuumWarnAtMs = 0;
let lastPurgeDurationMs: number | null = null;
let eventLoopDelayMonitor: ReturnType<typeof monitorEventLoopDelay> | null = null;
const auxiliaryTraceByteCounters = new WeakMap<Database.Database, number>();
const auxiliaryTraceByteSeeds = new WeakMap<Database.Database, Promise<number>>();
const purgeChains = new WeakMap<Database.Database, Promise<unknown>>();
const AUXILIARY_BYTE_SEED_PAGE = 250;

const TRACE_PAYLOAD_BYTES_SQL = `
  LENGTH(IFNULL(trace_id, '')) + LENGTH(IFNULL(session_id, '')) +
  LENGTH(IFNULL(turn_id, '')) + LENGTH(IFNULL(span_id, '')) +
  LENGTH(IFNULL(parent_span_id, '')) + LENGTH(IFNULL(span_type, '')) +
  LENGTH(IFNULL(actor_kind, '')) + LENGTH(IFNULL(actor_id, '')) +
  LENGTH(IFNULL(status, '')) + LENGTH(IFNULL(started_at, '')) +
  LENGTH(IFNULL(ended_at, '')) + LENGTH(IFNULL(request_id, '')) +
  LENGTH(IFNULL(policy_decision_json, '')) + LENGTH(IFNULL(artifact_hashes_json, '')) +
  LENGTH(IFNULL(metadata_json, '')) + LENGTH(IFNULL(created_at, ''))
`;

const EVIDENCE_PAYLOAD_BYTES_SQL = `
  LENGTH(IFNULL(trace_id, '')) + LENGTH(IFNULL(evidence_kind, '')) +
  LENGTH(IFNULL(evidence_ref, '')) + LENGTH(IFNULL(evidence_version, '')) +
  LENGTH(IFNULL(evidence_hash, '')) + LENGTH(IFNULL(relation, '')) +
  LENGTH(IFNULL(reviewer_json, '')) + LENGTH(IFNULL(metadata_json, '')) +
  LENGTH(IFNULL(created_at, ''))
`;

function utf8Bytes(value: string | null | undefined): number {
  return value ? Buffer.byteLength(value) : 0;
}

function addAuxiliaryTraceBytes(database: Database.Database, delta: number): void {
  const current = auxiliaryTraceByteCounters.get(database);
  if (current === undefined) return;
  auxiliaryTraceByteCounters.set(database, Math.max(0, current + delta));
}

async function seedAuxiliaryTraceBytes(database: Database.Database): Promise<number> {
  let bytes = 0;
  try {
    const tracePage = database.prepare(
      `SELECT id, (${TRACE_PAYLOAD_BYTES_SQL}) AS bytes
         FROM trace_events
        WHERE id > ?
        ORDER BY id ASC
        LIMIT ?`
    );
    let cursor = 0;
    while (true) {
      const rows = tracePage.all(cursor, AUXILIARY_BYTE_SEED_PAGE) as Array<{ id: number; bytes: number }>;
      if (rows.length === 0) break;
      for (const row of rows) {
        bytes += Number(row.bytes) || 0;
        cursor = row.id;
      }
      if (rows.length < AUXILIARY_BYTE_SEED_PAGE) break;
      await yieldToEventLoop();
    }
    const evidencePage = database.prepare(
      `SELECT id, (${EVIDENCE_PAYLOAD_BYTES_SQL}) AS bytes
         FROM evidence_events
        WHERE id > ?
        ORDER BY id ASC
        LIMIT ?`
    );
    cursor = 0;
    while (true) {
      const rows = evidencePage.all(cursor, AUXILIARY_BYTE_SEED_PAGE) as Array<{ id: number; bytes: number }>;
      if (rows.length === 0) break;
      for (const row of rows) {
        bytes += Number(row.bytes) || 0;
        cursor = row.id;
      }
      if (rows.length < AUXILIARY_BYTE_SEED_PAGE) break;
      await yieldToEventLoop();
    }
  } catch {
    return 0;
  }
  return Number.isFinite(bytes) ? Math.max(0, bytes) : 0;
}

async function ensureAuxiliaryTraceBytesSeeded(database: Database.Database): Promise<void> {
  if (auxiliaryTraceByteCounters.has(database)) return;
  const pending = auxiliaryTraceByteSeeds.get(database);
  if (pending) {
    await pending;
    return;
  }
  const seed = seedAuxiliaryTraceBytes(database).then((bytes) => {
    if (!auxiliaryTraceByteCounters.has(database)) {
      auxiliaryTraceByteCounters.set(database, bytes);
    }
    auxiliaryTraceByteSeeds.delete(database);
    return bytes;
  });
  auxiliaryTraceByteSeeds.set(database, seed);
  await seed;
}

function payloadBytesForTrace(database: Database.Database, traceId: string): number {
  const trace = database
    .prepare(`SELECT COALESCE(SUM(${TRACE_PAYLOAD_BYTES_SQL}), 0) AS bytes FROM trace_events WHERE trace_id = ?`)
    .get(traceId) as { bytes: number } | undefined;
  const evidence = database
    .prepare(`SELECT COALESCE(SUM(${EVIDENCE_PAYLOAD_BYTES_SQL}), 0) AS bytes FROM evidence_events WHERE trace_id = ?`)
    .get(traceId) as { bytes: number } | undefined;
  return (Number(trace?.bytes) || 0) + (Number(evidence?.bytes) || 0);
}

function readAuxiliaryTraceBytes(
  database: Database.Database,
  storeBytes: number | null,
  freeBytes: number | null
): number | null {
  if (storeBytes === null) return null;
  const estimated = auxiliaryTraceByteCounters.get(database);
  if (estimated === undefined) return null;
  const usedBytes = freeBytes === null ? storeBytes : Math.max(0, storeBytes - freeBytes);
  // Keep auxiliary strictly below whole-store when obligation tables occupy pages.
  const capped = Math.min(estimated, usedBytes);
  return usedBytes > 0 && capped >= usedBytes ? Math.max(0, usedBytes - 1) : capped;
}

interface PurgeCandidate {
  traceId: string;
  rows: number;
}

interface PurgeSelectionParams {
  cutoff: string;
  protectedSet: Set<string>;
  maxRows: number;
  maxBytes: number;
  capacity: TraceCapacityMeasurement;
  pageLimit?: number;
}

interface PurgeSelection {
  candidates: PurgeCandidate[];
  overRows: boolean;
  /** `null` when whole-store capacity could not be read (unknown ≠ under cap). */
  overBytes: boolean | null;
  agedCandidateCount: number;
  capacity: TraceCapacityMeasurement;
}

interface PurgeChunkDeletion {
  deletedTraceEvents: number;
  deletedEvidenceEvents: number;
  vacuumPages: number;
  evictedTraceRange: { from: string; to: string } | null;
  /** REQ-0316 S4.2 — a chunk hit SQLITE_BUSY; the round ended early and resumes next cycle. */
  interruptedByBusy: boolean;
}

/**
 * REQ-0316 S4.2 — purge write transactions wait only briefly for a competing
 * writer. The shared hot-store connection defaults to `busy_timeout = 5000`,
 * and that synchronous wait blocks the Proxy event loop for up to 5s when the
 * maintenance worker / another writer holds the lock. 25ms absorbs transient
 * checkpoints while staying inside the 50ms event-loop slice budget; real
 * contention ends the current round and resumes on the next schedule.
 */
export const PURGE_BUSY_TIMEOUT_MS = 25;

function sqliteBusyCode(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const code = (error as { code?: unknown }).code;
  if (
    typeof code === "string" &&
    (code === "SQLITE_BUSY" ||
      code === "SQLITE_LOCKED" ||
      code.startsWith("SQLITE_BUSY_") ||
      code.startsWith("SQLITE_LOCKED_"))
  ) {
    return code;
  }
  const message = (error as { message?: unknown }).message;
  if (typeof message === "string" && /database is locked|SQLITE_BUSY|SQLITE_LOCKED/i.test(message)) {
    return "SQLITE_BUSY";
  }
  return null;
}

/** Run one synchronous SQLite stretch with a short busy timeout, restoring the connection setting afterwards. */
function runWithShortBusyTimeout<T>(database: Database.Database, fn: () => T): T {
  let previous: number | null = null;
  let applied = false;
  try {
    const raw = database.pragma("busy_timeout", { simple: true });
    const parsed = typeof raw === "number" ? raw : Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) {
      previous = parsed;
      database.pragma(`busy_timeout = ${PURGE_BUSY_TIMEOUT_MS}`);
      applied = true;
    }
  } catch {
    applied = false;
  }
  try {
    return fn();
  } finally {
    if (applied && previous !== null) {
      try {
        database.pragma(`busy_timeout = ${Math.trunc(previous)}`);
      } catch {
        // Connection closed or unusable; nothing to restore.
      }
    }
  }
}

function countTraceStoreRows(database: Database.Database): number {
  const row = database
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM trace_events) +
         (SELECT COUNT(*) FROM evidence_events) AS cnt`
    )
    .get() as { cnt: number } | undefined;
  return Number(row?.cnt ?? 0);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Measure capacity BEFORE opening any streaming cursor. better-sqlite3 rejects
 * `PRAGMA page_count` while a `.iterate()` statement is active ("busy executing
 * a query"), and the old catch-all returned 0, which silently disabled the
 * `maxBytes` gate (REQ-0133 / audit 2026-12-12). Failures stay observable as
 * `null` + `readError`; they are never coerced to 0.
 */
function measureTraceStoreCapacity(database: Database.Database): TraceCapacityMeasurement {
  let storeBytes: number | null = null;
  let auxiliaryTraceBytes: number | null = null;
  let freeBytes: number | null = null;
  let readError: string | null = null;

  try {
    const pageCount = Number(database.pragma("page_count", { simple: true }));
    const pageSize = Number(database.pragma("page_size", { simple: true }));
    if (Number.isFinite(pageCount) && Number.isFinite(pageSize)) {
      storeBytes = pageCount * pageSize;
    } else {
      readError = "invalid_page_count";
    }
  } catch (error) {
    readError = `store_bytes_unreadable: ${errorMessage(error)}`;
  }

  try {
    const freePages = Number(database.pragma("freelist_count", { simple: true }));
    const pageSize = Number(database.pragma("page_size", { simple: true }));
    if (Number.isFinite(freePages) && Number.isFinite(pageSize)) {
      freeBytes = freePages * pageSize;
    }
  } catch {
    // Diagnostic only; the gate uses whole-store bytes.
    freeBytes = null;
  }

  // REQ-0316 G-02: never scan dbstat on the hot path. Auxiliary occupancy comes
  // from an incremental payload-byte counter (seeded once per connection).
  auxiliaryTraceBytes = readAuxiliaryTraceBytes(database, storeBytes, freeBytes);

  return { storeBytes, auxiliaryTraceBytes, freeBytes, readError };
}

function isIncrementalVacuumMode(database: Database.Database): boolean {
  const current = (database.pragma("auto_vacuum", { simple: true }) as unknown) as number | string;
  const normalized = typeof current === "string" ? current.toLowerCase() : String(current);
  return normalized === "2" || normalized === "incremental";
}

function collectProtectedTraceIds(
  database: Database.Database,
  extraTraceIds: Iterable<string> | undefined
): Set<string> {
  const protectedSet = new Set<string>();
  for (const id of extraTraceIds ?? []) {
    if (id) protectedSet.add(id);
  }
  const protectedFromEvidence = database
    .prepare(
      `SELECT DISTINCT trace_id AS traceId
       FROM evidence_events
       WHERE relation IN ('reviewer_override', 'promoted')`
    )
    .all() as Array<{ traceId: string }>;
  for (const row of protectedFromEvidence) {
    if (row.traceId) protectedSet.add(row.traceId);
  }
  return protectedSet;
}

function claimAutoVacuumWarn(nowMs: number, database?: Database.Database): boolean {
  if (database && database.name && database.name !== ":memory:") {
    try {
      const claimed = database.transaction(() => {
        database.exec(`
          CREATE TABLE IF NOT EXISTS lucy_autovacuum_warn_stamp (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            warned_at_ms INTEGER NOT NULL
          )
        `);
        const previous = database
          .prepare(`SELECT warned_at_ms AS warnedAtMs FROM lucy_autovacuum_warn_stamp WHERE id = 1`)
          .get() as { warnedAtMs: number } | undefined;
        if (previous && Number.isFinite(previous.warnedAtMs) && nowMs - previous.warnedAtMs < AUTO_VACUUM_WARN_INTERVAL_MS) {
          return false;
        }
        database
          .prepare(
            `INSERT INTO lucy_autovacuum_warn_stamp (id, warned_at_ms) VALUES (1, ?)
             ON CONFLICT(id) DO UPDATE SET warned_at_ms = excluded.warned_at_ms`
          )
          .run(nowMs);
        return true;
      })();
      if (!claimed) return false;
      lastAutoVacuumWarnAtMs = nowMs;
      return true;
    } catch {
      // A stamp write failure must not hide the diagnostic; fall through to the thread clock.
    }
  }
  if (lastAutoVacuumWarnAtMs !== 0 && nowMs - lastAutoVacuumWarnAtMs < AUTO_VACUUM_WARN_INTERVAL_MS) {
    return false;
  }
  lastAutoVacuumWarnAtMs = nowMs;
  return true;
}

function warnAutoVacuumUnavailable(nowMs = Date.now(), database?: Database.Database): void {
  if (!claimAutoVacuumWarn(nowMs, database)) {
    return;
  }
  warnedPurgeVacuumUnavailable = true;
  // eslint-disable-next-line no-console
  console.warn(
    "[trace-evidence] purge skips incremental_vacuum because the audit database is not in " +
      "auto_vacuum=INCREMENTAL mode; freed pages stay on the freelist until a full VACUUM migration."
  );
}

export function readAutoVacuumDiagnostic(database: Database.Database): {
  autoVacuum: number | string;
  incremental: boolean;
} {
  const current = (database.pragma("auto_vacuum", { simple: true }) as unknown) as number | string;
  return { autoVacuum: current, incremental: isIncrementalVacuumMode(database) };
}

/**
 * Startup / maintenance migration. VACUUM runs only when the file is smaller
 * than 512 MiB or `LUCY_TRACE_VACUUM_MAINTENANCE=1`. Failures never throw.
 */
export function migrateAuditAutoVacuumIfSafe(database: Database.Database): {
  migrated: boolean;
  reason: string;
} {
  try {
    if (isIncrementalVacuumMode(database)) return { migrated: false, reason: "already_incremental" };
    const pageCount = Number(database.pragma("page_count", { simple: true }));
    const pageSize = Number(database.pragma("page_size", { simple: true }));
    const bytes = Number.isFinite(pageCount) && Number.isFinite(pageSize) ? pageCount * pageSize : Number.POSITIVE_INFINITY;
    const maintenance = process.env.LUCY_TRACE_VACUUM_MAINTENANCE === "1";
    if (!maintenance && bytes >= AUTO_VACUUM_MIGRATE_MAX_BYTES) {
      warnAutoVacuumUnavailable(Date.now(), database);
      return { migrated: false, reason: "too_large" };
    }
    database.pragma("auto_vacuum = INCREMENTAL");
    database.exec("VACUUM");
    return { migrated: isIncrementalVacuumMode(database), reason: "migrated" };
  } catch (error) {
    warnAutoVacuumUnavailable(Date.now(), database);
    return { migrated: false, reason: `migrate_failed:${errorMessage(error)}` };
  }
}

async function collectDistinctTraceIds(
  database: Database.Database,
  options: {
    cutoff?: string;
    limit: number;
    protectedSet: Set<string>;
  }
): Promise<string[]> {
  const ids: string[] = [];
  const seen = new Set<string>();
  let cursorCreated = "";
  let cursorTrace = "";
  const pageSize = 250;
  const agedPage = database.prepare(
    `SELECT trace_id AS traceId, created_at AS createdAt
       FROM trace_events
       WHERE created_at < ?
         AND (created_at > ? OR (created_at = ? AND trace_id > ?))
       ORDER BY created_at ASC, trace_id ASC
       LIMIT ?`
  );
  const allPage = database.prepare(
    `SELECT trace_id AS traceId, created_at AS createdAt
       FROM trace_events
       WHERE created_at > ? OR (created_at = ? AND trace_id > ?)
       ORDER BY created_at ASC, trace_id ASC
       LIMIT ?`
  );
  while (ids.length < options.limit) {
    const rows = (options.cutoff
      ? agedPage.all(options.cutoff, cursorCreated, cursorCreated, cursorTrace, pageSize)
      : allPage.all(cursorCreated, cursorCreated, cursorTrace, pageSize)) as Array<{
      traceId: string;
      createdAt: string;
    }>;
    if (rows.length === 0) break;
    for (const row of rows) {
      cursorCreated = row.createdAt;
      cursorTrace = row.traceId;
      if (!row.traceId || seen.has(row.traceId)) continue;
      seen.add(row.traceId);
      if (options.protectedSet.has(row.traceId)) continue;
      ids.push(row.traceId);
      if (ids.length >= options.limit) break;
    }
    if (rows.length < pageSize) break;
    await yieldToEventLoop();
  }
  return ids;
}

async function selectPurgeCandidates(
  database: Database.Database,
  params: PurgeSelectionParams
): Promise<PurgeSelection> {
  const pageLimit = Math.max(1, Math.min(PURGE_SELECT_PAGE_LIMIT, params.pageLimit ?? PURGE_SELECT_PAGE_LIMIT));
  await yieldToEventLoop();
  // Index order on created_at avoids a full-table GROUP BY on the event loop.
  const agedTraceIds = await collectDistinctTraceIds(database, {
    cutoff: params.cutoff,
    limit: pageLimit,
    protectedSet: params.protectedSet
  });
  const agedIds = new Set(agedTraceIds);

  await yieldToEventLoop();
  const totalRows = countTraceStoreRows(database);
  const capacity = params.capacity;
  const overBytes = capacity.storeBytes === null ? null : capacity.storeBytes > params.maxBytes;

  await yieldToEventLoop();
  const oldestOrder = await collectDistinctTraceIds(database, {
    limit: pageLimit,
    protectedSet: params.protectedSet
  });

  const candidates: PurgeCandidate[] = [];
  let remainingRows = totalRows;
  let agedSeen = 0;
  const countRows = database.prepare(
    `SELECT
       (SELECT COUNT(*) FROM trace_events WHERE trace_id = ?) +
       (SELECT COUNT(*) FROM evidence_events WHERE trace_id = ?) AS cnt`
  );
  for (const traceId of oldestOrder) {
    const isAged = agedIds.has(traceId);
    if (isAged) agedSeen += 1;
    const needCapacity = remainingRows > params.maxRows || overBytes === true;
    if (!isAged && !needCapacity) {
      if (agedSeen >= agedIds.size) break;
      continue;
    }

    const counts = countRows.get(traceId, traceId) as { cnt: number };
    const traceRows = Number(counts?.cnt ?? 0);
    candidates.push({ traceId, rows: traceRows });
    remainingRows -= traceRows;
    if (candidates.length >= pageLimit) break;
    if (candidates.length % 25 === 0) await yieldToEventLoop();
  }

  await yieldToEventLoop();

  return {
    candidates,
    overRows: totalRows > params.maxRows,
    overBytes,
    agedCandidateCount: agedIds.size,
    capacity
  };
}

function ensureAuditMaintenanceLogTable(database: Database.Database): boolean {
  try {
    const table = database
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'audit_maintenance_log'`)
      .get() as { name?: string } | undefined;
    if (!table?.name) return false;
    const columns = new Set(
      (database.prepare(`PRAGMA table_info(audit_maintenance_log)`).all() as Array<{ name: string }>).map(
        (row) => row.name
      )
    );
    return [
      "ts",
      "event_type",
      "actor",
      "reason",
      "request_id",
      "algorithm_version",
      "scanned",
      "matched",
      "updated",
      "before_digest",
      "after_digest"
    ].every((column) => columns.has(column));
  } catch {
    return false;
  }
}

/**
 * REQ-0219 D12 / REQ-0133 — one shared writer for every real eviction entry
 * point. Writing inside `purgeTraceEvidence` means the maintenance worker,
 * proxy lazy purge and unified audit retention all emit the exact same row
 * shape; `audit-retention.ts` no longer writes a second copy.
 */
function writeTraceEvictionMaintenanceLog(
  database: Database.Database,
  input: {
    now: Date;
    candidateTraceCount: number;
    deletedTraceEvents: number;
    deletedEvidenceEvents: number;
    evictedTraceRange: { from: string; to: string } | null;
    reason: PurgeTraceEvidenceResult["reason"];
  }
): number | null {
  if (!ensureAuditMaintenanceLogTable(database)) return null;
  const from = input.evictedTraceRange?.from ?? null;
  const to = input.evictedTraceRange?.to ?? null;
  const result = database
    .prepare(
      `INSERT INTO audit_maintenance_log
         (ts, event_type, actor, reason, request_id, algorithm_version,
          scanned, matched, updated, before_digest, after_digest)
       VALUES (?, 'trace_evidence_eviction', ?, ?, NULL, ?, ?, ?, ?, '', '')`
    )
    .run(
      input.now.toISOString(),
      TRACE_EVICTION_MAINTENANCE_ACTOR,
      `range=${from ?? "-"}..${to ?? "-"} traces=${input.candidateTraceCount} trace_events=${input.deletedTraceEvents} evidence_events=${input.deletedEvidenceEvents} caps=${input.reason}`,
      TRACE_EVICTION_ALGORITHM_VERSION,
      input.candidateTraceCount,
      input.deletedTraceEvents,
      input.deletedEvidenceEvents
    );
  return Number(result.lastInsertRowid);
}

function buildPurgeChunks(
  candidates: PurgeCandidate[],
  chunkSize: number,
  maxRowsPerChunk: number
): PurgeCandidate[][] {
  const chunks: PurgeCandidate[][] = [];
  let current: PurgeCandidate[] = [];
  let currentRows = 0;
  for (const candidate of candidates) {
    const shouldClose =
      current.length > 0 &&
      (current.length >= chunkSize || currentRows + candidate.rows > maxRowsPerChunk);
    if (shouldClose) {
      chunks.push(current);
      current = [];
      currentRows = 0;
    }
    current.push(candidate);
    currentRows += candidate.rows;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function runIncrementalVacuumStep(database: Database.Database, stepPages: number): number {
  try {
    // better-sqlite3 `{ simple: true }` steps a pragma once, which frees only a
    // single page for incremental_vacuum; the default (drain) semantics free the
    // full step. The pragma returns no row, so we report the requested pages.
    database.pragma(`incremental_vacuum(${stepPages})`);
    return stepPages;
  } catch {
    return 0;
  }
}

async function deletePurgeChunks(
  database: Database.Database,
  chunks: PurgeCandidate[][],
  vacuum: { stepPages: number; enabled: boolean },
  maxChunks = Number.POSITIVE_INFINITY
): Promise<PurgeChunkDeletion> {
  const deleteEvidence = database.prepare(`DELETE FROM evidence_events WHERE trace_id = ?`);
  const deleteTraces = database.prepare(`DELETE FROM trace_events WHERE trace_id = ?`);
  const isProtectedByEvidence = database.prepare(
    `SELECT 1 FROM evidence_events
     WHERE trace_id = ? AND relation IN ('reviewer_override', 'promoted')
     LIMIT 1`
  );
  const runChunk = database.transaction((chunk: PurgeCandidate[]) => {
    let deletedEvidenceEvents = 0;
    let deletedTraceEvents = 0;
    let from: string | null = null;
    let to: string | null = null;
    const bounds = database.prepare(
      `SELECT MIN(created_at) AS firstSeen, MAX(created_at) AS lastSeen
       FROM trace_events WHERE trace_id = ?`
    );
    for (const candidate of chunk) {
      // Yields between chunks let reviewers add override/promoted evidence;
      // re-check inside the transaction so protection semantics never regress.
      if (isProtectedByEvidence.get(candidate.traceId)) continue;
      const span = bounds.get(candidate.traceId) as
        | { firstSeen: string | null; lastSeen: string | null }
        | undefined;
      if (span?.firstSeen && (from === null || span.firstSeen < from)) from = span.firstSeen;
      if (span?.lastSeen && (to === null || span.lastSeen > to)) to = span.lastSeen;
      const removedBytes = payloadBytesForTrace(database, candidate.traceId);
      deletedEvidenceEvents += deleteEvidence.run(candidate.traceId).changes;
      deletedTraceEvents += deleteTraces.run(candidate.traceId).changes;
      addAuxiliaryTraceBytes(database, -removedBytes);
    }
    return {
      deletedEvidenceEvents,
      deletedTraceEvents,
      evictedTraceRange: from && to ? { from, to } : null
    };
  });

  let deletedTraceEvents = 0;
  let deletedEvidenceEvents = 0;
  let vacuumPages = 0;
  let evictedFrom: string | null = null;
  let evictedTo: string | null = null;
  let interruptedByBusy = false;
  let processedChunks = 0;
  for (let index = 0; index < chunks.length; index += 1) {
    let chunkResult: ReturnType<typeof runChunk>;
    try {
      chunkResult = runWithShortBusyTimeout(database, () => runChunk(chunks[index]));
    } catch (error) {
      const busyCode = sqliteBusyCode(error);
      if (!busyCode) throw error;
      // A competing writer holds the lock. Stop this round gracefully (the
      // deleted chunks are already committed) and let the next maintenance
      // schedule continue from the remaining rows.
      interruptedByBusy = true;
      console.warn(
        `[trace-evidence] trace purge paused on ${busyCode} after ${processedChunks}/${chunks.length} chunk(s); remaining work resumes on the next cycle`
      );
      break;
    }
    processedChunks += 1;
    deletedEvidenceEvents += chunkResult.deletedEvidenceEvents;
    deletedTraceEvents += chunkResult.deletedTraceEvents;
    if (chunkResult.evictedTraceRange) {
      const { from, to } = chunkResult.evictedTraceRange;
      if (evictedFrom === null || from < evictedFrom) evictedFrom = from;
      if (evictedTo === null || to > evictedTo) evictedTo = to;
    }
    if (vacuum.enabled) {
      vacuumPages += runWithShortBusyTimeout(database, () =>
        runIncrementalVacuumStep(database, vacuum.stepPages)
      );
    }
    if (processedChunks >= maxChunks) {
      interruptedByBusy = interruptedByBusy || processedChunks < chunks.length;
      break;
    }
    if (index < chunks.length - 1) {
      await yieldToEventLoop();
    }
  }
  return {
    deletedTraceEvents,
    deletedEvidenceEvents,
    vacuumPages,
    evictedTraceRange: evictedFrom && evictedTo ? { from: evictedFrom, to: evictedTo } : null,
    interruptedByBusy
  };
}

/**
 * Purge oldest Trace / Evidence rows when retention caps are exceeded.
 * Preserves traces that still carry `reviewer_override` or `promoted` evidence,
 * plus any explicitly protected trace IDs. Never deletes those protected traces.
 *
 * REQ-0133 Phase C: work is split into bounded chunks (default ≤50 trace_ids and
 * ≤1000 rows per transaction). Each chunk commits in its own transaction;
 * between chunks the function awaits `setImmediate` so the Node.js event loop
 * (readyz, MCP traffic) is never blocked for a whole purge, and
 * `PRAGMA incremental_vacuum` runs in small steps instead of one big call at
 * the end. Candidate selection is derived from current state, so an interrupted
 * purge resumes idempotently on the next call. `hasMore` reports whether the
 * store is still above retention caps after this pass.
 */

export async function purgeTraceEvidence(
  database: Database.Database | null,
  options: PurgeTraceEvidenceOptions = {}
): Promise<PurgeTraceEvidenceResult> {
  if (!database) {
    const started = performance.now();
    const { writerStatus } = await import("../persistence/writer.js");
    let result: PurgeTraceEvidenceResult | undefined;
    for (;;) {
      while (writerStatus().audit.depth > 0) {
        await new Promise((resolve) => setImmediate(resolve));
      }
      result = await submitTrace<PurgeTraceEvidenceResult>("trace.purge", {
        ...options,
        maxChunks: options.maxChunks ?? 1,
        protectedTraceIds: options.protectedTraceIds && [...options.protectedTraceIds]
      });
      if (!result.hasMore) break;
      if (result.deletedTraceEvents === 0 && result.deletedEvidenceEvents === 0) break;
    }
    lastPurgeDurationMs = performance.now() - started;
    return result;
  }
  const previous = purgeChains.get(database) ?? Promise.resolve();
  let release: () => void = () => {};
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  purgeChains.set(
    database,
    previous.then(() => current, () => current)
  );
  await previous.catch(() => undefined);
  try {
    return await purgeTraceEvidenceUnlocked(database, options);
  } finally {
    release();
  }
}

async function purgeTraceEvidenceUnlocked(
  database: Database.Database,
  options: PurgeTraceEvidenceOptions = {}
): Promise<PurgeTraceEvidenceResult> {
  ensureTraceEvidenceSchema(database);
  await ensureAuxiliaryTraceBytesSeeded(database);
  const purgeStartedAt = performance.now();
  const now = options.now ?? new Date();
  const retentionDays = options.retentionDays ?? TRACE_RETENTION_DAYS;
  const maxRows = options.maxRows ?? TRACE_MAX_ROWS;
  const maxBytes = options.maxBytes ?? TRACE_MAX_BYTES;
  const chunkSize = Math.max(1, Math.floor(options.chunkSize ?? PURGE_CHUNK_TRACE_LIMIT));
  const maxRowsPerChunk = Math.max(1, Math.floor(options.maxRowsPerChunk ?? PURGE_CHUNK_ROW_LIMIT));
  const vacuumStepPages = Math.max(
    0,
    Math.min(
      PURGE_VACUUM_STEP_PAGE_CAP,
      Math.floor(options.incrementalVacuumPages ?? PURGE_VACUUM_STEP_PAGES)
    )
  );

  let incrementalVacuumReady = false;
  if (vacuumStepPages > 0) {
    if (isIncrementalVacuumMode(database)) {
      incrementalVacuumReady = true;
    } else {
      warnAutoVacuumUnavailable(Date.now(), database);
    }
  }

  const protectedSet = collectProtectedTraceIds(database, options.protectedTraceIds);
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
  // Capacity is read first (before any streaming iterator exists) and exposed
  // as whole-store vs auxiliary-trace bytes. Unreadable capacity stays `null`.
  const capacity = measureTraceStoreCapacity(database);
  const roundBudgetMs = Math.max(1, Math.floor(options.roundBudgetMs ?? PURGE_ROUND_BUDGET_MS));
  const selection = await selectPurgeCandidates(database, {
    cutoff,
    protectedSet,
    maxRows,
    maxBytes,
    capacity,
    pageLimit: options.pageLimit
  });
  if (performance.now() - purgeStartedAt >= roundBudgetMs && selection.candidates.length > 0) {
    selection.candidates = selection.candidates.slice(0, Math.max(1, Math.min(selection.candidates.length, PURGE_SELECT_PAGE_LIMIT)));
  }

  if (selection.candidates.length === 0) {
    lastPurgeDurationMs = performance.now() - purgeStartedAt;
    const capacityUnknown = capacity.storeBytes === null;
    // Disclosure order: an exceeded cap stays visible even when no reclaimable
    // candidate exists (all protected / only obligation tables occupy space).
    const reason: PurgeTraceEvidenceResult["reason"] = selection.overRows
      ? "max_rows"
      : selection.overBytes === true
        ? "max_bytes"
        : selection.agedCandidateCount > 0
          ? "retention_days"
          : capacityUnknown
            ? "capacity_unavailable"
            : "noop";
    return {
      deletedTraceEvents: 0,
      deletedEvidenceEvents: 0,
      protectedTraceCount: protectedSet.size,
      candidateTraceCount: 0,
      vacuumPages: 0,
      reason,
      evictedTraceRange: null,
      hasMore: selection.overRows || selection.overBytes === true || capacityUnknown,
      capacity,
      maintenanceLogId: null
    };
  }

  const chunks = buildPurgeChunks(selection.candidates, chunkSize, maxRowsPerChunk);
  const maxChunks = Math.max(1, Math.floor(options.maxChunks ?? (chunks.length || 1)));
  const deleted = await deletePurgeChunks(database, chunks, {
    stepPages: vacuumStepPages,
    enabled: incrementalVacuumReady
  }, maxChunks);

  const overBytesKnown = selection.overBytes === true;
  const reason: PurgeTraceEvidenceResult["reason"] =
    selection.overRows && overBytesKnown
      ? "mixed"
      : selection.overRows
        ? "max_rows"
        : overBytesKnown
          ? "max_bytes"
          : selection.agedCandidateCount > 0
            ? "retention_days"
            : selection.overBytes === null
              ? "capacity_unavailable"
              : "mixed";

  // Re-measure after deletion, with no iterator active. The byte counter
  // stays incremental; a full payload rescan would stall the event loop.
  await ensureAuxiliaryTraceBytesSeeded(database);
  const postCapacity = measureTraceStoreCapacity(database);
  const hasMore =
    deleted.interruptedByBusy
    || countTraceStoreRows(database) > maxRows
    || postCapacity.storeBytes === null
    || postCapacity.storeBytes > maxBytes
    || selection.candidates.length >= (options.pageLimit ?? PURGE_SELECT_PAGE_LIMIT);
  let maintenanceLogId: number | null = null;
  if (deleted.deletedTraceEvents > 0 || deleted.deletedEvidenceEvents > 0) {
    try {
      maintenanceLogId = runWithShortBusyTimeout(database, () =>
        writeTraceEvictionMaintenanceLog(database, {
          now,
          candidateTraceCount: selection.candidates.length,
          deletedTraceEvents: deleted.deletedTraceEvents,
          deletedEvidenceEvents: deleted.deletedEvidenceEvents,
          evictedTraceRange: deleted.evictedTraceRange,
          reason
        })
      );
    } catch (error) {
      const busyCode = sqliteBusyCode(error);
      if (!busyCode) throw error;
      console.warn(
        `[trace-evidence] trace purge maintenance log skipped on ${busyCode}; the next cycle continues`
      );
    }
  }
  lastPurgeDurationMs = performance.now() - purgeStartedAt;

  return {
    deletedTraceEvents: deleted.deletedTraceEvents,
    deletedEvidenceEvents: deleted.deletedEvidenceEvents,
    protectedTraceCount: protectedSet.size,
    candidateTraceCount: selection.candidates.length,
    vacuumPages: deleted.vacuumPages,
    reason,
    evictedTraceRange: deleted.evictedTraceRange,
    hasMore,
    capacity: postCapacity,
    maintenanceLogId
  };
}

export interface TraceDiagnosticMetrics {
  eventLoopP99Ms: number;
  auditSqliteWalBytes: number;
  traceRowsCount: number;
  lastPurgeDurationMs: number | null;
  catalogCacheHitRate: number | null;
  autoVacuumIncremental: boolean;
  autoVacuum: number | string;
}

function readEventLoopP99Ms(): number {
  if (!eventLoopDelayMonitor) {
    eventLoopDelayMonitor = monitorEventLoopDelay({ resolution: 10 });
    eventLoopDelayMonitor.enable();
  }
  const monitor = eventLoopDelayMonitor;
  const p99Nanoseconds = monitor.count > 0 ? monitor.percentile(99) : 0;
  monitor.reset();
  return p99Nanoseconds / 1_000_000;
}

function resolveMainDatabaseFile(database: Database.Database): string {
  try {
    const rows = database.pragma("database_list") as Array<{ name: string; file: string }>;
    const main = Array.isArray(rows) ? rows.find((row) => row?.name === "main") : undefined;
    return main && typeof main.file === "string" ? main.file : "";
  } catch {
    return "";
  }
}

async function readAuditWalBytes(database: Database.Database): Promise<number> {
  const mainFile = resolveMainDatabaseFile(database);
  if (!mainFile) return 0;
  try {
    const info = await stat(`${mainFile}-wal`);
    return info.size;
  } catch {
    return 0;
  }
}

/**
 * REQ-0133 Phase C diagnostic metrics for admin-authenticated endpoints.
 * `catalogCacheHitRate` is not tracked yet and stays `null`.
 */
export async function getTraceDiagnosticMetrics(
  database: Database.Database
): Promise<TraceDiagnosticMetrics> {
  ensureTraceEvidenceSchema(database);
  const vacuum = readAutoVacuumDiagnostic(database);
  return {
    eventLoopP99Ms: readEventLoopP99Ms(),
    auditSqliteWalBytes: await readAuditWalBytes(database),
    traceRowsCount: countTraceStoreRows(database),
    lastPurgeDurationMs,
    catalogCacheHitRate: null,
    autoVacuumIncremental: vacuum.incremental,
    autoVacuum: vacuum.autoVacuum
  };
}
