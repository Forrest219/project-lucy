import { describe, expect, it } from "vitest";
import {
  recoveryForDispatchFailure,
  recoveryForPlanningDenial,
  recoveryForUpstreamResponse,
  withRecovery,
  withRecoveryOptions
} from "../proxy/detail-recovery.js";

const traceId = "trace-0236";

describe("REQ-0236 recovery projection", () => {
  it.each([
    "no_grain",
    "row_identity_unproven",
    "definition_invalid",
    "definition_or_generation_unavailable"
  ])("maps %s to a governance handoff before execution", (detailReason) => {
    expect(recoveryForPlanningDenial({
      detailReason,
      denyReason: "field_exposure_unavailable",
      traceId
    })).toEqual({
      owner: "governance",
      action: "handoff",
      phase: "planning",
      executionStatus: "not_executed",
      traceId
    });
  });

  it("omits recovery on authorization denials", () => {
    expect(recoveryForPlanningDenial({
      detailReason: "grain_not_exposed",
      denyReason: "field_not_exposed",
      traceId
    })).toBeUndefined();
    expect(recoveryForPlanningDenial({
      denyReason: "invalid_arguments:lucy_query:row_policy_forced_filters_invalid",
      traceId
    })).toBeUndefined();
  });

  it("asks the caller to fix an inapplicable detail input", () => {
    expect(recoveryForPlanningDenial({
      denyReason: "invalid_arguments:lucy_query:filters_op_unsupported",
      traceId
    })).toMatchObject({ owner: "asker", action: "fix_input", phase: "not_started", executionStatus: "not_executed" });
  });

  it("distinguishes an unanswered request from one that was never sent", () => {
    expect(recoveryForDispatchFailure({ requestSent: true, traceId })?.executionStatus).toBe("unknown");
    expect(recoveryForDispatchFailure({ requestSent: false, traceId })).toMatchObject({
      owner: "operations",
      action: "retry_same_request",
      phase: "not_started",
      executionStatus: "not_executed"
    });
  });

  it("keeps HTTP 504 and a truncated body unknown, and a parsed upstream error failed", () => {
    expect(recoveryForUpstreamResponse({
      payload: { jsonrpc: "2.0", error: { message: "gateway timeout" } },
      upstreamStatus: 504,
      notExecuted: false,
      traceId
    })?.executionStatus).toBe("unknown");
    expect(recoveryForUpstreamResponse({
      payload: undefined,
      upstreamStatus: 200,
      notExecuted: false,
      traceId
    })?.executionStatus).toBe("unknown");
    expect(recoveryForUpstreamResponse({
      payload: { jsonrpc: "2.0", error: { message: "connection refused" } },
      upstreamStatus: 500,
      notExecuted: false,
      traceId
    })).toMatchObject({ executionStatus: "failed", owner: "operations" });
  });

  it("does not attach recovery to a successful body or an authorization error", () => {
    const ok = { jsonrpc: "2.0", result: { content: [{ type: "text", text: "ok" }] } };
    expect(recoveryForUpstreamResponse({ payload: ok, upstreamStatus: 200, notExecuted: false, traceId })).toBeUndefined();
    const denied = { jsonrpc: "2.0", result: { isError: true, content: [{ type: "text", text: "field_not_exposed" }] } };
    expect(recoveryForUpstreamResponse({ payload: denied, upstreamStatus: 200, notExecuted: false, traceId })).toBeUndefined();
  });

  it.each([null, "legacy diagnostic", 17, ["legacy diagnostic"]])("preserves non-object data %j", (data) => {
    const body = JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "database error", data } });
    const fields = recoveryForDispatchFailure({ requestSent: true, traceId })!;
    expect(withRecovery(body, fields)).toBe(body);
  });

  it("adds recovery beside the existing detail_reason and does not copy audit stage codes", () => {
    const body = JSON.stringify({
      jsonrpc: "2.0",
      result: {
        isError: true,
        content: [{ type: "text", text: "Access denied: field_exposure_unavailable" }],
        data: { detail_reason: "definition_or_generation_unavailable", next_step: { retryable: true } }
      }
    });
    const fields = recoveryForPlanningDenial({
      detailReason: "definition_or_generation_unavailable",
      denyReason: "field_exposure_unavailable",
      traceId
    })!;
    const parsed = JSON.parse(withRecovery(body, fields)) as {
      result: { data: { detail_reason: string; next_step: { retryable: boolean }; recovery: typeof fields } };
    };
    expect(parsed.result.data.detail_reason).toBe("definition_or_generation_unavailable");
    expect(parsed.result.data.next_step.retryable).toBe(true);
    expect(parsed.result.data.recovery).toEqual(fields);
    expect(JSON.stringify(parsed.result.data.recovery)).not.toMatch(/source_unresolved|proof_not_proven|generation_mismatch|view_stale/);
  });

  it("merges an existing dialect recovery without overwriting owner/action/traceId/hint", () => {
    const existing = {
      owner: "governance",
      action: "handoff",
      phase: "executing",
      executionStatus: "failed",
      traceId: "trace-dialect",
      hint: "fixed dialect hint"
    };
    const body = JSON.stringify({
      jsonrpc: "2.0",
      result: {
        isError: true,
        content: [{ type: "text", text: "fixed dialect hint" }],
        data: { recovery: existing }
      }
    });
    const merged = withRecovery(body, {
      owner: "operations",
      action: "retry_same_request",
      phase: "executing",
      executionStatus: "unknown",
      traceId: "trace-later"
    });
    const parsed = JSON.parse(merged) as { result: { data: { recovery: typeof existing } } };
    expect(parsed.result.data.recovery).toEqual(existing);
  });

  it("mirrors dialect retryable and recovery.hint into _meta.lucy", () => {
    const body = JSON.stringify({
      jsonrpc: "2.0",
      result: { isError: true, content: [{ type: "text", text: "raw" }] }
    });
    const rewritten = withRecoveryOptions(body, {
      owner: "asker",
      action: "fix_input",
      phase: "executing",
      executionStatus: "failed",
      traceId,
      hint: "fixed starrocks hint"
    }, { retryable: true, ok: false, mirrorDialect: true });
    const parsed = JSON.parse(rewritten) as {
      result: { data: { ok: boolean; retryable: boolean; recovery: { hint: string } } };
      _meta: { lucy: { retryable: boolean; recovery: { hint: string } } };
    };
    expect(parsed.result.data.ok).toBe(false);
    expect(parsed.result.data.retryable).toBe(true);
    expect(parsed.result.data.recovery.hint).toBe("fixed starrocks hint");
    expect(parsed._meta.lucy.retryable).toBe(true);
    expect(parsed._meta.lucy.recovery.hint).toBe("fixed starrocks hint");
  });
});
