import { describe, it, expect, afterEach } from "vitest";
import {
  TimeoutDiagnosticsRecorder,
  TIMEOUT_DIAGNOSTICS_SCHEMA_VERSION,
  MAX_DIAGNOSTIC_TIMELINE_EVENTS_PER_ATTEMPT,
  MAX_DIAGNOSTIC_DEADLINES_PER_ATTEMPT,
  MAX_DIAGNOSTIC_PAYLOAD_BYTES,
  DEFAULT_FALLBACK_ROUND_DEADLINE_MS,
  DEFAULT_FALLBACK_READ_TIMEOUT_MS,
  DEFAULT_FALLBACK_ROW_CAP,
  redactExternalText,
  makeSafeOperationHandleRef,
  computeRequestFingerprint,
  computeSqlFingerprint,
  compareRequestFingerprints,
  resolveUpstreamEvidenceCapability,
  evaluateDiagnosticAssociation,
  buildDiagnosticFallbackModel,
  buildLegacyTimeoutDiagnostics,
  hydrateTimeoutDiagnostics,
  __setTestEvidenceReceiptProviderForTests,
  __clearFrozenRoundDeadlinesForTests
} from "../proxy/timeout-diagnostics.js";
import { ACCESS_LOG_COLUMNS } from "../proxy/audit.js";
import { ATTR_WHITELIST, MAX_SPANS_PER_TRACE, MAX_ATTRS_BYTES } from "../proxy/audit-trace-span.js";

afterEach(() => {
  __setTestEvidenceReceiptProviderForTests(null);
  __clearFrozenRoundDeadlinesForTests();
});

describe("REQ-0219 v1.2 — Timeout Self-Diagnosis (D15–D20, SC-13–SC-18)", () => {
  it("SC-13: preserves four-axis separation and never infers database layer or canceller from plain-text Timeout", () => {
    const rec = new TimeoutDiagnosticsRecorder({ dispatchTarget: "ktx" });
    // Plain-text "Timeout" from unknown upstream
    rec.recordObservedError({
      category: "timeout",
      originLayer: "unknown",
      rawSource: "upstream_http",
      externalMessage: "Timeout waiting for result S1_SECRET_CELL_VALUE"
    });
    // HTTP client close never equals database cancellation confirmation
    rec.recordTrigger({
      kind: "client_close",
      originLayer: "client",
      proven: true,
      detail: "http_response_closed_before_end",
      trustedDetail: true
    });
    rec.recordCancelEvent({
      initiator: "client",
      transport: "http_close",
      state: "requested",
      detail: "http_connection_closed",
      trustedDetail: true
    });

    const { payload, json } = rec.finalize();
    expect(payload.schema_version).toBe(TIMEOUT_DIAGNOSTICS_SCHEMA_VERSION);
    expect(payload.observed_error.category).toBe("timeout");
    expect(payload.observed_error.origin_layer).toBe("unknown");
    expect(payload.database_outcome.status).toBe("unknown");
    expect(payload.database_outcome.proven).toBe(false);
    expect(payload.triggers).toHaveLength(1);
    expect(payload.cancel_events).toHaveLength(1);
    expect(payload.cancel_events[0]?.state).toBe("requested");

    // D11: external text redacted, sentinel never leaks
    expect(payload.observed_error.message_redacted).toMatch(/^\[external_text bytes=\d+ sha256=[0-9a-f]{16}\]$/);
    expect(json).not.toContain("S1_SECRET_CELL_VALUE");
  });

  it("SC-13b: never overwrites an earlier proven cause with a later conflicting event; records conflict", () => {
    const rec = new TimeoutDiagnosticsRecorder({ dispatchTarget: "ktx" });
    rec.recordObservedError({
      category: "timeout",
      originLayer: "lucy_proxy",
      code: "upstream_inactivity_timeout",
      rawSource: "local_timer",
      trustedMessage: "ktx upstream timeout after 90000ms"
    });
    rec.recordObservedError({
      category: "canceled",
      originLayer: "client",
      code: "client_closed",
      rawSource: "http_client",
      trustedMessage: "client_closed"
    });

    const { payload } = rec.finalize();
    expect(payload.observed_error.category).toBe("timeout");
    expect(payload.observed_error.origin_layer).toBe("lucy_proxy");
    expect(payload.completeness.conflicts.length).toBeGreaterThanOrEqual(1);
    expect(payload.completeness.conflicts[0]?.field).toBe("observed_error");
  });

  it("SC-14: records renewable inactivity deadline with deadline_at=null and fixed hard deadline with computed deadline_at, plus monotonic stage timings", () => {
    const rec = new TimeoutDiagnosticsRecorder({ dispatchTarget: "ktx" });
    rec.recordDeadline({
      name: "upstream_inactivity_timeout",
      scope: "socket_inactivity",
      limitMs: 90_000,
      configSource: "default",
      known: true,
      renewable: true,
      startedAt: "2026-12-10T01:00:00.000Z"
    });
    rec.recordDeadline({
      name: "upstream_hard_deadline",
      scope: "request_hard_deadline",
      limitMs: 120_000,
      configSource: "runtime_override",
      known: true,
      renewable: false,
      startedAt: "2026-12-10T01:00:00.000Z"
    });
    rec.markDeadlineFired("upstream_inactivity_timeout", undefined, "2026-12-10T01:01:30.000Z");

    const { payload } = rec.finalize({ totalMsOverride: 90_120 });
    const inactivity = payload.deadlines.find((d) => d.name === "upstream_inactivity_timeout");
    const hard = payload.deadlines.find((d) => d.name === "upstream_hard_deadline");
    expect(inactivity?.deadline_at).toBeNull();
    expect(inactivity?.fired_at).toBe("2026-12-10T01:01:30.000Z");
    expect(hard?.deadline_at).toBe("2026-12-10T01:02:00.000Z");

    expect(payload.stage_timings.total_ms).toBe(90_120);
    expect(payload.stage_timings.total_scope).toBe("lucy_ingress_to_terminal");
    expect(payload.stage_timings.clock_basis).toBe("local_monotonic");
    expect(payload.stage_timings.db_compile_ms).toBeNull();
    expect(payload.stage_timings.db_compile_reason).toBe("not_exposed");
    expect(payload.stage_timings.db_queue_ms).toBeNull();
    expect(payload.stage_timings.db_scan_ms).toBeNull();
  });

  it("SC-15: tracks attempts/retries, safe non-reusable HS2 operation handle ref, JSON-RPC mismatch, and credential-masked fingerprints", () => {
    const rec = new TimeoutDiagnosticsRecorder({ dispatchTarget: "hive_bridge" });
    const firstAttempt = rec.currentAttemptId;
    rec.finishAttempt(firstAttempt, "session_refused");
    const retryAttempt = rec.startAttempt({
      dispatchTarget: "hive_bridge",
      parentAttemptId: firstAttempt,
      retryOf: firstAttempt
    });

    const rawHandle = Buffer.from("RAW_THRIFT_SECRET_HANDLE_BYTES_12345");
    const safeRef = makeSafeOperationHandleRef(rawHandle);
    expect(safeRef).toMatch(/^hs2_op_sha256:[0-9a-f]{24}$/);
    expect(safeRef).not.toContain("RAW_THRIFT_SECRET_HANDLE_BYTES_12345");

    rec.setDatabaseOperation({
      id_kind: "operation_handle_reference",
      identifier: safeRef,
      availability: "available"
    });
    rec.recordResponseMismatch("req-100", "req-999", retryAttempt);

    const fp1 = computeRequestFingerprint("lucy_query", { metrics: ["gmv"], password: "secret-password-1" });
    const fp2 = computeRequestFingerprint("lucy_query", { password: "different-password-2", metrics: ["gmv"] });
    const fp3 = computeRequestFingerprint("lucy_query", { metrics: ["orders"] });
    expect(compareRequestFingerprints(fp1, fp2)).toBe("same_parameters");
    expect(compareRequestFingerprints(fp1, fp3)).toBe("different_parameters");
    expect(compareRequestFingerprints(fp1, null)).toBe("not_comparable");

    const sqlFp = computeSqlFingerprint("SELECT  sum(gmv)  FROM  dwd_sales");
    expect(sqlFp?.source).toBe("trusted_d8_sql");
    expect(sqlFp?.sha256).toMatch(/^[0-9a-f]{64}$/);

    rec.setRequestFingerprint("lucy_query", { metrics: ["gmv"], token: "top-secret" });
    rec.setSqlFingerprint("SELECT sum(gmv) FROM dwd_sales");

    const { payload, json } = rec.finalize();
    expect(payload.attempts).toHaveLength(2);
    expect(payload.attempts[1]?.retry_of).toBe(firstAttempt);
    expect(payload.response_mismatch?.detected).toBe(true);
    expect(payload.response_mismatch?.expected_id).toBe("req-100");
    expect(payload.response_mismatch?.received_id).toBe("req-999");
    expect(payload.database_operation.id_kind).toBe("operation_handle_reference");
    expect(json).not.toContain("top-secret");
    expect(json).not.toContain("RAW_THRIFT_SECRET_HANDLE_BYTES_12345");
  });

  it("SC-16: captures local runtime snapshot without equating timeout to service down", () => {
    const rec = new TimeoutDiagnosticsRecorder({
      dispatchTarget: "ktx",
      lifecyclePhaseStart: "RUNNING",
      ktxVersion: "1.9.2",
      executionGeneration: "gen-42"
    });
    const { payload } = rec.finalize({ lifecyclePhaseEnd: "RUNNING" });
    expect(payload.runtime.instance_id).toBeTruthy();
    expect(payload.runtime.boot_generation).toBeTruthy();
    expect(payload.runtime.lucy_version).toMatch(/^\d+\.\d+\.\d+/);
    expect(payload.runtime.ktx_version).toBe("1.9.2");
    expect(payload.runtime.execution_generation).toBe("gen-42");
    expect(payload.runtime.lifecycle_phase_start).toBe("RUNNING");
    expect(payload.runtime.lifecycle_phase_end).toBe("RUNNING");
    expect(payload.runtime.scope_note).toBe("local_process_only");
  });

  it("SC-17: enforces bounded caps (32 events/attempt, 8 deadlines/attempt, 32 KiB payload) while preserving first trigger and latest cancel state", () => {
    const rec = new TimeoutDiagnosticsRecorder({ dispatchTarget: "ktx" });
    for (let i = 0; i < MAX_DIAGNOSTIC_DEADLINES_PER_ATTEMPT + 5; i += 1) {
      rec.recordDeadline({
        name: `deadline_${i}`,
        scope: "unknown",
        limitMs: 1000 + i,
        configSource: "default",
        known: true,
        renewable: false
      });
    }
    rec.recordTrigger({
      kind: "lucy_inactivity_timeout",
      originLayer: "lucy_proxy",
      proven: true,
      detail: "first_trigger_must_survive",
      trustedDetail: true
    });
    for (let i = 0; i < MAX_DIAGNOSTIC_TIMELINE_EVENTS_PER_ATTEMPT + 15; i += 1) {
      rec.recordTrigger({
        kind: "other",
        originLayer: "unknown",
        proven: false,
        detail: `filler_event_${i}`,
        trustedDetail: true
      });
    }
    rec.recordCancelEvent({
      initiator: "client",
      transport: "http_close",
      state: "unconfirmed",
      detail: "latest_cancel_must_survive",
      trustedDetail: true
    });

    const { payload, json } = rec.finalize();
    expect(payload.deadlines.length).toBeLessThanOrEqual(MAX_DIAGNOSTIC_DEADLINES_PER_ATTEMPT);
    expect(payload.completeness.dropped_deadlines).toBe(5);
    expect(payload.completeness.truncated).toBe(true);
    expect(payload.completeness.dropped_events).toBeGreaterThan(0);
    expect(payload.triggers[0]?.detail).toBe("first_trigger_must_survive");
    expect(payload.cancel_events[payload.cancel_events.length - 1]?.detail).toBe("latest_cancel_must_survive");
    expect(Buffer.byteLength(json, "utf8")).toBeLessThanOrEqual(MAX_DIAGNOSTIC_PAYLOAD_BYTES);
  });

  it("SC-18: builds structured legacy diagnostics for pre-upgrade rows (timeout_diagnostics_json IS NULL) and keeps span caps unchanged", () => {
    const legacy = hydrateTimeoutDiagnostics({
      rawJson: null,
      auditRowId: 101,
      outcome: "error",
      errorDetail: "Timeout S2_LEGACY_SENTINEL",
      tool: "lucy_query",
      durationMs: 90_000,
      ts: "2026-11-01T00:00:00.000Z"
    });
    expect(legacy.schema_version).toBe(1);
    expect(legacy.completeness.status).toBe("legacy");
    expect(legacy.completeness.missing_reasons).toContain("legacy_row_before_timeout_diagnostics");
    expect(legacy.observed_error.origin_layer).toBe("unknown");
    expect(JSON.stringify(legacy)).not.toContain("S2_LEGACY_SENTINEL");
    expect(legacy.fallback.branch).toBe("F3");

    // Verify access_log additive column and unchanged span caps
    expect(ACCESS_LOG_COLUMNS.some(([col]) => col === "timeout_diagnostics_json")).toBe(true);
    expect(MAX_SPANS_PER_TRACE).toBe(32);
    expect(MAX_ATTRS_BYTES).toBe(1024);
    expect(ATTR_WHITELIST.upstream_call).toContain("dispatch_target");
  });
});

describe("REQ-0219 v1.3 — Upstream Evidence Capability, Association & F0–F3 Fallback (D21–D23, SC-19–SC-22, O6)", () => {
  it("SC-19: resolves versioned capability snapshots per actual dispatch path and flags needs_recheck on version change", () => {
    const ktxCap = resolveUpstreamEvidenceCapability({ dispatchTarget: "ktx", ktxVersion: "1.8.0" });
    expect(ktxCap.path_signature).toBe("KTX->mysql");
    expect(ktxCap.channels.query_identifier.availability).toBe("not_exposed");
    expect(ktxCap.needs_recheck).toBe(false);

    const hiveCap = resolveUpstreamEvidenceCapability({ dispatchTarget: "hive_bridge", driverVersion: "2.1.0" });
    expect(hiveCap.path_signature).toBe("Hive bridge->HS2");
    expect(hiveCap.channels.query_identifier.availability).toBe("available");
    expect(hiveCap.channels.operation_status.availability).toBe("available");

    const recheckCap = resolveUpstreamEvidenceCapability({
      dispatchTarget: "ktx",
      observedCapabilityVersion: "0.9.0"
    });
    expect(recheckCap.needs_recheck).toBe(true);
    expect(recheckCap.recheck_reason).toContain("capability_version_changed");

    const unknownCap = resolveUpstreamEvidenceCapability({ dispatchTarget: "unknown" });
    expect(unknownCap.verification).toBe("not_verified");
    expect(unknownCap.needs_recheck).toBe(true);
  });

  it("SC-20: keeps single SQL/time candidate as single_candidate (never confirmed) and never overwrites database_outcome", () => {
    const assocSingle = evaluateDiagnosticAssociation({
      databaseOperation: { id_kind: "none", identifier: null, availability: "not_exposed" },
      sqlFingerprint: computeSqlFingerprint("SELECT count(*) FROM orders"),
      receipts: [
        {
          channel: "audit_table",
          status: "obtained",
          association_method: "sql_time_candidate",
          candidate_count: 1,
          candidate_outcome_note: "candidate_finished_in_db"
        }
      ]
    });
    expect(assocSingle.method).toBe("sql_time_candidate");
    expect(assocSingle.status).toBe("single_candidate");
    expect(assocSingle.candidate_count).toBe(1);

    const assocAmbiguous = evaluateDiagnosticAssociation({
      databaseOperation: { id_kind: "none", identifier: null, availability: "not_exposed" },
      sqlFingerprint: computeSqlFingerprint("SELECT count(*) FROM orders"),
      receipts: [
        {
          channel: "audit_table",
          status: "obtained",
          association_method: "sql_time_candidate",
          candidate_count: 3
        }
      ]
    });
    expect(assocAmbiguous.status).toBe("ambiguous");
    expect(assocAmbiguous.candidate_count).toBe(3);
  });

  it("SC-21 & O6: freezes 10-min round deadline across refreshes, enforces 5s/100-row/1+1 bounds, and keeps production tasks not_started/not_observed", () => {
    const rec = new TimeoutDiagnosticsRecorder({ dispatchTarget: "ktx" });
    rec.setSqlFingerprint("SELECT sum(amount) FROM dwd_orders");
    rec.recordObservedError({
      category: "timeout",
      originLayer: "lucy_proxy",
      code: "upstream_inactivity_timeout",
      rawSource: "local_timer",
      trustedMessage: "timeout"
    });
    const { payload } = rec.finalize();

    const first = buildDiagnosticFallbackModel({
      diagnostics: payload,
      auditRowKey: "row:501",
      nowMs: 1_700_000_000_000
    });
    const second = buildDiagnosticFallbackModel({
      diagnostics: payload,
      auditRowKey: "row:501",
      nowMs: 1_700_000_120_000 // +2 min later refresh
    });

    expect(first.branch).toBe("F2");
    expect(first.round_deadline_ms).toBe(DEFAULT_FALLBACK_ROUND_DEADLINE_MS);
    expect(first.suggested_read_timeout_ms).toBe(DEFAULT_FALLBACK_READ_TIMEOUT_MS);
    expect(first.suggested_row_cap).toBe(DEFAULT_FALLBACK_ROW_CAP);
    expect(first.retry_policy).toEqual({ primary_attempts: 1, transient_retries: 1 });
    // Frozen deadline does NOT reset on refresh
    expect(second.round_deadline_at).toBe(first.round_deadline_at);
    // O6 production contract: no task claims `obtained` without test-only controlled injection
    expect(first.evidence_tasks.length).toBeGreaterThan(0);
    expect(first.evidence_tasks.every((t) => t.status === "not_started" || t.status === "not_observed")).toBe(true);
    // 6-item minimal conclusion
    expect(Object.keys(first.minimal_conclusion)).toHaveLength(6);
  });

  it("SC-22 & O6 positive control: test-only receipt injection allows obtained verification without overwriting original database_outcome", () => {
    const rec = new TimeoutDiagnosticsRecorder({ dispatchTarget: "ktx" });
    rec.setSqlFingerprint("SELECT sum(amount) FROM dwd_orders");
    rec.recordObservedError({
      category: "timeout",
      originLayer: "lucy_proxy",
      code: "upstream_inactivity_timeout",
      rawSource: "local_timer",
      trustedMessage: "timeout"
    });
    const { json } = rec.finalize();

    __setTestEvidenceReceiptProviderForTests(() => [
      {
        channel: "audit_table",
        status: "obtained",
        association_method: "sql_time_candidate",
        candidate_count: 1,
        candidate_outcome_note: "slow_log_shows_completed_140s"
      }
    ]);

    const readModel = hydrateTimeoutDiagnostics({
      rawJson: json,
      auditRowId: 601
    });

    // Original database_outcome MUST remain unproven/unknown
    expect(readModel.database_outcome.status).toBe("unknown");
    expect(readModel.database_outcome.proven).toBe(false);
    // Association shows single_candidate (never confirmed)
    expect(readModel.fallback.association.status).toBe("single_candidate");
    const auditTask = readModel.fallback.evidence_tasks.find((t) => t.channel === "audit_table");
    expect(auditTask?.status).toBe("obtained");
    expect(auditTask?.note).toBe("slow_log_shows_completed_140s");
  });

  it("selects F0 when local outcome is proven and F1 when database operation identifier is available", () => {
    const recF0 = new TimeoutDiagnosticsRecorder({ dispatchTarget: "ktx" });
    recF0.recordDatabaseOutcome({
      status: "not_executed",
      proven: true,
      evidence_source: "local_pre_dispatch"
    });
    const f0 = buildDiagnosticFallbackModel({ diagnostics: recF0.finalize().payload, auditRowKey: "row:f0" });
    expect(f0.branch).toBe("F0");
    expect(f0.evidence_tasks).toHaveLength(0);

    const recF1 = new TimeoutDiagnosticsRecorder({ dispatchTarget: "hive_bridge" });
    recF1.setDatabaseOperation({
      id_kind: "operation_handle_reference",
      identifier: makeSafeOperationHandleRef("op-handle-1"),
      availability: "available"
    });
    const f1 = buildDiagnosticFallbackModel({ diagnostics: recF1.finalize().payload, auditRowKey: "row:f1" });
    expect(f1.branch).toBe("F1");
    expect(f1.evidence_tasks.some((t) => t.channel === "query_identifier")).toBe(true);
  });

  it("D11 redaction helper produces exact deterministic format", () => {
    const redacted = redactExternalText("hello world");
    expect(redacted).toMatch(/^\[external_text bytes=11 sha256=[0-9a-f]{16}\]$/);
  });
});
