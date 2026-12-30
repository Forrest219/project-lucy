/**
 * REQ-0270 · raw detail execution diagnostics (EX contract unit coverage).
 * Independent of mcp-proxy wiring; no secrets or row payloads asserted.
 */
import { describe, expect, it } from "vitest";
import {
  DetailExecutionDiagnostic,
  assertPublicBodyHasNoDetailExecution,
  assertPublicBodyHasNoOptionDiagnostics,
  attachDetailExecutionToArgsSummary,
  buildFieldExposureRejectionDetailExecution,
  causeFromConfigError,
  detailExecutionContainsSensitive,
  isDetailSyncMappedReason,
  serializeDetailExecutionForAudit,
  unknownDetailExecution
} from "./detail-execution-diagnostics.js";
import {
  recoveryForRawDetailExecution,
  rawDetailExecutionHint
} from "./detail-recovery.js";

describe("REQ-0270 detailExecution latch and allowlist", () => {
  it("latches the first cause and ignores cleanup / late overwrites", () => {
    const clock = { t: 1000, now: () => clock.t };
    const ctx = new DetailExecutionDiagnostic("trace_req0270_a", clock);
    ctx.beginStage("connect");
    clock.t = 1100;
    ctx.markDirect("sent");
    ctx.captureFirst("connect", "driver_error");
    clock.t = 1500;
    ctx.captureFirst("read", "deadline");
    ctx.captureFirst("unknown", "unknown");
    ctx.close();
    ctx.markDirect("sent");
    expect(ctx.record).toEqual({
      stage: "connect",
      cause: "driver_error",
      elapsedMs: 100,
      stageMs: 100,
      dispatch: { upstreamRequest: "not_sent", directRead: "sent" }
    });
  });

  it("does not latch a late failure after a successful close", () => {
    const ctx = new DetailExecutionDiagnostic("trace_success_then_late");
    ctx.markDirect("sent");
    ctx.close();
    expect(ctx.captureFirst("read", "driver_error")).toBeNull();
    expect(ctx.record).toBeNull();
    expect(ctx.snapshotFailure()).toBeNull();
    ctx.markUpstream("sent");
    expect(ctx.record).toBeNull();
  });

  it("maps config public errors without copying messages into the record", () => {
    expect(causeFromConfigError(new Error("Catalog password file is missing"))).toBe("file_ref_missing");
    expect(causeFromConfigError(new Error("Catalog connection configuration changed"))).toBe("config_drift");
    expect(causeFromConfigError(new Error("Catalog password must use a file reference"))).toBe("unsupported_option");
    const audit = serializeDetailExecutionForAudit({
      stage: "config",
      cause: "file_ref_missing",
      elapsedMs: 12,
      dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" },
      sql: "SELECT secret FROM t",
      path: "/Users/forrest/secret",
      stack: "Error\n    at foo",
      rows: [[1, "leak"]]
    });
    expect(audit).toEqual({
      stage: "config",
      cause: "file_ref_missing",
      elapsedMs: 12,
      dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" }
    });
    expect(Object.keys(audit).sort()).toEqual(["cause", "dispatch", "elapsedMs", "stage"]);
    expect(detailExecutionContainsSensitive(audit)).toBe(false);
  });

  it("treats absent extensions as unknown for old audit rows", () => {
    expect(serializeDetailExecutionForAudit(undefined)).toEqual(unknownDetailExecution());
    expect(attachDetailExecutionToArgsSummary({ limit: 5 }, null)).toEqual({ limit: 5 });
    expect(attachDetailExecutionToArgsSummary({}, {
      stage: "read",
      cause: "deadline",
      dispatch: { upstreamRequest: "sent", directRead: "unconfirmed" },
      elapsedMs: 12000
    }).detailExecution).toEqual({
      stage: "read",
      cause: "deadline",
      dispatch: { upstreamRequest: "sent", directRead: "unconfirmed" },
      elapsedMs: 12000
    });
  });

  it("URD-11 projects only controlled config subreasons into restricted audits", () => {
    const diag = new DetailExecutionDiagnostic("test");
    const first = diag.captureFirst("config", "config_drift", { configReason: "nullable_mismatch" });
    expect(serializeDetailExecutionForAudit(first)).toMatchObject({ configReason: "nullable_mismatch" });
    expect(serializeDetailExecutionForAudit({ ...first, configReason: "/private/raw" })).not.toHaveProperty("configReason");
    expect(serializeDetailExecutionForAudit({ ...first, stage: "read" })).not.toHaveProperty("configReason");
    expect(assertPublicBodyHasNoOptionDiagnostics(JSON.stringify({ data: { configReason: "nullable_mismatch" } }))).toBe(false);
  });

  it("REQ-0308: writes unsupportedOptionKey only for unsupported_option and normalizes unknown values", () => {
    const clock = { t: 1000, now: () => clock.t };
    const optionCtx = new DetailExecutionDiagnostic("trace_option", clock);
    const record = optionCtx.captureFirst("config", "unsupported_option", { unsupportedOptionKey: "timezone" });
    expect(record).toMatchObject({ unsupportedOptionKey: "timezone" });
    expect(Object.keys(record!).sort()).toEqual(
      ["cause", "dispatch", "elapsedMs", "stage", "stageMs", "unsupportedOptionKey"]
    );

    const unknownCtx = new DetailExecutionDiagnostic("trace_option_unknown", clock);
    expect(unknownCtx.captureFirst("config", "unsupported_option", { unsupportedOptionKey: "ssl_unknown" }))
      .toMatchObject({ unsupportedOptionKey: "unknown" });
    expect(new DetailExecutionDiagnostic("trace_option_missing", clock)
      .captureFirst("config", "unsupported_option")).toMatchObject({ unsupportedOptionKey: "unknown" });

    const otherCtx = new DetailExecutionDiagnostic("trace_option_other", clock);
    const other = otherCtx.captureFirst("view", "view_stale", { unsupportedOptionKey: "timezone" });
    expect(other).not.toHaveProperty("unsupportedOptionKey");
  });

  it("REQ-0308: projects only allowlisted option keys and drops arbitrary raw config keys", () => {
    const audit = serializeDetailExecutionForAudit({
      stage: "config",
      cause: "unsupported_option",
      dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" },
      unsupportedOptionKey: "timezone",
      rawOptionKey: "ssl_unknown",
      rawOptionValue: "mysql://db/tblu",
      host: "db.internal",
      connectionId: "fin_mysql",
      sql: "SELECT * FROM t",
      path: "/Users/forrest/secret"
    });
    expect(audit).toEqual({
      stage: "config",
      cause: "unsupported_option",
      dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" },
      unsupportedOptionKey: "timezone"
    });
    expect(Object.keys(audit).sort()).toEqual(["cause", "dispatch", "stage", "unsupportedOptionKey"]);
    expect(serializeDetailExecutionForAudit({
      stage: "config",
      cause: "unsupported_option",
      dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" },
      unsupportedOptionKey: "raw_key_name"
    })).toMatchObject({ unsupportedOptionKey: "unknown" });
    expect(serializeDetailExecutionForAudit({
      stage: "view",
      cause: "view_stale",
      dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" },
      unsupportedOptionKey: "timezone"
    })).not.toHaveProperty("unsupportedOptionKey");
  });

  it("REQ-0308: keeps sensitive checks false for controlled option enums including password (P2-3)", () => {
    const audit = serializeDetailExecutionForAudit({
      stage: "config",
      cause: "unsupported_option",
      dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" },
      unsupportedOptionKey: "password"
    });
    expect(audit).toMatchObject({ unsupportedOptionKey: "password" });
    expect(detailExecutionContainsSensitive(audit)).toBe(false);
  });

  it("REQ-0308: guards public JSON-RPC bodies against detailExecution and unsupportedOptionKey", () => {
    const clean = JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: "{}" }] } });
    expect(assertPublicBodyHasNoDetailExecution(clean)).toBe(true);
    expect(assertPublicBodyHasNoOptionDiagnostics(clean)).toBe(true);
    const withDetail = JSON.stringify({ result: { _meta: { lucy: { detailExecution: { stage: "config" } } } } });
    expect(assertPublicBodyHasNoDetailExecution(withDetail)).toBe(false);
    expect(assertPublicBodyHasNoOptionDiagnostics(withDetail)).toBe(false);
    const withKey = JSON.stringify({ result: { data: { unsupportedOptionKey: "timezone" } } });
    expect(assertPublicBodyHasNoDetailExecution(withKey)).toBe(true);
    expect(assertPublicBodyHasNoOptionDiagnostics(withKey)).toBe(false);
    expect(assertPublicBodyHasNoOptionDiagnostics("{not-json")).toBe(false);
  });
});

describe("REQ-0309 field_exposure_unavailable rejection detailExecution", () => {
  it("maps whitelisted detailReason deterministically to cause and keeps default not_sent dispatch", () => {
    const viewStale = buildFieldExposureRejectionDetailExecution({
      stage: "planning",
      detailReason: "definition_or_generation_unavailable"
    });
    expect(viewStale).toEqual({
      stage: "planning",
      cause: "view_stale",
      reason: "field_exposure_unavailable",
      detailReason: "definition_or_generation_unavailable",
      dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" }
    });

    for (const detailReason of [
      "index_not_synced",
      "recovery_pending",
      "execution_unconfirmed",
      "generation_mismatch"
    ] as const) {
      expect(buildFieldExposureRejectionDetailExecution({ stage: "view", detailReason }).cause).toBe("view_stale");
    }

    const internal = buildFieldExposureRejectionDetailExecution({
      stage: "view",
      detailReason: "detail_grain_internal_error"
    });
    expect(internal.cause).toBe("unknown");
    expect(internal.detailReason).toBe("detail_grain_internal_error");
  });

  it("omits detailReason when absent and falls back to whitelist value for invalid input", () => {
    const generic = buildFieldExposureRejectionDetailExecution({ stage: "shape" });
    expect(generic).toEqual({
      stage: "shape",
      cause: "unknown",
      reason: "field_exposure_unavailable",
      dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" }
    });
    expect("detailReason" in generic).toBe(false);

    const invalid = buildFieldExposureRejectionDetailExecution({
      stage: "shape",
      detailReason: "SELECT secret FROM t"
    });
    expect(invalid.detailReason).toBe("definition_or_generation_unavailable");
    expect(invalid.cause).toBe("view_stale");
  });

  it("accepts honest dispatch and drops non-allowlisted dispatch values", () => {
    const sent = buildFieldExposureRejectionDetailExecution({
      stage: "shape",
      dispatch: { upstreamRequest: "sent", directRead: "not_sent" }
    });
    expect(sent.dispatch).toEqual({ upstreamRequest: "sent", directRead: "not_sent" });

    const sanitized = buildFieldExposureRejectionDetailExecution({
      stage: "shape",
      dispatch: { upstreamRequest: "sql_injected" as never, directRead: "unconfirmed" }
    });
    expect(sanitized.dispatch).toEqual({ upstreamRequest: "not_sent", directRead: "unconfirmed" });
  });

  it("serializes reason and detailReason only when allowlisted and preserves unknown-key stripping", () => {
    const audit = serializeDetailExecutionForAudit({
      stage: "planning",
      cause: "view_stale",
      reason: "field_exposure_unavailable",
      detailReason: "generation_mismatch",
      dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" },
      sql: "SELECT secret FROM t"
    });
    expect(audit).toEqual({
      stage: "planning",
      cause: "view_stale",
      dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" },
      reason: "field_exposure_unavailable",
      detailReason: "generation_mismatch"
    });
    expect(detailExecutionContainsSensitive(audit)).toBe(false);

    const omitted = serializeDetailExecutionForAudit({
      stage: "shape",
      cause: "unknown",
      reason: "not_allowlisted",
      detailReason: "/Users/secret/x",
      dispatch: { upstreamRequest: "sent", directRead: "not_sent" }
    });
    expect(omitted).toEqual({
      stage: "shape",
      cause: "unknown",
      dispatch: { upstreamRequest: "sent", directRead: "not_sent" }
    });
    expect(isDetailSyncMappedReason("field_exposure_unavailable")).toBe(false);
    expect(isDetailSyncMappedReason("recovery_pending")).toBe(true);
  });
});

describe("REQ-0270 recovery projection", () => {
  const traceId = "trace_req0270_recovery";

  it("hands config and validation failures to operations without auto-retry semantics as handoff", () => {
    expect(recoveryForRawDetailExecution({
      detailExecution: {
        stage: "config",
        cause: "file_ref_missing",
        dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" }
      },
      traceId
    })).toEqual({
      owner: "operations",
      action: "handoff",
      phase: "planning",
      executionStatus: "not_executed",
      traceId,
      hint: rawDetailExecutionHint(traceId)
    });
    expect(recoveryForRawDetailExecution({
      detailExecution: {
        stage: "compile",
        cause: "compile_rejected",
        dispatch: { upstreamRequest: "sent", directRead: "not_sent" }
      },
      traceId
    })).toEqual({
      owner: "operations",
      action: "handoff",
      phase: "executing",
      executionStatus: "failed",
      traceId,
      hint: rawDetailExecutionHint(traceId)
    });
  });

  it("keeps post-dispatch timeout as executing/unknown and transient faults as retry_same_request", () => {
    expect(recoveryForRawDetailExecution({
      detailExecution: {
        stage: "read",
        cause: "deadline",
        dispatch: { upstreamRequest: "sent", directRead: "unconfirmed" }
      },
      traceId
    })).toEqual({
      owner: "operations",
      action: "retry_same_request",
      phase: "executing",
      executionStatus: "unknown",
      traceId,
      hint: rawDetailExecutionHint(traceId)
    });
    expect(recoveryForRawDetailExecution({
      detailExecution: {
        stage: "connect",
        cause: "driver_error",
        dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" }
      },
      traceId
    })).toEqual({
      owner: "operations",
      action: "retry_same_request",
      phase: "planning",
      executionStatus: "failed",
      traceId,
      hint: rawDetailExecutionHint(traceId)
    });
  });

  it("does not claim not_executed when upstream already sent and direct read never started", () => {
    expect(recoveryForRawDetailExecution({
      detailExecution: {
        stage: "route",
        cause: "route_mismatch",
        dispatch: { upstreamRequest: "sent", directRead: "not_sent" }
      },
      traceId
    })?.executionStatus).toBe("failed");
  });
});
