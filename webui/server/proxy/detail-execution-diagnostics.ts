/**
 * REQ-0270 — bounded raw-detail execution diagnostics.
 * REQ-0309 — allowlisted field_exposure_unavailable rejection trace parity.
 * First failure is latched once; public responses never carry detailExecution.
 * Audit payloads are allowlisted enums/numbers only (no SQL, paths, stacks, rows).
 */

import type { DetailSyncMappedReason } from "./detail-sync-guidance.js";

export const DETAIL_EXECUTION_STAGES = [
  "planning",
  "upstream",
  "route",
  "compile",
  "config",
  "connect",
  "catalog_switch",
  "read",
  "shape",
  "view",
  "unknown"
] as const;

export const DETAIL_EXECUTION_CAUSES = [
  "unsupported_option",
  "file_ref_missing",
  "config_drift",
  "driver_error",
  "interrupt",
  "row_limit",
  "byte_limit",
  "type_error",
  "column_mismatch",
  "deadline",
  "route_mismatch",
  "compile_rejected",
  "view_stale",
  "lease_revoked",
  "unknown"
] as const;

export const DETAIL_DISPATCH_STATES = ["not_sent", "sent", "unconfirmed"] as const;

export const DETAIL_UNSUPPORTED_OPTION_KEYS = [
  "timezone",
  "charset",
  "ssl",
  "tls",
  "sslmode",
  "ssl_option",
  "tls_material",
  "reject_unauthorized",
  "password",
  "socket",
  "url",
  "dsn",
  "insecure",
  "unknown"
] as const;

// URD-11: never copy a driver message or an arbitrary option name into an audit.
const CONFIG_REASONS = [
  "config_invalid", "config_conflict", "snapshot_changed", "snapshot_unavailable",
  "tls_identity", "unsupported_server", "database_mismatch", "session_invalid", "parameter_binding",
  "column_missing", "type_mismatch", "precision_mismatch", "nullable_mismatch"
] as const;
export type DetailConfigReason = (typeof CONFIG_REASONS)[number];

function isConfigReason(value: unknown): value is DetailConfigReason {
  return typeof value === "string" && CONFIG_REASONS.some((reason) => reason === value);
}

export type DetailExecutionStage = (typeof DETAIL_EXECUTION_STAGES)[number];
export type DetailExecutionCause = (typeof DETAIL_EXECUTION_CAUSES)[number];
export type DetailDispatchState = (typeof DETAIL_DISPATCH_STATES)[number];
export type DetailExecutionUnsupportedOptionKey = (typeof DETAIL_UNSUPPORTED_OPTION_KEYS)[number];

export type DetailExecutionDispatch = {
  upstreamRequest: DetailDispatchState;
  directRead: DetailDispatchState;
};

/** Controlled audit extension. Counts only for shape; omit unobserved timings. */
export type DetailExecutionRecord = {
  stage: DetailExecutionStage;
  cause: DetailExecutionCause;
  elapsedMs?: number;
  stageMs?: number;
  dispatch: DetailExecutionDispatch;
  expectedColumns?: number;
  actualColumns?: number;
  configReason?: DetailConfigReason;
  /** Controlled option-key enum, only when cause is `unsupported_option`. */
  unsupportedOptionKey?: DetailExecutionUnsupportedOptionKey;
};

/** REQ-0309 §2.3 — allowlisted trace-only extension for field_exposure_unavailable rejections. */
export type FieldExposureRejectionDetailExecution = {
  stage: DetailExecutionStage;
  cause: DetailExecutionCause;
  reason: "field_exposure_unavailable";
  detailReason?: DetailSyncMappedReason;
  dispatch: DetailExecutionDispatch;
};

export type DetailExecutionAuditRecord = DetailExecutionRecord & {
  reason?: "field_exposure_unavailable";
  detailReason?: DetailSyncMappedReason;
};

function allowlistedDetailReason(candidate: unknown): DetailSyncMappedReason | undefined {
  if (candidate === undefined || candidate === null || candidate === "") return undefined;
  return isDetailSyncMappedReason(candidate)
    ? candidate
    : "definition_or_generation_unavailable";
}

function causeForFieldExposureRejection(
  detailReason: DetailSyncMappedReason | undefined
): DetailExecutionCause {
  if (!detailReason || detailReason === "detail_grain_internal_error") return "unknown";
  return "view_stale";
}

/**
 * REQ-0309 §2.3 — deterministic allowlisted projection for local
 * `field_exposure_unavailable` rejections. Never accepts free-form text.
 */
export function buildFieldExposureRejectionDetailExecution(input: {
  stage?: DetailExecutionStage;
  detailReason?: unknown;
  dispatch?: Partial<DetailExecutionDispatch>;
} = {}): FieldExposureRejectionDetailExecution {
  const detailReason = allowlistedDetailReason(input.detailReason);
  return {
    stage: allowlistedStage(input.stage),
    cause: causeForFieldExposureRejection(detailReason),
    reason: "field_exposure_unavailable",
    ...(detailReason ? { detailReason } : {}),
    dispatch: {
      upstreamRequest: allowlistedDispatch(input.dispatch?.upstreamRequest),
      directRead: allowlistedDispatch(input.dispatch?.directRead)
    }
  };
}

const STAGE_SET = new Set<string>(DETAIL_EXECUTION_STAGES);
const CAUSE_SET = new Set<string>(DETAIL_EXECUTION_CAUSES);
const DISPATCH_SET = new Set<string>(DETAIL_DISPATCH_STATES);
const UNSUPPORTED_OPTION_KEY_SET = new Set<string>(DETAIL_UNSUPPORTED_OPTION_KEYS);
const DETAIL_SYNC_MAPPED_REASON_SET = new Set<string>([
  "index_not_synced",
  "recovery_pending",
  "execution_unconfirmed",
  "generation_mismatch",
  "definition_or_generation_unavailable",
  "detail_grain_internal_error"
]);

export function isDetailSyncMappedReason(value: unknown): value is DetailSyncMappedReason {
  return typeof value === "string" && DETAIL_SYNC_MAPPED_REASON_SET.has(value);
}

const CONFIG_PUBLIC_MESSAGES: Record<string, DetailExecutionCause> = {
  "Catalog password must use a file reference": "unsupported_option",
  "Catalog password file is missing": "file_ref_missing",
  "Catalog connection configuration changed": "config_drift",
  "Invalid catalog connection configuration": "unsupported_option",
  "Invalid catalog port": "unsupported_option"
};

export function allowlistedCause(candidate: unknown): DetailExecutionCause {
  return typeof candidate === "string" && CAUSE_SET.has(candidate)
    ? (candidate as DetailExecutionCause)
    : "unknown";
}

export function allowlistedStage(candidate: unknown): DetailExecutionStage {
  return typeof candidate === "string" && STAGE_SET.has(candidate)
    ? (candidate as DetailExecutionStage)
    : "unknown";
}

export function allowlistedUnsupportedOptionKey(candidate: unknown): DetailExecutionUnsupportedOptionKey {
  return typeof candidate === "string" && UNSUPPORTED_OPTION_KEY_SET.has(candidate)
    ? (candidate as DetailExecutionUnsupportedOptionKey)
    : "unknown";
}

export function causeFromConfigError(error: unknown): DetailExecutionCause {
  const message = error instanceof Error ? error.message : "";
  return CONFIG_PUBLIC_MESSAGES[message] ?? "unknown";
}

export type DetailExecutionClock = {
  now(): number;
};

const defaultClock: DetailExecutionClock = { now: () => performance.now() };

/**
 * Monotonic diagnostic context bound to an existing request trace.
 * captureFirst latches once; later cleanup / late / duplicate events cannot overwrite.
 */
export class DetailExecutionDiagnostic {
  private readonly startedAt: number;
  private stageStartedAt: number;
  private latched: DetailExecutionRecord | null = null;
  private readonly dispatch: DetailExecutionDispatch = {
    upstreamRequest: "not_sent",
    directRead: "not_sent"
  };
  private closed = false;

  constructor(
    readonly traceId: string,
    private readonly clock: DetailExecutionClock = defaultClock
  ) {
    this.startedAt = clock.now();
    this.stageStartedAt = this.startedAt;
  }

  beginStage(_stage: DetailExecutionStage): void {
    this.stageStartedAt = this.clock.now();
  }

  markUpstream(state: DetailDispatchState): void {
    if (this.closed) return;
    this.dispatch.upstreamRequest = advanceDispatch(this.dispatch.upstreamRequest, state);
  }

  markDirect(state: DetailDispatchState): void {
    if (this.closed) return;
    this.dispatch.directRead = advanceDispatch(this.dispatch.directRead, state);
  }

  /**
   * Latch the first determined failure. Subsequent calls are no-ops.
   * After close() (including a successful terminal outcome with no latch),
   * late/duplicate failures must not write a first cause.
   */
  captureFirst(
    stage: DetailExecutionStage,
    cause: DetailExecutionCause,
    extras?: { expectedColumns?: number; actualColumns?: number; unsupportedOptionKey?: unknown; configReason?: DetailConfigReason }
  ): DetailExecutionRecord | null {
    if (this.closed) return this.latched;
    if (this.latched) return this.latched;
    const now = this.clock.now();
    const allowedCause = allowlistedCause(cause);
    const record: DetailExecutionRecord = {
      stage: allowlistedStage(stage),
      cause: allowedCause,
      elapsedMs: Math.max(0, Math.floor(now - this.startedAt)),
      stageMs: Math.max(0, Math.floor(now - this.stageStartedAt)),
      dispatch: { ...this.dispatch },
      ...(typeof extras?.expectedColumns === "number" ? { expectedColumns: extras.expectedColumns } : {}),
      ...(typeof extras?.actualColumns === "number" ? { actualColumns: extras.actualColumns } : {}),
      ...(stage === "config" && isConfigReason(extras?.configReason) ? { configReason: extras.configReason } : {}),
      ...(allowedCause === "unsupported_option"
        ? { unsupportedOptionKey: allowlistedUnsupportedOptionKey(extras?.unsupportedOptionKey) }
        : {})
    };
    this.latched = record;
    return record;
  }

  /** After a determined terminal outcome (success or failure), ignore late/duplicate callbacks. */
  close(): void {
    this.closed = true;
  }

  get isClosed(): boolean {
    return this.closed;
  }

  get record(): DetailExecutionRecord | null {
    return this.latched;
  }

  /** When no failure was observed, omit the extension (success / not taken over). */
  snapshotFailure(): DetailExecutionRecord | null {
    return this.latched;
  }
}

function advanceDispatch(current: DetailDispatchState, next: DetailDispatchState): DetailDispatchState {
  if (current === "unconfirmed") return current;
  if (current === "sent" && next === "not_sent") return current;
  return next;
}

/**
 * Serialize for access_log.args_summary.detailExecution.
 * Strict structural projection onto allowlisted fields only — never copies
 * unknown keys (SQL, paths, stacks, rows, credentials).
 */
export function serializeDetailExecutionForAudit(
  input: unknown
): DetailExecutionAuditRecord {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return unknownDetailExecution();
  }
  const raw = input as Record<string, unknown>;
  const dispatchRaw = raw.dispatch && typeof raw.dispatch === "object" && !Array.isArray(raw.dispatch)
    ? (raw.dispatch as Record<string, unknown>)
    : {};
  const out: DetailExecutionAuditRecord = {
    stage: allowlistedStage(raw.stage),
    cause: allowlistedCause(raw.cause),
    dispatch: {
      upstreamRequest: allowlistedDispatch(dispatchRaw.upstreamRequest),
      directRead: allowlistedDispatch(dispatchRaw.directRead)
    }
  };
  const elapsed = finiteInt(raw.elapsedMs);
  const stageMs = finiteInt(raw.stageMs);
  const expected = finiteInt(raw.expectedColumns);
  const actual = finiteInt(raw.actualColumns);
  if (elapsed !== undefined) out.elapsedMs = elapsed;
  if (stageMs !== undefined) out.stageMs = stageMs;
  if (expected !== undefined) out.expectedColumns = expected;
  if (actual !== undefined) out.actualColumns = actual;
  if (out.stage === "config" && isConfigReason(raw.configReason)) out.configReason = raw.configReason;
  if (out.cause === "unsupported_option" && raw.unsupportedOptionKey !== undefined) {
    out.unsupportedOptionKey = allowlistedUnsupportedOptionKey(raw.unsupportedOptionKey);
  }
  if (raw.reason === "field_exposure_unavailable") {
    out.reason = "field_exposure_unavailable";
  }
  if (isDetailSyncMappedReason(raw.detailReason)) {
    out.detailReason = raw.detailReason;
  }
  return out;
}

export function unknownDetailExecution(): {
  stage: "unknown";
  cause: "unknown";
  dispatch: DetailExecutionDispatch;
} {
  return {
    stage: "unknown",
    cause: "unknown",
    dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" }
  };
}

function allowlistedDispatch(value: unknown): DetailDispatchState {
  return typeof value === "string" && DISPATCH_SET.has(value)
    ? (value as DetailDispatchState)
    : "not_sent";
}

function finiteInt(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return Math.max(0, Math.floor(value));
}


export type DetailExecutionSuccessAudit = {
  stage: "read";
  outcome: "ok";
  dispatch: DetailExecutionDispatch;
  elapsedMs?: number;
  rowCount?: number;
};

/** Allowlisted success audit record: one dispatched direct read, no SQL/values. */
export function attachSuccessfulDetailExecutionToArgsSummary(
  base: Record<string, unknown> | undefined,
  input: { elapsedMs?: number; rowCount?: number }
): Record<string, unknown> {
  const merged = { ...(base ?? {}) };
  const record: DetailExecutionSuccessAudit = {
    stage: "read",
    outcome: "ok",
    dispatch: { upstreamRequest: "not_sent", directRead: "sent" }
  };
  if (typeof input.elapsedMs === "number" && Number.isFinite(input.elapsedMs)) {
    record.elapsedMs = Math.max(0, Math.floor(input.elapsedMs));
  }
  if (typeof input.rowCount === "number" && Number.isFinite(input.rowCount)) {
    record.rowCount = Math.max(0, Math.floor(input.rowCount));
  }
  merged.detailExecution = record;
  return merged;
}

/** Structural check: public JSON-RPC must not carry a detailExecution key. */
export function assertPublicBodyHasNoDetailExecution(body: string): boolean {
  try {
    return !objectTreeHasOwnKey(JSON.parse(body), "detailExecution");
  } catch {
    return false;
  }
}

/** Structural check: public JSON-RPC must not carry detailExecution or option diagnostics keys. */
export function assertPublicBodyHasNoOptionDiagnostics(body: string): boolean {
  try {
    const parsed = JSON.parse(body);
    return !objectTreeHasOwnKey(parsed, "detailExecution")
      && !objectTreeHasOwnKey(parsed, "unsupportedOptionKey")
      && !objectTreeHasOwnKey(parsed, "configReason");
  } catch {
    return false;
  }
}

/**
 * Merge detailExecution into an args_summary object for authorized audit readers.
 * Does not mutate the public tool result.
 */
export function attachDetailExecutionToArgsSummary(
  argsSummary: Record<string, unknown> | undefined,
  detailExecution: DetailExecutionRecord | FieldExposureRejectionDetailExecution | null | undefined
): Record<string, unknown> {
  const base = { ...(argsSummary ?? {}) };
  if (!detailExecution) return base;
  base.detailExecution = serializeDetailExecutionForAudit(detailExecution);
  return base;
}

function objectTreeHasOwnKey(value: unknown, key: string, seen = new WeakSet<object>()): boolean {
  if (!value || typeof value !== "object") return false;
  if (seen.has(value)) return false;
  seen.add(value);
  if (Object.prototype.hasOwnProperty.call(value, key)) return true;
  if (Array.isArray(value)) {
    return value.some((item) => objectTreeHasOwnKey(item, key, seen));
  }
  return Object.values(value as Record<string, unknown>).some((item) =>
    objectTreeHasOwnKey(item, key, seen)
  );
}

const SENSITIVE_KEY_RE =
  /(?:password|passwd|secret|token|credential|authorization|sql|path|stack|host|rows|jdbc)/i;

/**
 * Forensic check for allowlisted audit payloads only.
 * Walks own keys — does not regex-scan free-form public hint text.
 */
export function detailExecutionContainsSensitive(serialized: unknown): boolean {
  if (!serialized || typeof serialized !== "object") return false;
  const visit = (value: unknown, seen: WeakSet<object>): boolean => {
    if (!value || typeof value !== "object") return false;
    if (seen.has(value)) return false;
    seen.add(value);
    if (Array.isArray(value)) {
      // Audit projection never includes row arrays.
      return true;
    }
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(key)) return true;
      if (visit(child, seen)) return true;
    }
    return false;
  };
  return visit(serialized, new WeakSet<object>());
}
