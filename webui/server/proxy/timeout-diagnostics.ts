import { createHash, randomUUID } from "node:crypto";
import { resolveLucyVersion } from "../lucy-version.js";

/**
 * REQ-0219 v1.2 / v1.3 — Timeout Self-Diagnosis, Upstream Evidence Capability,
 * Candidate Association & F0–F3 Fallback Read Model.
 *
 * Design invariants:
 * - Four-axis separation (D15): `observed_error`, `triggers[]`, `cancel_events[]`,
 *   `database_outcome` are never collapsed; plain-text "Timeout" never infers
 *   `origin_layer="database"` or a canceller; HTTP close / cancel RPC ack never
 *   equals database cancellation confirmation; earlier causes are never overwritten.
 * - D11 "no result data" whitelist: untrusted/external text is replaced with
 *   `[external_text bytes=N sha256=H]`.
 * - Bounded persistence (D18): max 32 timeline events/attempt, max 8 deadlines/attempt,
 *   max 32 KiB JSON payload (excluding args/SQL), preserving first trigger, latest
 *   cancel state, latest proven `database_outcome`, and gap summary.
 * - Fail-open: diagnostic collection/serialization must never throw into hot paths.
 * - O6 Scheme 1: production read API generates retrieval sheets with
 *   `not_started` / `not_observed` and never exposes a remote collector or upload API.
 */

/**
 * REQ-0262 SC-08 / REQ-0252 (v0.44) — the single canonical MCP gateway-level
 * timeout error-envelope identity. Eval / admin REST and proxy tests share
 * this frozen enum so drift is caught centrally.
 */
export const MCP_GATEWAY_ERROR_ENVELOPE = Object.freeze({
  originLayer: "mcp_gateway" as DiagnosticOriginLayer,
  inactivityTimeoutKind: "gateway_inactivity_timeout" as DiagnosticTriggerKind,
  hardDeadlineKind: "gateway_hard_deadline" as DiagnosticTriggerKind
});

export const TIMEOUT_DIAGNOSTICS_SCHEMA_VERSION = 1 as const;
export const MAX_DIAGNOSTIC_TIMELINE_EVENTS_PER_ATTEMPT = 32;
export const MAX_DIAGNOSTIC_DEADLINES_PER_ATTEMPT = 8;
export const MAX_DIAGNOSTIC_PAYLOAD_BYTES = 32 * 1024;

export const DEFAULT_FALLBACK_ROUND_DEADLINE_MS = 10 * 60 * 1000;
export const DEFAULT_FALLBACK_READ_TIMEOUT_MS = 5_000;
export const DEFAULT_FALLBACK_ROW_CAP = 100;
export const DEFAULT_FALLBACK_PRIMARY_ATTEMPTS = 1 as const;
export const DEFAULT_FALLBACK_TRANSIENT_RETRIES = 1 as const;

export type DiagnosticOriginLayer =
  | "client"
  | "mcp_gateway"
  | "lucy_proxy"
  | "lucy_response_gate"
  | "ktx_upstream"
  | "hive_bridge"
  | "database"
  | "unknown";

export type DiagnosticErrorCategory =
  | "timeout"
  | "canceled"
  | "disconnect"
  | "upstream_unavailable"
  | "response_mismatch"
  | "semantic_error"
  | "other"
  | "none";

export type DiagnosticRawSource =
  | "local_timer"
  | "http_client"
  | "mcp_notification"
  | "upstream_http"
  | "upstream_rpc"
  | "hive_worker"
  | "response_gate"
  | "unknown";

export type DiagnosticTriggerKind =
  | "client_close"
  | "mcp_cancelled_notification"
  | "gateway_inactivity_timeout"
  | "gateway_hard_deadline"
  | "gateway_response_gate_timeout"
  | "lucy_inactivity_timeout"
  | "lucy_hard_deadline"
  | "lucy_response_gate_timeout"
  | "hive_worker_deadline"
  | "upstream_error"
  | "upstream_timeout_text"
  | "response_mismatch"
  | "drain_abort"
  | "other";

export type DiagnosticCancelInitiator = "client" | "lucy" | "hive_worker" | "unknown";

export type DiagnosticCancelTransport =
  | "http_close"
  | "mcp_notifications_cancelled"
  | "hs2_cancel_rpc"
  | "worker_kill"
  | "abort_signal"
  | "unknown";

export type DiagnosticCancelState =
  | "requested"
  | "dispatched"
  | "rpc_acknowledged"
  | "confirmed_canceled"
  | "unconfirmed"
  | "failed"
  | "not_supported";

export type DatabaseOutcomeStatus =
  | "completed"
  | "failed"
  | "canceled_confirmed"
  | "timed_out_confirmed"
  | "still_running_suspected"
  | "not_executed"
  | "unknown";

export type DatabaseOutcomeEvidenceSource =
  | "none"
  | "local_pre_dispatch"
  | "ktx_response"
  | "hive_worker_state"
  | "hs2_operation_state"
  | "upstream_evidence_verified";

export type DeadlineScope =
  | "socket_inactivity"
  | "request_hard_deadline"
  | "response_commit"
  | "worker_execution"
  | "database_query"
  | "unknown";

export type DeadlineConfigSource =
  | "default"
  | "runtime_override"
  | "client_declared"
  | "driver_observed"
  | "unknown";

export type DispatchTarget = "ktx" | "hive_bridge" | "local" | "unknown";

export type DatabaseOperationIdKind = "query_id" | "operation_handle_reference" | "none";

export type DatabaseOperationAvailability =
  | "available"
  | "not_exposed"
  | "not_observed"
  | "not_applicable";

export type FingerprintComparisonStatus =
  | "same_parameters"
  | "different_parameters"
  | "not_comparable";

export type DiagnosticNextAction =
  | "inspect_lucy_deadline"
  | "inspect_client_disconnect"
  | "lookup_database_operation"
  | "collect_upstream_evidence"
  | "compare_request_fingerprint"
  | "inspect_runtime_events";

export type EvidenceChannelName =
  | "query_identifier"
  | "operation_status"
  | "audit_table"
  | "audit_file"
  | "operation_log"
  | "profile";

export type EvidenceChannelAvailability =
  | "available"
  | "not_exposed"
  | "not_verified"
  | "not_applicable";

export type CapabilityVerification = "verified" | "declared" | "not_verified";

export type AssociationMethod =
  | "query_identifier"
  | "target_session_sequence"
  | "sql_time_candidate"
  | "none";

export type AssociationStatus =
  | "confirmed"
  | "single_candidate"
  | "ambiguous"
  | "no_match"
  | "not_comparable";

export type FallbackBranch = "F0" | "F1" | "F2" | "F3";

export type EvidenceTaskStatus = "not_started" | "not_observed" | "obtained" | "unavailable";

export interface ObservedError {
  category: DiagnosticErrorCategory;
  origin_layer: DiagnosticOriginLayer;
  code?: string;
  http_status?: number;
  message_redacted?: string;
  raw_source: DiagnosticRawSource;
}

export interface DiagnosticTriggerEvent {
  seq: number;
  ts: string;
  mono_ms?: number;
  attempt_id: string;
  kind: DiagnosticTriggerKind;
  origin_layer: DiagnosticOriginLayer;
  detail?: string;
  proven: boolean;
}

export interface DiagnosticCancelEvent {
  seq: number;
  ts: string;
  mono_ms?: number;
  attempt_id: string;
  initiator: DiagnosticCancelInitiator;
  transport: DiagnosticCancelTransport;
  state: DiagnosticCancelState;
  detail?: string;
}

export interface DatabaseOutcome {
  status: DatabaseOutcomeStatus;
  proven: boolean;
  evidence_source: DatabaseOutcomeEvidenceSource;
  reason?: string;
}

export interface DiagnosticDeadline {
  attempt_id: string;
  name: string;
  scope: DeadlineScope;
  limit_ms: number | null;
  config_source: DeadlineConfigSource;
  known: boolean;
  missing_reason?: string;
  renewable: boolean;
  started_at?: string;
  /** Always null for renewable inactivity timers unless timer-proven. */
  deadline_at: string | null;
  fired_at?: string | null;
}

export interface DiagnosticStageTimings {
  total_ms: number | null;
  total_scope: "lucy_ingress_to_terminal";
  ingress_to_dispatch_ms: number | null;
  dispatch_to_first_byte_ms: number | null;
  upstream_roundtrip_ms: number | null;
  db_compile_ms: null;
  db_compile_reason: "not_exposed";
  db_queue_ms: null;
  db_queue_reason: "not_exposed";
  db_scan_ms: null;
  db_scan_reason: "not_exposed";
  clock_basis: "local_monotonic";
}

export interface DiagnosticAttemptRecord {
  attempt_id: string;
  attempt_index: number;
  parent_attempt_id: string | null;
  retry_of: string | null;
  dispatch_target: DispatchTarget;
  started_at: string;
  ended_at?: string;
  duration_ms?: number | null;
  outcome?: string;
  response_mismatch?: {
    detected: boolean;
    expected_id: string | number | null;
    received_id: string | number | null;
  };
}

export interface DatabaseOperationRef {
  id_kind: DatabaseOperationIdKind;
  identifier: string | null;
  availability: DatabaseOperationAvailability;
  reason?: string;
}

export interface ResponseMismatchInfo {
  detected: boolean;
  expected_id: string | number | null;
  received_id: string | number | null;
  attempt_id?: string;
}

export interface RequestFingerprintInfo {
  sha256: string;
  truncated: boolean;
  original_bytes: number;
  tool_name: string;
}

export interface SqlFingerprintInfo {
  sha256: string;
  normalized: boolean;
  source: "trusted_d8_sql";
}

export interface DiagnosticFingerprints {
  fingerprint_version: "v1";
  request_fingerprint: RequestFingerprintInfo | null;
  sql_fingerprint: SqlFingerprintInfo | null;
  comparison_status?: FingerprintComparisonStatus;
}

export interface DiagnosticRuntimeSnapshot {
  instance_id: string;
  boot_generation: string;
  boot_time: string;
  lucy_version: string;
  git_sha: string | null;
  ktx_version: string | null;
  execution_generation: string | null;
  lifecycle_phase_start: string;
  lifecycle_phase_end: string | null;
  scope_note: "local_process_only";
}

export interface DiagnosticConflict {
  field: string;
  earlier: string;
  later: string;
  reason: string;
}

export interface DiagnosticCompleteness {
  status: "complete" | "partial" | "legacy" | "degraded";
  missing_reasons: string[];
  conflicts: DiagnosticConflict[];
  truncated: boolean;
  dropped_events: number;
  dropped_deadlines: number;
  dropped_range?: { first_ts: string; last_ts: string } | null;
  payload_bytes?: number;
}

export interface EvidenceChannelCapability {
  availability: EvidenceChannelAvailability;
  required_permission: string;
  executor: string;
  read_only_method: string;
  retention_boundary: string;
}

export interface UpstreamEvidenceCapabilitySnapshot {
  capability_id: string;
  version: string;
  dispatch_target: DispatchTarget;
  path_signature: string;
  provider: string;
  driver: string;
  driver_version: string | null;
  verification: CapabilityVerification;
  needs_recheck: boolean;
  recheck_reason?: string;
  channels: Record<EvidenceChannelName, EvidenceChannelCapability>;
}

export interface DiagnosticAssociation {
  method: AssociationMethod;
  status: AssociationStatus;
  candidate_count: number;
  criteria: string[];
  coverage: string;
  note?: string;
}

export interface EvidenceTaskItem {
  task_id: string;
  channel: EvidenceChannelName;
  executor: string;
  read_only_method: string;
  status: EvidenceTaskStatus;
  suggested_timeout_ms: number;
  row_cap: number;
  note?: string;
}

export interface MinimalFinalConclusion {
  observed_symptom: string;
  proven_layer_and_trigger: string;
  cancel_and_database_outcome: string;
  capability_and_association: string;
  unresolved_gap: string;
  recommended_next_action: string;
}

export interface DiagnosticFallbackModel {
  branch: FallbackBranch;
  reason: string;
  capability_snapshot: UpstreamEvidenceCapabilitySnapshot;
  round_deadline_at: string;
  round_deadline_ms: number;
  suggested_read_timeout_ms: number;
  suggested_row_cap: number;
  retry_policy: {
    primary_attempts: typeof DEFAULT_FALLBACK_PRIMARY_ATTEMPTS;
    transient_retries: typeof DEFAULT_FALLBACK_TRANSIENT_RETRIES;
  };
  known_facts: string[];
  unresolved_questions: string[];
  association: DiagnosticAssociation;
  evidence_tasks: EvidenceTaskItem[];
  minimal_conclusion: MinimalFinalConclusion;
}

/** Stored persisted JSON shape in `access_log.timeout_diagnostics_json`. */
export interface TimeoutDiagnosticsPayload {
  schema_version: typeof TIMEOUT_DIAGNOSTICS_SCHEMA_VERSION;
  observed_error: ObservedError;
  triggers: DiagnosticTriggerEvent[];
  cancel_events: DiagnosticCancelEvent[];
  database_outcome: DatabaseOutcome;
  deadlines: DiagnosticDeadline[];
  stage_timings: DiagnosticStageTimings;
  attempts: DiagnosticAttemptRecord[];
  dispatch_target: DispatchTarget;
  database_operation: DatabaseOperationRef;
  response_mismatch: ResponseMismatchInfo | null;
  fingerprints: DiagnosticFingerprints;
  runtime: DiagnosticRuntimeSnapshot;
  completeness: DiagnosticCompleteness;
  next_actions: DiagnosticNextAction[];
  /** Optional frozen round deadline persisted or cached on first read. */
  fallback_round_deadline_at?: string;
}

/** Read-API view model returned as `timeout_diagnostics` on audit endpoints. */
export interface TimeoutDiagnosticsReadModel extends TimeoutDiagnosticsPayload {
  fallback: DiagnosticFallbackModel;
}

// ---------------------------------------------------------------------------
// Process-level runtime identity (stable for this boot)
// ---------------------------------------------------------------------------

const PROCESS_INSTANCE_ID = process.env.LUCY_INSTANCE_ID?.trim() || `lucy-${randomUUID().slice(0, 12)}`;
const PROCESS_BOOT_GENERATION = process.env.LUCY_BOOT_GENERATION?.trim() || randomUUID();
const PROCESS_BOOT_TIME = new Date().toISOString();
const PROCESS_GIT_SHA = process.env.LUCY_GIT_SHA?.trim() || process.env.GIT_SHA?.trim() || null;

// ---------------------------------------------------------------------------
// D11 External text redaction & safe identifiers
// ---------------------------------------------------------------------------

/**
 * D11 strict external text placeholder: replaces untrusted upstream/DB/client
 * error text with `[external_text bytes=N sha256=H]` so no result cells,
 * column names, or sensitive values can leak into diagnostics.
 */
export function redactExternalText(raw: string): string {
  const buf = Buffer.from(raw, "utf8");
  const hash = createHash("sha256").update(buf).digest("hex").slice(0, 16);
  return `[external_text bytes=${buf.length} sha256=${hash}]`;
}

/**
 * Sanitizes text for diagnostic fields. Trusted local codes/messages are kept
 * bounded; untrusted/external text is replaced with the D11 placeholder.
 */
export function sanitizeDiagnosticText(
  raw: unknown,
  opts: { trusted?: boolean; maxLen?: number } = {}
): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  const text = typeof raw === "string" ? raw : String(raw);
  if (!text) return undefined;
  if (!opts.trusted) {
    return redactExternalText(text);
  }
  const maxLen = opts.maxLen ?? 240;
  return text.length > maxLen ? `${text.slice(0, maxLen)}…` : text;
}

/**
 * Derives a safe, non-reusable reference for an HS2 operation handle.
 * Never persists raw Thrift handle bytes or GUIDs.
 */
export function makeSafeOperationHandleRef(rawHandle: unknown): string | null {
  if (rawHandle === undefined || rawHandle === null) return null;
  let material: Buffer;
  if (Buffer.isBuffer(rawHandle)) {
    material = rawHandle;
  } else if (typeof rawHandle === "string") {
    if (!rawHandle.trim()) return null;
    material = Buffer.from(rawHandle, "utf8");
  } else {
    try {
      material = Buffer.from(JSON.stringify(rawHandle), "utf8");
    } catch {
      return null;
    }
  }
  if (material.length === 0) return null;
  const hash = createHash("sha256").update(material).digest("hex").slice(0, 24);
  return `hs2_op_sha256:${hash}`;
}

// ---------------------------------------------------------------------------
// D17 Request & SQL Fingerprints
// ---------------------------------------------------------------------------

const CREDENTIAL_KEY_RE = /^(?:password|passwd|pwd|secret|token|api_?key|authorization|auth|credential|access_?key|private_?key|cookie|session_?token)$/i;

function maskCredentialsDeep(value: unknown, depth = 0): unknown {
  if (depth > 16 || value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => maskCredentialsDeep(item, depth + 1));
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sortedKeys = Object.keys(record).sort();
    const out: Record<string, unknown> = {};
    for (const key of sortedKeys) {
      if (CREDENTIAL_KEY_RE.test(key)) {
        out[key] = "[REDACTED_CREDENTIAL]";
      } else {
        out[key] = maskCredentialsDeep(record[key], depth + 1);
      }
    }
    return out;
  }
  return value;
}

/**
 * Computes SHA-256 of credential-masked canonical execution args + tool name
 * BEFORE any truncation, recording original byte length and whether a summary
 * or downstream representation was truncated.
 */
export function computeRequestFingerprint(
  toolName: string,
  args: unknown,
  opts?: { truncated?: boolean }
): RequestFingerprintInfo {
  const masked = maskCredentialsDeep(args ?? {});
  const canonical = JSON.stringify({ tool: toolName, args: masked });
  const buf = Buffer.from(canonical, "utf8");
  const sha256 = createHash("sha256").update(buf).digest("hex");
  return {
    sha256,
    truncated: Boolean(opts?.truncated),
    original_bytes: buf.length,
    tool_name: toolName
  };
}

/**
 * Computes SQL fingerprint ONLY from trusted D8 SQL text.
 * Never fabricates a query_id from SQL hash.
 */
export function computeSqlFingerprint(trustedSql: string | null | undefined): SqlFingerprintInfo | null {
  if (typeof trustedSql !== "string") return null;
  const trimmed = trustedSql.trim();
  if (!trimmed) return null;
  const normalized = trimmed.replace(/\s+/g, " ");
  const sha256 = createHash("sha256").update(normalized, "utf8").digest("hex");
  return {
    sha256,
    normalized: true,
    source: "trusted_d8_sql"
  };
}

/**
 * Compares two request fingerprints (e.g. across retries or two attempts).
 */
export function compareRequestFingerprints(
  a: RequestFingerprintInfo | null | undefined,
  b: RequestFingerprintInfo | null | undefined
): FingerprintComparisonStatus {
  if (!a || !b) return "not_comparable";
  if (a.tool_name !== b.tool_name) return "different_parameters";
  return a.sha256 === b.sha256 ? "same_parameters" : "different_parameters";
}

// ---------------------------------------------------------------------------
// D21 Upstream Evidence Capability Snapshot Registry
// ---------------------------------------------------------------------------

function buildDefaultChannelsForKtxMysql(): Record<EvidenceChannelName, EvidenceChannelCapability> {
  return {
    query_identifier: {
      availability: "not_exposed",
      required_permission: "ktx_mcp_response_metadata",
      executor: "mcp_gateway",
      read_only_method: "inspect_ktx_response_metadata",
      retention_boundary: "request_lifetime"
    },
    operation_status: {
      availability: "not_exposed",
      required_permission: "mysql_processlist_read",
      executor: "dba_or_datasource_owner",
      read_only_method: "SELECT * FROM performance_schema.threads / SHOW PROCESSLIST (read-only)",
      retention_boundary: "in_memory_active_only"
    },
    audit_table: {
      availability: "not_verified",
      required_permission: "mysql_performance_schema_read",
      executor: "dba_or_datasource_owner",
      read_only_method: "SELECT from performance_schema.events_statements_history_long by digest/time",
      retention_boundary: "ring_buffer_minutes_to_hours"
    },
    audit_file: {
      availability: "not_verified",
      required_permission: "db_host_slow_log_read",
      executor: "dba_or_sre",
      read_only_method: "read-only grep on slow_query_log / audit_log within time window",
      retention_boundary: "log_rotation_days"
    },
    operation_log: {
      availability: "not_applicable",
      required_permission: "none",
      executor: "none",
      read_only_method: "not_applicable",
      retention_boundary: "none"
    },
    profile: {
      availability: "not_verified",
      required_permission: "mysql_performance_schema_read",
      executor: "dba_or_datasource_owner",
      read_only_method: "read-only performance_schema stage history",
      retention_boundary: "ring_buffer"
    }
  };
}

function buildDefaultChannelsForHiveHs2(): Record<EvidenceChannelName, EvidenceChannelCapability> {
  return {
    query_identifier: {
      availability: "available",
      required_permission: "lucy_hive_worker_local",
      executor: "lucy_hive_bridge",
      read_only_method: "hash_hs2_operation_handle_reference",
      retention_boundary: "lucy_audit_retention"
    },
    operation_status: {
      availability: "available",
      required_permission: "hs2_session_owner",
      executor: "lucy_hive_bridge",
      read_only_method: "HS2 GetOperationStatus / TOperationState",
      retention_boundary: "hs2_operation_lifetime"
    },
    audit_table: {
      availability: "not_verified",
      required_permission: "hive_sys_or_yarn_rm_read",
      executor: "hadoop_admin_or_data_ops",
      read_only_method: "read-only query on HS2/YARN/Tez history by operation/time window",
      retention_boundary: "cluster_history_days"
    },
    audit_file: {
      availability: "not_verified",
      required_permission: "hiveserver2_log_read",
      executor: "hadoop_admin_or_sre",
      read_only_method: "read-only search in HiveServer2 audit/operation logs",
      retention_boundary: "log_rotation_days"
    },
    operation_log: {
      availability: "not_verified",
      required_permission: "hs2_operation_log_read",
      executor: "hadoop_admin_or_data_ops",
      read_only_method: "read-only HS2 operation log retrieval",
      retention_boundary: "hs2_operation_log_ttl"
    },
    profile: {
      availability: "not_verified",
      required_permission: "tez_or_spark_ui_read",
      executor: "hadoop_admin_or_data_ops",
      read_only_method: "read-only Tez/YARN execution profile lookup",
      retention_boundary: "timeline_server_retention"
    }
  };
}

function buildDefaultChannelsForUnknown(): Record<EvidenceChannelName, EvidenceChannelCapability> {
  const unknownChannel: EvidenceChannelCapability = {
    availability: "not_verified",
    required_permission: "unknown",
    executor: "datasource_owner",
    read_only_method: "verify_upstream_capability_first",
    retention_boundary: "unknown"
  };
  return {
    query_identifier: { ...unknownChannel },
    operation_status: { ...unknownChannel },
    audit_table: { ...unknownChannel },
    audit_file: { ...unknownChannel },
    operation_log: { ...unknownChannel },
    profile: { ...unknownChannel }
  };
}

/**
 * Resolves the versioned upstream evidence capability snapshot for the actual
 * dispatch path. Never infers HS2 from a connection name; fail-open on missing
 * or invalid custom snapshot config.
 */
export function resolveUpstreamEvidenceCapability(input: {
  dispatchTarget: DispatchTarget;
  ktxVersion?: string | null;
  driverVersion?: string | null;
  observedCapabilityVersion?: string | null;
  customSnapshotOverride?: Partial<UpstreamEvidenceCapabilitySnapshot> | null;
}): UpstreamEvidenceCapabilitySnapshot {
  let base: UpstreamEvidenceCapabilitySnapshot;

  if (input.dispatchTarget === "hive_bridge") {
    base = {
      capability_id: "cap_hive_bridge_hs2",
      version: "1.0.0",
      dispatch_target: "hive_bridge",
      path_signature: "Hive bridge->HS2",
      provider: "apache_hive_hs2",
      driver: "hive-driver-thrift-hs2",
      driver_version: input.driverVersion ?? null,
      verification: "declared",
      needs_recheck: false,
      channels: buildDefaultChannelsForHiveHs2()
    };
  } else if (input.dispatchTarget === "ktx") {
    base = {
      capability_id: "cap_ktx_mysql",
      version: "1.0.0",
      dispatch_target: "ktx",
      path_signature: "KTX->mysql",
      provider: "ktx_semantic_layer",
      driver: "ktx_http_mcp",
      driver_version: input.ktxVersion ?? null,
      verification: "declared",
      needs_recheck: false,
      channels: buildDefaultChannelsForKtxMysql()
    };
  } else {
    base = {
      capability_id: "cap_unknown_path",
      version: "1.0.0",
      dispatch_target: input.dispatchTarget,
      path_signature: input.dispatchTarget === "local" ? "Lucy->local" : "unknown",
      provider: "unknown",
      driver: "unknown",
      driver_version: null,
      verification: "not_verified",
      needs_recheck: true,
      recheck_reason: "dispatch_target_unverified",
      channels: buildDefaultChannelsForUnknown()
    };
  }

  if (input.customSnapshotOverride) {
    base = {
      ...base,
      ...input.customSnapshotOverride,
      channels: {
        ...base.channels,
        ...(input.customSnapshotOverride.channels ?? {})
      }
    };
  }

  if (input.observedCapabilityVersion && input.observedCapabilityVersion !== base.version) {
    base = {
      ...base,
      needs_recheck: true,
      recheck_reason: `capability_version_changed:${input.observedCapabilityVersion}->${base.version}`
    };
  }

  return base;
}

// ---------------------------------------------------------------------------
// D22 Candidate Association & D23/O6 Fallback Read Model
// ---------------------------------------------------------------------------

/**
 * Test-only controlled evidence receipt shape (O6 Scheme 1).
 * Never exposed as a production upload API or enabled by default.
 */
export interface TestControlledEvidenceReceipt {
  channel: EvidenceChannelName;
  status: EvidenceTaskStatus;
  association_method?: AssociationMethod;
  candidate_count?: number;
  criteria?: string[];
  coverage?: string;
  /** Candidate outcome observed in upstream logs; MUST NOT overwrite original `database_outcome`. */
  candidate_outcome_note?: string;
}

type TestEvidenceReceiptProvider = (ctx: {
  auditRowId?: number | string;
  traceId?: string | null;
  diagnostics: TimeoutDiagnosticsPayload;
}) => TestControlledEvidenceReceipt[] | null | undefined;

let testEvidenceReceiptProvider: TestEvidenceReceiptProvider | null = null;

/**
 * Test-only hook for O6 Scheme 1 positive-control verification of `obtained`
 * receipts. Ignored outside test environments unless explicitly invoked in tests.
 */
export function __setTestEvidenceReceiptProviderForTests(
  provider: TestEvidenceReceiptProvider | null
): void {
  testEvidenceReceiptProvider = provider;
}

/**
 * Evaluates D22 association strictly separate from `database_operation`.
 * A single SQL/time candidate is ALWAYS `"single_candidate"`, never `"confirmed"`.
 */
export function evaluateDiagnosticAssociation(input: {
  databaseOperation: DatabaseOperationRef;
  sqlFingerprint: SqlFingerprintInfo | null;
  receipts?: TestControlledEvidenceReceipt[];
}): DiagnosticAssociation {
  // 1. If a verified query_identifier receipt confirms a match
  const receipts = input.receipts ?? [];
  const qidReceipt = receipts.find(
    (r) => r.status === "obtained" && r.association_method === "query_identifier"
  );
  if (qidReceipt && input.databaseOperation.availability === "available" && input.databaseOperation.identifier) {
    const count = qidReceipt.candidate_count ?? 1;
    return {
      method: "query_identifier",
      status: count === 1 ? "confirmed" : count > 1 ? "ambiguous" : "no_match",
      candidate_count: count,
      criteria: qidReceipt.criteria ?? ["exact_query_identifier"],
      coverage: qidReceipt.coverage ?? "upstream_verified_channel",
      note: qidReceipt.candidate_outcome_note
    };
  }

  // 2. If SQL/time candidate receipt was obtained (test-only positive control)
  const sqlTimeReceipt = receipts.find(
    (r) => r.status === "obtained" && r.association_method === "sql_time_candidate"
  );
  if (sqlTimeReceipt) {
    const count = sqlTimeReceipt.candidate_count ?? 0;
    // D22 hard rule: single SQL/time candidate is NEVER "confirmed", always "single_candidate"
    const status: AssociationStatus =
      count === 1 ? "single_candidate" : count > 1 ? "ambiguous" : "no_match";
    return {
      method: "sql_time_candidate",
      status,
      candidate_count: count,
      criteria: sqlTimeReceipt.criteria ?? ["sql_fingerprint", "time_window"],
      coverage: sqlTimeReceipt.coverage ?? "upstream_audit_window",
      note: sqlTimeReceipt.candidate_outcome_note
    };
  }

  // 3. Target session sequence receipt
  const sessionSeqReceipt = receipts.find(
    (r) => r.status === "obtained" && r.association_method === "target_session_sequence"
  );
  if (sessionSeqReceipt) {
    const count = sessionSeqReceipt.candidate_count ?? 0;
    const status: AssociationStatus =
      count === 1 ? "single_candidate" : count > 1 ? "ambiguous" : "no_match";
    return {
      method: "target_session_sequence",
      status,
      candidate_count: count,
      criteria: sessionSeqReceipt.criteria ?? ["session_id", "sequence_window"],
      coverage: sessionSeqReceipt.coverage ?? "session_log_window",
      note: sessionSeqReceipt.candidate_outcome_note
    };
  }

  // 4. Default production read state (no remote collector):
  if (input.databaseOperation.availability === "available" && input.databaseOperation.identifier) {
    return {
      method: "query_identifier",
      status: "no_match",
      candidate_count: 0,
      criteria: ["operation_identifier_available_locally"],
      coverage: "local_only_upstream_not_queried",
      note: "Upstream evidence has not been collected; use identifier in read-only retrieval sheet."
    };
  }

  if (input.sqlFingerprint) {
    return {
      method: "sql_time_candidate",
      status: "no_match",
      candidate_count: 0,
      criteria: ["sql_fingerprint", "lucy_request_window"],
      coverage: "local_only_upstream_not_queried",
      note: "No upstream query identifier exposed; candidate matching requires read-only upstream audit lookup."
    };
  }

  return {
    method: "none",
    status: "not_comparable",
    candidate_count: 0,
    criteria: [],
    coverage: "none",
    note: "Neither query identifier nor trusted SQL fingerprint is available for upstream association."
  };
}

/**
 * Freezes round deadline per audit row in memory so repeated detail refreshes
 * do not reset the 10-minute evidence collection round deadline (D23).
 */
const frozenRoundDeadlines = new Map<string, string>();
const MAX_FROZEN_ROUND_DEADLINES = 2000;

export function getOrFreezeRoundDeadline(
  key: string,
  persistedDeadlineAt?: string | null,
  nowMs: number = Date.now(),
  roundDeadlineMs: number = DEFAULT_FALLBACK_ROUND_DEADLINE_MS
): string {
  if (persistedDeadlineAt) return persistedDeadlineAt;
  const existing = frozenRoundDeadlines.get(key);
  if (existing) return existing;
  const computed = new Date(nowMs + roundDeadlineMs).toISOString();
  if (frozenRoundDeadlines.size >= MAX_FROZEN_ROUND_DEADLINES) {
    const firstKey = frozenRoundDeadlines.keys().next().value;
    if (firstKey !== undefined) frozenRoundDeadlines.delete(firstKey);
  }
  frozenRoundDeadlines.set(key, computed);
  return computed;
}

export function __clearFrozenRoundDeadlinesForTests(): void {
  frozenRoundDeadlines.clear();
}

/**
 * Selects F0–F3 fallback branch per REQ-0219 §2.5.8 (D23).
 * - F0: Proven local cause & database outcome (or pre-dispatch / confirmed local terminal state) — no upstream chase needed.
 * - F1: Database operation identifier is available (`query_id` or `operation_handle_reference`) — direct identifier lookup sheet.
 * - F2: No identifier, but trusted SQL fingerprint + capability path allows read-only SQL/time candidate retrieval sheet.
 * - F3: Legacy row, unknown path, or neither identifier nor comparable SQL — minimal bounded conclusion + capability verification.
 */
export function selectFallbackBranch(
  diagnostics: TimeoutDiagnosticsPayload,
  capability: UpstreamEvidenceCapabilitySnapshot
): { branch: FallbackBranch; reason: string } {
  if (diagnostics.completeness.status === "legacy") {
    return {
      branch: "F3",
      reason: "legacy_row_without_timeout_diagnostics"
    };
  }
  if (
    diagnostics.database_outcome.proven &&
    (diagnostics.database_outcome.status === "not_executed" ||
      diagnostics.database_outcome.status === "completed" ||
      diagnostics.database_outcome.status === "canceled_confirmed" ||
      diagnostics.database_outcome.status === "timed_out_confirmed")
  ) {
    return {
      branch: "F0",
      reason: `local_outcome_proven:${diagnostics.database_outcome.status}`
    };
  }
  if (
    diagnostics.database_operation.availability === "available" &&
    diagnostics.database_operation.identifier
  ) {
    return {
      branch: "F1",
      reason: `operation_identifier_available:${diagnostics.database_operation.id_kind}`
    };
  }
  if (
    diagnostics.fingerprints.sql_fingerprint &&
    capability.dispatch_target !== "unknown"
  ) {
    return {
      branch: "F2",
      reason: "no_operation_id_use_sql_time_candidate_sheet"
    };
  }
  return {
    branch: "F3",
    reason: capability.dispatch_target === "unknown"
      ? "unknown_dispatch_path_or_unverified_capability"
      : "insufficient_correlation_keys_for_upstream_lookup"
  };
}

/**
 * Builds the D21/D22/D23/O6 fallback read model attached to `timeout_diagnostics`.
 * Never mutates or overwrites `diagnostics.database_outcome`.
 */
export function buildDiagnosticFallbackModel(input: {
  diagnostics: TimeoutDiagnosticsPayload;
  auditRowKey: string;
  auditRowId?: number | string;
  traceId?: string | null;
  nowMs?: number;
  customCapabilityOverride?: Partial<UpstreamEvidenceCapabilitySnapshot> | null;
}): DiagnosticFallbackModel {
  const { diagnostics } = input;
  const capability = resolveUpstreamEvidenceCapability({
    dispatchTarget: diagnostics.dispatch_target,
    ktxVersion: diagnostics.runtime.ktx_version,
    customSnapshotOverride: input.customCapabilityOverride
  });

  const { branch, reason } = selectFallbackBranch(diagnostics, capability);
  const roundDeadlineAt = getOrFreezeRoundDeadline(
    input.auditRowKey,
    diagnostics.fallback_round_deadline_at,
    input.nowMs ?? Date.now(),
    DEFAULT_FALLBACK_ROUND_DEADLINE_MS
  );

  // O6 Scheme 1: receipts come ONLY from test-only provider when registered in tests.
  const testReceipts = testEvidenceReceiptProvider
    ? (testEvidenceReceiptProvider({
        auditRowId: input.auditRowId,
        traceId: input.traceId,
        diagnostics
      }) ?? [])
    : [];

  const receiptByChannel = new Map<EvidenceChannelName, TestControlledEvidenceReceipt>();
  for (const r of testReceipts) {
    receiptByChannel.set(r.channel, r);
  }

  const association = evaluateDiagnosticAssociation({
    databaseOperation: diagnostics.database_operation,
    sqlFingerprint: diagnostics.fingerprints.sql_fingerprint,
    receipts: testReceipts
  });

  const channelOrder: EvidenceChannelName[] = [
    "query_identifier",
    "operation_status",
    "audit_table",
    "audit_file",
    "operation_log",
    "profile"
  ];

  const evidence_tasks: EvidenceTaskItem[] = [];
  if (branch === "F1" || branch === "F2" || branch === "F3") {
    for (const ch of channelOrder) {
      const cap = capability.channels[ch];
      if (!cap || cap.availability === "not_applicable") continue;
      if (branch === "F1" && (ch === "audit_file" || ch === "profile")) continue;
      if (branch === "F2" && ch === "query_identifier") continue;
      if (branch === "F3" && ch !== "audit_table" && ch !== "audit_file") continue;

      const receipt = receiptByChannel.get(ch);
      const status: EvidenceTaskStatus = receipt
        ? receipt.status
        : cap.availability === "not_exposed"
          ? "not_observed"
          : "not_started";

      evidence_tasks.push({
        task_id: `ev_${branch.toLowerCase()}_${ch}`,
        channel: ch,
        executor: cap.executor,
        read_only_method: cap.read_only_method,
        status,
        suggested_timeout_ms: DEFAULT_FALLBACK_READ_TIMEOUT_MS,
        row_cap: DEFAULT_FALLBACK_ROW_CAP,
        note: receipt?.candidate_outcome_note
      });
    }
  }

  const firstTrigger = diagnostics.triggers[0];
  const latestCancel = diagnostics.cancel_events[diagnostics.cancel_events.length - 1];

  const known_facts: string[] = [
    `observed_error=${diagnostics.observed_error.category} (origin_layer=${diagnostics.observed_error.origin_layer})`,
    `dispatch_target=${diagnostics.dispatch_target}`,
    `database_outcome=${diagnostics.database_outcome.status} (proven=${diagnostics.database_outcome.proven})`
  ];
  if (firstTrigger) {
    known_facts.push(`first_trigger=${firstTrigger.kind} at ${firstTrigger.ts}`);
  }
  if (latestCancel) {
    known_facts.push(`latest_cancel=${latestCancel.transport}:${latestCancel.state}`);
  }
  if (diagnostics.database_operation.availability === "available" && diagnostics.database_operation.identifier) {
    known_facts.push(`database_operation=${diagnostics.database_operation.id_kind}:${diagnostics.database_operation.identifier}`);
  }

  const unresolved_questions: string[] = [];
  if (diagnostics.observed_error.origin_layer === "unknown") {
    unresolved_questions.push("Origin layer of error/timeout is not proven by local instrumentation.");
  }
  if (!diagnostics.database_outcome.proven) {
    unresolved_questions.push("Final database execution outcome is unconfirmed locally.");
  }
  if (diagnostics.database_operation.availability !== "available") {
    unresolved_questions.push(`Database operation identifier is ${diagnostics.database_operation.availability}.`);
  }
  if (capability.verification !== "verified") {
    unresolved_questions.push(`Upstream evidence capability (${capability.path_signature}) is ${capability.verification}.`);
  }

  const minimal_conclusion: MinimalFinalConclusion = {
    observed_symptom: `${diagnostics.observed_error.category}${diagnostics.observed_error.code ? ` (${diagnostics.observed_error.code})` : ""}`,
    proven_layer_and_trigger: firstTrigger
      ? `${firstTrigger.origin_layer} / ${firstTrigger.kind} (proven=${firstTrigger.proven})`
      : `${diagnostics.observed_error.origin_layer} / none_recorded`,
    cancel_and_database_outcome: `cancel=${latestCancel ? `${latestCancel.transport}:${latestCancel.state}` : "none"}; db_outcome=${diagnostics.database_outcome.status} (proven=${diagnostics.database_outcome.proven})`,
    capability_and_association: `path=${capability.path_signature} (${capability.verification}); association=${association.method}:${association.status} (candidates=${association.candidate_count})`,
    unresolved_gap: unresolved_questions.length > 0 ? unresolved_questions.join(" ") : "none",
    recommended_next_action: diagnostics.next_actions[0] ?? "collect_upstream_evidence"
  };

  return {
    branch,
    reason,
    capability_snapshot: capability,
    round_deadline_at: roundDeadlineAt,
    round_deadline_ms: DEFAULT_FALLBACK_ROUND_DEADLINE_MS,
    suggested_read_timeout_ms: DEFAULT_FALLBACK_READ_TIMEOUT_MS,
    suggested_row_cap: DEFAULT_FALLBACK_ROW_CAP,
    retry_policy: {
      primary_attempts: DEFAULT_FALLBACK_PRIMARY_ATTEMPTS,
      transient_retries: DEFAULT_FALLBACK_TRANSIENT_RETRIES
    },
    known_facts,
    unresolved_questions,
    association,
    evidence_tasks,
    minimal_conclusion
  };
}

// ---------------------------------------------------------------------------
// Next actions derivation (D20 fixed enum)
// ---------------------------------------------------------------------------

export function deriveNextActions(payload: {
  observed_error: ObservedError;
  triggers: DiagnosticTriggerEvent[];
  cancel_events: DiagnosticCancelEvent[];
  database_outcome: DatabaseOutcome;
  database_operation: DatabaseOperationRef;
  fingerprints: DiagnosticFingerprints;
  runtime: DiagnosticRuntimeSnapshot;
  completeness: DiagnosticCompleteness;
}): DiagnosticNextAction[] {
  const actions: DiagnosticNextAction[] = [];
  const push = (a: DiagnosticNextAction) => {
    if (!actions.includes(a)) actions.push(a);
  };

  const hasLucyTimer = payload.triggers.some(
    (t) =>
      t.kind === "gateway_inactivity_timeout" ||
      t.kind === "gateway_hard_deadline" ||
      t.kind === "gateway_response_gate_timeout" ||
      t.kind === "lucy_inactivity_timeout" ||
      t.kind === "lucy_hard_deadline" ||
      t.kind === "lucy_response_gate_timeout" ||
      t.kind === "hive_worker_deadline"
  );
  const hasClientDisconnect =
    payload.triggers.some((t) => t.kind === "client_close" || t.kind === "mcp_cancelled_notification") ||
    payload.cancel_events.some((c) => c.initiator === "client");

  if (hasLucyTimer) push("inspect_lucy_deadline");
  if (hasClientDisconnect) push("inspect_client_disconnect");
  if (payload.database_operation.availability === "available" && payload.database_operation.identifier) {
    push("lookup_database_operation");
  }
  if (!payload.database_outcome.proven || payload.observed_error.origin_layer === "unknown") {
    push("collect_upstream_evidence");
  }
  if (payload.fingerprints.request_fingerprint) {
    push("compare_request_fingerprint");
  }
  if (
    payload.runtime.lifecycle_phase_start !== "RUNNING" ||
    (payload.runtime.lifecycle_phase_end && payload.runtime.lifecycle_phase_end !== "RUNNING") ||
    payload.completeness.conflicts.length > 0
  ) {
    push("inspect_runtime_events");
  }
  if (actions.length === 0) {
    push("collect_upstream_evidence");
  }
  return actions;
}

// ---------------------------------------------------------------------------
// Bounded payload serialization (D18: 32 events/attempt, 8 deadlines/attempt, 32 KiB)
// ---------------------------------------------------------------------------

function enforcePayloadSizeCap(payload: TimeoutDiagnosticsPayload): {
  payload: TimeoutDiagnosticsPayload;
  json: string;
} {
  const serialize = (p: TimeoutDiagnosticsPayload) => JSON.stringify(p);
  let json = serialize(payload);
  let bytes = Buffer.byteLength(json, "utf8");
  if (bytes <= MAX_DIAGNOSTIC_PAYLOAD_BYTES) {
    payload.completeness.payload_bytes = bytes;
    json = serialize(payload);
    return { payload, json };
  }

  // Trim middle trigger/cancel events while strictly preserving:
  // - triggers[0] (first trigger)
  // - cancel_events[last] (latest cancel state)
  // - database_outcome (untouched)
  // - gap summary in completeness
  let droppedExtra = 0;
  let firstDroppedTs: string | null = payload.completeness.dropped_range?.first_ts ?? null;
  let lastDroppedTs: string | null = payload.completeness.dropped_range?.last_ts ?? null;

  const trackDrop = (ts: string) => {
    droppedExtra += 1;
    if (!firstDroppedTs || ts < firstDroppedTs) firstDroppedTs = ts;
    if (!lastDroppedTs || ts > lastDroppedTs) lastDroppedTs = ts;
  };

  while (bytes > MAX_DIAGNOSTIC_PAYLOAD_BYTES && payload.triggers.length > 2) {
    const removed = payload.triggers.splice(1, 1)[0];
    if (removed) trackDrop(removed.ts);
    json = serialize(payload);
    bytes = Buffer.byteLength(json, "utf8");
  }

  while (bytes > MAX_DIAGNOSTIC_PAYLOAD_BYTES && payload.cancel_events.length > 2) {
    const removed = payload.cancel_events.splice(0, 1)[0];
    if (removed) trackDrop(removed.ts);
    json = serialize(payload);
    bytes = Buffer.byteLength(json, "utf8");
  }

  while (bytes > MAX_DIAGNOSTIC_PAYLOAD_BYTES && payload.deadlines.length > 2) {
    payload.deadlines.pop();
    payload.completeness.dropped_deadlines += 1;
    json = serialize(payload);
    bytes = Buffer.byteLength(json, "utf8");
  }

  while (bytes > MAX_DIAGNOSTIC_PAYLOAD_BYTES && payload.attempts.length > 2) {
    payload.attempts.splice(1, 1);
    json = serialize(payload);
    bytes = Buffer.byteLength(json, "utf8");
  }

  if (droppedExtra > 0 || payload.completeness.dropped_deadlines > 0) {
    payload.completeness.truncated = true;
    payload.completeness.dropped_events += droppedExtra;
    if (firstDroppedTs && lastDroppedTs) {
      payload.completeness.dropped_range = { first_ts: firstDroppedTs, last_ts: lastDroppedTs };
    }
    if (!payload.completeness.missing_reasons.includes("payload_size_cap_32kib")) {
      payload.completeness.missing_reasons.push("payload_size_cap_32kib");
    }
  }

  json = serialize(payload);
  bytes = Buffer.byteLength(json, "utf8");
  payload.completeness.payload_bytes = bytes;
  json = serialize(payload);
  return { payload, json };
}

// ---------------------------------------------------------------------------
// TimeoutDiagnosticsRecorder (per-request hot-path collector)
// ---------------------------------------------------------------------------

export interface TimeoutDiagnosticsRecorderInit {
  toolName?: string;
  dispatchTarget?: DispatchTarget;
  lifecyclePhaseStart?: string;
  executionGeneration?: string | null;
  ktxVersion?: string | null;
  ingressMonoMs?: number;
}

export class TimeoutDiagnosticsRecorder {
  private readonly ingressMonoMs: number;
  private dispatchMonoMs: number | null = null;
  private firstByteMonoMs: number | null = null;
  private upstreamDoneMonoMs: number | null = null;

  private seq = 0;
  private dispatchTarget: DispatchTarget;
  private observedError: ObservedError = {
    category: "none",
    origin_layer: "unknown",
    raw_source: "unknown"
  };

  private readonly triggers: DiagnosticTriggerEvent[] = [];
  private readonly cancelEvents: DiagnosticCancelEvent[] = [];
  private readonly deadlines: DiagnosticDeadline[] = [];
  private readonly attempts: DiagnosticAttemptRecord[] = [];
  private readonly conflicts: DiagnosticConflict[] = [];
  private readonly missingReasons = new Set<string>();

  private readonly eventCountByAttempt = new Map<string, number>();
  private readonly deadlineCountByAttempt = new Map<string, number>();
  private droppedEvents = 0;
  private droppedDeadlines = 0;
  private droppedFirstTs: string | null = null;
  private droppedLastTs: string | null = null;

  private databaseOutcome: DatabaseOutcome = {
    status: "unknown",
    proven: false,
    evidence_source: "none"
  };

  private databaseOperation: DatabaseOperationRef = {
    id_kind: "none",
    identifier: null,
    availability: "not_observed"
  };

  private responseMismatch: ResponseMismatchInfo | null = null;
  private requestFingerprint: RequestFingerprintInfo | null = null;
  private sqlFingerprint: SqlFingerprintInfo | null = null;
  private comparisonStatus: FingerprintComparisonStatus | undefined;

  private readonly runtime: DiagnosticRuntimeSnapshot;
  private activeAttemptId: string;

  constructor(init: TimeoutDiagnosticsRecorderInit = {}) {
    this.ingressMonoMs = init.ingressMonoMs ?? performance.now();
    this.dispatchTarget = init.dispatchTarget ?? "unknown";
    this.runtime = {
      instance_id: PROCESS_INSTANCE_ID,
      boot_generation: PROCESS_BOOT_GENERATION,
      boot_time: PROCESS_BOOT_TIME,
      lucy_version: resolveLucyVersion(),
      git_sha: PROCESS_GIT_SHA,
      ktx_version: init.ktxVersion ?? null,
      execution_generation: init.executionGeneration ?? null,
      lifecycle_phase_start: init.lifecyclePhaseStart ?? "RUNNING",
      lifecycle_phase_end: null,
      scope_note: "local_process_only"
    };
    this.activeAttemptId = this.startAttempt({
      dispatchTarget: this.dispatchTarget,
      parentAttemptId: null,
      retryOf: null
    });
  }

  get currentAttemptId(): string {
    return this.activeAttemptId;
  }

  setDispatchTarget(target: DispatchTarget): void {
    this.dispatchTarget = target;
    const current = this.attempts[this.attempts.length - 1];
    if (current && current.dispatch_target === "unknown") {
      current.dispatch_target = target;
    }
  }

  setKtxVersion(version: string | null | undefined): void {
    if (version && typeof version === "string") {
      this.runtime.ktx_version = version;
    }
  }

  setExecutionGeneration(gen: string | null | undefined): void {
    if (gen !== undefined) {
      this.runtime.execution_generation = gen;
    }
  }

  setLifecyclePhaseEnd(phase: string): void {
    this.runtime.lifecycle_phase_end = phase;
  }

  startAttempt(input: {
    dispatchTarget?: DispatchTarget;
    parentAttemptId?: string | null;
    retryOf?: string | null;
  } = {}): string {
    const attemptIndex = this.attempts.length + 1;
    const attemptId = `att_${attemptIndex}_${randomUUID().slice(0, 8)}`;
    const target = input.dispatchTarget ?? this.dispatchTarget;
    if (target !== "unknown") this.dispatchTarget = target;
    this.attempts.push({
      attempt_id: attemptId,
      attempt_index: attemptIndex,
      parent_attempt_id: input.parentAttemptId ?? null,
      retry_of: input.retryOf ?? null,
      dispatch_target: target,
      started_at: new Date().toISOString()
    });
    this.activeAttemptId = attemptId;
    return attemptId;
  }

  finishAttempt(attemptId: string, outcome: string, durationMs?: number | null): void {
    const attempt = this.attempts.find((a) => a.attempt_id === attemptId);
    if (!attempt) return;
    attempt.ended_at = new Date().toISOString();
    attempt.outcome = outcome;
    if (durationMs !== undefined) {
      attempt.duration_ms = durationMs;
    }
  }

  markDispatchStart(monoMs: number = performance.now()): void {
    if (this.dispatchMonoMs === null) {
      this.dispatchMonoMs = monoMs;
    }
  }

  markFirstByte(monoMs: number = performance.now()): void {
    if (this.firstByteMonoMs === null) {
      this.firstByteMonoMs = monoMs;
    }
  }

  markUpstreamDone(monoMs: number = performance.now()): void {
    this.upstreamDoneMonoMs = monoMs;
  }

  setRequestFingerprint(toolName: string, args: unknown, opts?: { truncated?: boolean }): void {
    try {
      const next = computeRequestFingerprint(toolName, args, opts);
      if (this.requestFingerprint) {
        this.comparisonStatus = compareRequestFingerprints(this.requestFingerprint, next);
      }
      this.requestFingerprint = next;
    } catch {
      this.missingReasons.add("request_fingerprint_error");
    }
  }

  setSqlFingerprint(trustedSql: string | null | undefined): void {
    const fp = computeSqlFingerprint(trustedSql);
    if (fp) this.sqlFingerprint = fp;
  }

  setDatabaseOperation(ref: DatabaseOperationRef): void {
    this.databaseOperation = ref;
  }

  recordResponseMismatch(expectedId: string | number | null, receivedId: string | number | null, attemptId?: string): void {
    const attId = attemptId ?? this.activeAttemptId;
    this.responseMismatch = {
      detected: true,
      expected_id: expectedId,
      received_id: receivedId,
      attempt_id: attId
    };
    const attempt = this.attempts.find((a) => a.attempt_id === attId);
    if (attempt) {
      attempt.response_mismatch = {
        detected: true,
        expected_id: expectedId,
        received_id: receivedId
      };
    }
    this.recordTrigger({
      kind: "response_mismatch",
      originLayer: "ktx_upstream",
      detail: `expected=${String(expectedId)} received=${String(receivedId)}`,
      trustedDetail: true,
      proven: true,
      attemptId: attId
    });
    this.recordObservedError({
      category: "response_mismatch",
      originLayer: "ktx_upstream",
      code: "jsonrpc_id_mismatch",
      rawSource: "upstream_rpc",
      trustedMessage: `JSON-RPC response id mismatch (expected=${String(expectedId)}, received=${String(receivedId)})`
    });
  }

  recordDeadline(input: {
    name: string;
    scope: DeadlineScope;
    limitMs: number | null;
    configSource: DeadlineConfigSource;
    known: boolean;
    missingReason?: string;
    renewable: boolean;
    startedAt?: string;
    /** Ignored and forced to null if `renewable` is true unless `timerProvenDeadlineAt` is explicitly provided. */
    deadlineAt?: string | null;
    firedAt?: string | null;
    attemptId?: string;
  }): void {
    const attId = input.attemptId ?? this.activeAttemptId;
    const count = this.deadlineCountByAttempt.get(attId) ?? 0;
    if (count >= MAX_DIAGNOSTIC_DEADLINES_PER_ATTEMPT) {
      this.droppedDeadlines += 1;
      this.missingReasons.add("deadline_cap_exceeded");
      return;
    }
    this.deadlineCountByAttempt.set(attId, count + 1);

    const startedAt = input.startedAt ?? new Date().toISOString();
    let deadlineAt: string | null = null;
    if (!input.renewable) {
      if (input.deadlineAt !== undefined) {
        deadlineAt = input.deadlineAt;
      } else if (input.known && typeof input.limitMs === "number" && Number.isFinite(input.limitMs)) {
        deadlineAt = new Date(Date.parse(startedAt) + input.limitMs).toISOString();
      }
    }

    this.deadlines.push({
      attempt_id: attId,
      name: input.name,
      scope: input.scope,
      limit_ms: input.limitMs,
      config_source: input.configSource,
      known: input.known,
      ...(input.missingReason ? { missing_reason: input.missingReason } : {}),
      renewable: input.renewable,
      started_at: startedAt,
      deadline_at: deadlineAt,
      ...(input.firedAt !== undefined ? { fired_at: input.firedAt } : {})
    });
  }

  markDeadlineFired(name: string, attemptId?: string, firedAt: string = new Date().toISOString()): void {
    const attId = attemptId ?? this.activeAttemptId;
    for (let i = this.deadlines.length - 1; i >= 0; i -= 1) {
      const d = this.deadlines[i];
      if (d && d.name === name && d.attempt_id === attId) {
        d.fired_at = firedAt;
        return;
      }
    }
  }

  private canAppendTimelineEvent(attemptId: string, ts: string): boolean {
    const count = this.eventCountByAttempt.get(attemptId) ?? 0;
    if (count >= MAX_DIAGNOSTIC_TIMELINE_EVENTS_PER_ATTEMPT) {
      this.droppedEvents += 1;
      if (!this.droppedFirstTs || ts < this.droppedFirstTs) this.droppedFirstTs = ts;
      if (!this.droppedLastTs || ts > this.droppedLastTs) this.droppedLastTs = ts;
      this.missingReasons.add("timeline_event_cap_exceeded");
      return false;
    }
    this.eventCountByAttempt.set(attemptId, count + 1);
    return true;
  }

  recordTrigger(input: {
    kind: DiagnosticTriggerKind;
    originLayer: DiagnosticOriginLayer;
    detail?: string;
    trustedDetail?: boolean;
    proven: boolean;
    attemptId?: string;
    ts?: string;
  }): void {
    const attId = input.attemptId ?? this.activeAttemptId;
    const ts = input.ts ?? new Date().toISOString();
    const monoMs = Math.max(0, Math.round(performance.now() - this.ingressMonoMs));
    const event: DiagnosticTriggerEvent = {
      seq: ++this.seq,
      ts,
      mono_ms: monoMs,
      attempt_id: attId,
      kind: input.kind,
      origin_layer: input.originLayer,
      ...(input.detail !== undefined
        ? { detail: sanitizeDiagnosticText(input.detail, { trusted: input.trustedDetail }) }
        : {}),
      proven: input.proven
    };
    if (!this.canAppendTimelineEvent(attId, ts)) {
      return;
    }
    this.triggers.push(event);
  }

  recordCancelEvent(input: {
    initiator: DiagnosticCancelInitiator;
    transport: DiagnosticCancelTransport;
    state: DiagnosticCancelState;
    detail?: string;
    trustedDetail?: boolean;
    attemptId?: string;
    ts?: string;
  }): void {
    const attId = input.attemptId ?? this.activeAttemptId;
    const ts = input.ts ?? new Date().toISOString();
    const monoMs = Math.max(0, Math.round(performance.now() - this.ingressMonoMs));
    const event: DiagnosticCancelEvent = {
      seq: ++this.seq,
      ts,
      mono_ms: monoMs,
      attempt_id: attId,
      initiator: input.initiator,
      transport: input.transport,
      state: input.state,
      ...(input.detail !== undefined
        ? { detail: sanitizeDiagnosticText(input.detail, { trusted: input.trustedDetail }) }
        : {})
    };
    if (!this.canAppendTimelineEvent(attId, ts)) {
      // D18: preserve latest cancel state even when cap is exceeded
      if (this.cancelEvents.length > 0) {
        this.cancelEvents[this.cancelEvents.length - 1] = event;
      } else {
        this.cancelEvents.push(event);
      }
      return;
    }
    this.cancelEvents.push(event);
  }

  /**
   * Records the observed error. Earlier proven error is never silently overwritten
   * by a later conflicting error — conflicts are recorded in `completeness.conflicts`.
   */
  recordObservedError(input: {
    category: DiagnosticErrorCategory;
    originLayer: DiagnosticOriginLayer;
    code?: string;
    httpStatus?: number;
    rawSource: DiagnosticRawSource;
    trustedMessage?: string;
    externalMessage?: string;
  }): void {
    const messageRedacted = input.trustedMessage !== undefined
      ? sanitizeDiagnosticText(input.trustedMessage, { trusted: true })
      : input.externalMessage !== undefined
        ? redactExternalText(input.externalMessage)
        : undefined;

    const next: ObservedError = {
      category: input.category,
      origin_layer: input.originLayer,
      ...(input.code ? { code: input.code } : {}),
      ...(input.httpStatus !== undefined ? { http_status: input.httpStatus } : {}),
      ...(messageRedacted ? { message_redacted: messageRedacted } : {}),
      raw_source: input.rawSource
    };

    if (this.observedError.category === "none") {
      this.observedError = next;
      return;
    }

    // Never overwrite an earlier cause with a conflicting later cause; record conflict.
    if (
      this.observedError.category !== next.category ||
      (this.observedError.origin_layer !== "unknown" &&
        next.origin_layer !== "unknown" &&
        this.observedError.origin_layer !== next.origin_layer)
    ) {
      this.conflicts.push({
        field: "observed_error",
        earlier: `${this.observedError.category}@${this.observedError.origin_layer}`,
        later: `${next.category}@${next.origin_layer}`,
        reason: "later_error_preserved_as_conflict_without_overwriting_earlier_cause"
      });
    } else if (this.observedError.origin_layer === "unknown" && next.origin_layer !== "unknown") {
      this.observedError = next;
    }
  }

  /**
   * Updates `database_outcome`.
   * D15 guardrails:
   * - Never downgrades a proven outcome with an unproven one.
   * - If two proven outcomes conflict, keeps the earlier proven outcome and logs a conflict.
   */
  recordDatabaseOutcome(next: DatabaseOutcome): void {
    if (this.databaseOutcome.proven) {
      if (!next.proven) return;
      if (this.databaseOutcome.status !== next.status) {
        this.conflicts.push({
          field: "database_outcome",
          earlier: `${this.databaseOutcome.status}(${this.databaseOutcome.evidence_source})`,
          later: `${next.status}(${next.evidence_source})`,
          reason: "conflicting_proven_database_outcome"
        });
      }
      return;
    }
    this.databaseOutcome = next;
  }

  addMissingReason(reason: string): void {
    if (reason) this.missingReasons.add(reason);
  }

  /**
   * Finalizes and returns the bounded persisted payload + serialized JSON string.
   */
  finalize(opts?: {
    lifecyclePhaseEnd?: string;
    totalMsOverride?: number | null;
  }): { payload: TimeoutDiagnosticsPayload; json: string } {
    const nowMono = performance.now();
    if (opts?.lifecyclePhaseEnd) {
      this.runtime.lifecycle_phase_end = opts.lifecyclePhaseEnd;
    }

    const totalMs = opts?.totalMsOverride !== undefined
      ? opts.totalMsOverride
      : Math.max(0, Math.round(nowMono - this.ingressMonoMs));
    const ingressToDispatchMs = this.dispatchMonoMs !== null
      ? Math.max(0, Math.round(this.dispatchMonoMs - this.ingressMonoMs))
      : null;
    const dispatchToFirstByteMs = this.dispatchMonoMs !== null && this.firstByteMonoMs !== null
      ? Math.max(0, Math.round(this.firstByteMonoMs - this.dispatchMonoMs))
      : null;
    const upstreamRoundtripMs = this.dispatchMonoMs !== null && this.upstreamDoneMonoMs !== null
      ? Math.max(0, Math.round(this.upstreamDoneMonoMs - this.dispatchMonoMs))
      : null;

    const missing = Array.from(this.missingReasons);
    if (this.databaseOperation.availability !== "available" && this.dispatchTarget !== "local") {
      if (!missing.includes(`database_operation_${this.databaseOperation.availability}`)) {
        missing.push(`database_operation_${this.databaseOperation.availability}`);
      }
    }
    if (!this.databaseOutcome.proven) {
      if (!missing.includes("database_outcome_unproven")) {
        missing.push("database_outcome_unproven");
      }
    }

    const completeness: DiagnosticCompleteness = {
      status: missing.length === 0 && this.conflicts.length === 0 ? "complete" : "partial",
      missing_reasons: missing,
      conflicts: [...this.conflicts],
      truncated: this.droppedEvents > 0 || this.droppedDeadlines > 0,
      dropped_events: this.droppedEvents,
      dropped_deadlines: this.droppedDeadlines,
      ...(this.droppedFirstTs && this.droppedLastTs
        ? { dropped_range: { first_ts: this.droppedFirstTs, last_ts: this.droppedLastTs } }
        : {})
    };

    const fingerprints: DiagnosticFingerprints = {
      fingerprint_version: "v1",
      request_fingerprint: this.requestFingerprint,
      sql_fingerprint: this.sqlFingerprint,
      ...(this.comparisonStatus ? { comparison_status: this.comparisonStatus } : {})
    };

    const next_actions = deriveNextActions({
      observed_error: this.observedError,
      triggers: this.triggers,
      cancel_events: this.cancelEvents,
      database_outcome: this.databaseOutcome,
      database_operation: this.databaseOperation,
      fingerprints,
      runtime: this.runtime,
      completeness
    });

    const payload: TimeoutDiagnosticsPayload = {
      schema_version: TIMEOUT_DIAGNOSTICS_SCHEMA_VERSION,
      observed_error: { ...this.observedError },
      triggers: [...this.triggers],
      cancel_events: [...this.cancelEvents],
      database_outcome: { ...this.databaseOutcome },
      deadlines: [...this.deadlines],
      stage_timings: {
        total_ms: totalMs,
        total_scope: "lucy_ingress_to_terminal",
        ingress_to_dispatch_ms: ingressToDispatchMs,
        dispatch_to_first_byte_ms: dispatchToFirstByteMs,
        upstream_roundtrip_ms: upstreamRoundtripMs,
        db_compile_ms: null,
        db_compile_reason: "not_exposed",
        db_queue_ms: null,
        db_queue_reason: "not_exposed",
        db_scan_ms: null,
        db_scan_reason: "not_exposed",
        clock_basis: "local_monotonic"
      },
      attempts: this.attempts.map((a) => ({ ...a })),
      dispatch_target: this.dispatchTarget,
      database_operation: { ...this.databaseOperation },
      response_mismatch: this.responseMismatch ? { ...this.responseMismatch } : null,
      fingerprints,
      runtime: { ...this.runtime },
      completeness,
      next_actions
    };

    return enforcePayloadSizeCap(payload);
  }
}

// ---------------------------------------------------------------------------
// Read-API Hydrator & Legacy Row Builder
// ---------------------------------------------------------------------------

/**
 * Builds a structured legacy `TimeoutDiagnosticsReadModel` for pre-upgrade rows
 * where `timeout_diagnostics_json IS NULL`. Never returns empty arrays implying
 * "all ok" — marks `completeness.status = "legacy"` with explicit reason.
 */
export function buildLegacyTimeoutDiagnostics(row: {
  id?: number | string;
  traceId?: string | null;
  outcome?: string | null;
  errorDetail?: string | null;
  tool?: string | null;
  durationMs?: number | null;
  ts?: string | null;
}): TimeoutDiagnosticsReadModel {
  const errLower = (row.errorDetail ?? "").toLowerCase();
  const isTimeout = errLower.includes("timeout") || errLower.includes("deadline");
  const isCanceled = errLower.includes("cancel") || errLower.includes("client_closed");

  const category: DiagnosticErrorCategory =
    row.outcome === "ok"
      ? "none"
      : isTimeout
        ? "timeout"
        : isCanceled
          ? "canceled"
          : row.outcome === "error" || row.outcome === "denied"
            ? "other"
            : "none";

  const payload: TimeoutDiagnosticsPayload = {
    schema_version: TIMEOUT_DIAGNOSTICS_SCHEMA_VERSION,
    observed_error: {
      category,
      // D15: never infer database or canceller from legacy plain-text errorDetail
      origin_layer: "unknown",
      ...(row.errorDetail ? { message_redacted: redactExternalText(row.errorDetail) } : {}),
      raw_source: "unknown"
    },
    triggers: [],
    cancel_events: [],
    database_outcome: {
      status: row.outcome === "ok" ? "completed" : "unknown",
      proven: false,
      evidence_source: "none",
      reason: "legacy_row_before_timeout_diagnostics"
    },
    deadlines: [],
    stage_timings: {
      total_ms: typeof row.durationMs === "number" ? row.durationMs : null,
      total_scope: "lucy_ingress_to_terminal",
      ingress_to_dispatch_ms: null,
      dispatch_to_first_byte_ms: null,
      upstream_roundtrip_ms: null,
      db_compile_ms: null,
      db_compile_reason: "not_exposed",
      db_queue_ms: null,
      db_queue_reason: "not_exposed",
      db_scan_ms: null,
      db_scan_reason: "not_exposed",
      clock_basis: "local_monotonic"
    },
    attempts: [],
    dispatch_target: "unknown",
    database_operation: {
      id_kind: "none",
      identifier: null,
      availability: "not_observed",
      reason: "legacy_row_before_timeout_diagnostics"
    },
    response_mismatch: null,
    fingerprints: {
      fingerprint_version: "v1",
      request_fingerprint: null,
      sql_fingerprint: null
    },
    runtime: {
      instance_id: "legacy_unknown",
      boot_generation: "legacy_unknown",
      boot_time: row.ts ?? PROCESS_BOOT_TIME,
      lucy_version: "legacy_unknown",
      git_sha: null,
      ktx_version: null,
      execution_generation: null,
      lifecycle_phase_start: "unknown",
      lifecycle_phase_end: null,
      scope_note: "local_process_only"
    },
    completeness: {
      status: "legacy",
      missing_reasons: ["legacy_row_before_timeout_diagnostics"],
      conflicts: [],
      truncated: false,
      dropped_events: 0,
      dropped_deadlines: 0
    },
    next_actions: ["collect_upstream_evidence"]
  };

  const fallback = buildDiagnosticFallbackModel({
    diagnostics: payload,
    auditRowKey: `legacy:${String(row.id ?? row.traceId ?? row.ts ?? "unknown")}`,
    auditRowId: row.id,
    traceId: row.traceId
  });

  return {
    ...payload,
    fallback
  };
}

/**
 * Hydrates a persisted `timeout_diagnostics_json` string (or null for legacy rows)
 * into the full `TimeoutDiagnosticsReadModel` for `GET /api/admin/audit` and
 * `GET /api/admin/audit/turns/:turnId`.
 */
export function hydrateTimeoutDiagnostics(input: {
  rawJson: string | null | undefined;
  auditRowId?: number | string;
  traceId?: string | null;
  outcome?: string | null;
  errorDetail?: string | null;
  tool?: string | null;
  durationMs?: number | null;
  ts?: string | null;
  nowMs?: number;
}): TimeoutDiagnosticsReadModel {
  if (!input.rawJson) {
    return buildLegacyTimeoutDiagnostics({
      id: input.auditRowId,
      traceId: input.traceId,
      outcome: input.outcome,
      errorDetail: input.errorDetail,
      tool: input.tool,
      durationMs: input.durationMs,
      ts: input.ts
    });
  }

  try {
    const parsed = JSON.parse(input.rawJson) as TimeoutDiagnosticsPayload;
    if (!parsed || parsed.schema_version !== TIMEOUT_DIAGNOSTICS_SCHEMA_VERSION) {
      return buildLegacyTimeoutDiagnostics({
        id: input.auditRowId,
        traceId: input.traceId,
        outcome: input.outcome,
        errorDetail: input.errorDetail,
        tool: input.tool,
        durationMs: input.durationMs,
        ts: input.ts
      });
    }
    const auditRowKey = `row:${String(input.auditRowId ?? input.traceId ?? input.ts ?? "unknown")}`;
    const fallback = buildDiagnosticFallbackModel({
      diagnostics: parsed,
      auditRowKey,
      auditRowId: input.auditRowId,
      traceId: input.traceId,
      nowMs: input.nowMs
    });
    return {
      ...parsed,
      fallback
    };
  } catch {
    const legacy = buildLegacyTimeoutDiagnostics({
      id: input.auditRowId,
      traceId: input.traceId,
      outcome: input.outcome,
      errorDetail: input.errorDetail,
      tool: input.tool,
      durationMs: input.durationMs,
      ts: input.ts
    });
    legacy.completeness.status = "degraded";
    legacy.completeness.missing_reasons = ["corrupted_timeout_diagnostics_json"];
    return legacy;
  }
}
