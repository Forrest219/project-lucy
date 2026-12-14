/**
 * REQ-0270 · public unavailable RPC builder + recovery merge with existing post-processors.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildRawDetailUnavailableRpc,
  unknownDetailExecutionAfterUpstreamSent
} from "./raw-detail-unavailable-rpc.js";
import {
  assertPublicBodyHasNoDetailExecution,
  detailExecutionContainsSensitive,
  unknownDetailExecution
} from "./detail-execution-diagnostics.js";
import {
  recoveryForUpstreamResponse,
  withRecovery
} from "./detail-recovery.js";

describe("REQ-0270 raw detail unavailable RPC", () => {
  it("builds a host-readable body with recovery and audit-only detailExecution", () => {
    const { body, recovery, argsSummaryPatch } = buildRawDetailUnavailableRpc({
      requestId: "req-1",
      traceId: "trace_wire_1",
      detailExecution: {
        stage: "read",
        cause: "deadline",
        dispatch: { upstreamRequest: "sent", directRead: "unconfirmed" },
        elapsedMs: 12000
      }
    });
    expect(assertPublicBodyHasNoDetailExecution(body)).toBe(true);
    const parsed = JSON.parse(body) as {
      result: {
        isError: true;
        content: [{ type: "text"; text: string }];
        data: {
          reason: string;
          recovery: {
            owner: string;
            action: string;
            phase: string;
            executionStatus: string;
            traceId: string;
            hint: string;
          };
        };
      };
    };
    expect(parsed.result.isError).toBe(true);
    expect(parsed.result.data.reason).toBe("raw_detail_execution_unavailable");
    expect(parsed.result.content[0].text).toBe("本次明细未完成，请将追踪 ID trace_wire_1 交给运维人员。");
    expect(parsed.result.data.recovery).toEqual({
      owner: "operations",
      action: "retry_same_request",
      phase: "executing",
      executionStatus: "unknown",
      traceId: "trace_wire_1",
      hint: "本次明细未完成，请将追踪 ID trace_wire_1 交给运维人员。"
    });
    expect(recovery).toEqual(parsed.result.data.recovery);
    expect(Object.keys(parsed.result.data).sort()).toEqual(["reason", "recovery"]);
    expect(argsSummaryPatch.detailExecution).toEqual({
      stage: "read",
      cause: "deadline",
      elapsedMs: 12000,
      dispatch: { upstreamRequest: "sent", directRead: "unconfirmed" }
    });
    expect(detailExecutionContainsSensitive(argsSummaryPatch.detailExecution)).toBe(false);
  });

  it("keeps EX recovery when the existing upstream recovery post-processor runs", () => {
    const { body } = buildRawDetailUnavailableRpc({
      requestId: 7,
      traceId: "trace_merge_1",
      detailExecution: {
        stage: "config",
        cause: "file_ref_missing",
        dispatch: { upstreamRequest: "sent", directRead: "not_sent" }
      }
    });
    const later = recoveryForUpstreamResponse({
      payload: JSON.parse(body),
      upstreamStatus: 200,
      notExecuted: false,
      traceId: "trace_should_not_win"
    });
    expect(later).toBeDefined();
    const merged = withRecovery(body, later!);
    const parsed = JSON.parse(merged) as {
      result: { data: { recovery: { executionStatus: string; traceId: string; action: string } } };
    };
    expect(parsed.result.data.recovery.traceId).toBe("trace_merge_1");
    expect(parsed.result.data.recovery.executionStatus).toBe("failed");
    expect(parsed.result.data.recovery.action).toBe("handoff");
    expect(assertPublicBodyHasNoDetailExecution(merged)).toBe(true);
  });

  it("is wired into mcp-proxy readPublishedDorisDetail without forging credentials", () => {
    const source = readFileSync(
      path.join(path.dirname(fileURLToPath(import.meta.url)), "mcp-proxy.ts"),
      "utf8"
    );
    expect(source).toContain('from "./raw-detail-unavailable-rpc.js"');
    expect(source).toContain("buildRawDetailUnavailableRpc");
    expect(source).toContain("unknownDetailExecutionAfterUpstreamSent");
    expect(source).toContain("upstreamDispatch: \"sent\"");
    expect(source).toContain("traceId: input.traceId");
    expect(source).toContain("argsSummaryPatch");
    // Must not invent a direct-read send credential at the proxy boundary.
    expect(source).not.toMatch(/markDirect\(\s*[\"']sent[\"']\s*\)/);
    const fnStart = source.indexOf("async function readPublishedDorisDetail");
    const fnEnd = source.indexOf("async function writeLucySemanticResponse", fnStart);
    expect(fnStart).toBeGreaterThan(0);
    expect(fnEnd).toBeGreaterThan(fnStart);
    const region = source.slice(fnStart, fnEnd);
    expect(region).toContain("buildRawDetailUnavailableRpc");
    expect(region).toContain("unknownDetailExecutionAfterUpstreamSent");
    expect(region).toContain("upstreamDispatch: \"sent\"");
    expect(region).toContain("argsSummaryPatch");
    expect(region).toContain("traceId: input.traceId");
    // Missing/thrown paths must not forge directRead not_sent at this boundary.
    expect(region).not.toMatch(/directRead:\s*[\"']not_sent[\"']/);
    expect(region.match(/unknownDetailExecutionAfterUpstreamSent\(\)/g)?.length).toBe(2);
  });

  it("unknownDetailExecutionAfterUpstreamSent keeps upstream sent and refuses forged not_sent", () => {
    const fallback = unknownDetailExecutionAfterUpstreamSent();
    expect(fallback).toEqual({
      stage: "unknown",
      cause: "unknown",
      dispatch: { upstreamRequest: "sent", directRead: "unconfirmed" }
    });
    // Baseline unknown still defaults to not_sent; this helper must not reuse that claim.
    expect(unknownDetailExecution().dispatch).toEqual({
      upstreamRequest: "not_sent",
      directRead: "not_sent"
    });

    const { body, recovery, argsSummaryPatch } = buildRawDetailUnavailableRpc({
      requestId: "req-unknown-fallback",
      traceId: "trace_unknown_fallback",
      detailExecution: fallback
    });
    expect(assertPublicBodyHasNoDetailExecution(body)).toBe(true);
    const parsed = JSON.parse(body) as {
      result: {
        isError: true;
        content: [{ type: "text"; text: string }];
        data: {
          reason: string;
          recovery: {
            owner: string;
            action: string;
            phase: string;
            executionStatus: string;
            traceId: string;
            hint: string;
          };
        };
      };
    };
    expect(parsed.result.data.reason).toBe("raw_detail_execution_unavailable");
    expect(parsed.result.data.recovery).toEqual({
      owner: "operations",
      action: "retry_same_request",
      phase: "executing",
      executionStatus: "unknown",
      traceId: "trace_unknown_fallback",
      hint: "本次明细未完成，请将追踪 ID trace_unknown_fallback 交给运维人员。"
    });
    expect(recovery).toEqual(parsed.result.data.recovery);
    expect(Object.keys(parsed.result.data).sort()).toEqual(["reason", "recovery"]);
    expect(argsSummaryPatch.detailExecution).toEqual(fallback);
    expect(detailExecutionContainsSensitive(argsSummaryPatch.detailExecution)).toBe(false);
    expect(JSON.stringify(parsed)).not.toMatch(/detailExecution|stage|cause|directRead|SQL|password/i);
  });

  it("projects failed / unknown / not_executed from dispatch without forging sent", () => {
    const notExecuted = buildRawDetailUnavailableRpc({
      requestId: "a",
      traceId: "t_ne",
      detailExecution: {
        stage: "view",
        cause: "lease_revoked",
        dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" }
      }
    });
    expect(notExecuted.recovery?.executionStatus).toBe("not_executed");

    const failed = buildRawDetailUnavailableRpc({
      requestId: "b",
      traceId: "t_fail",
      detailExecution: {
        stage: "read",
        cause: "driver_error",
        dispatch: { upstreamRequest: "sent", directRead: "sent" }
      }
    });
    expect(failed.recovery?.executionStatus).toBe("failed");

    const unknown = buildRawDetailUnavailableRpc({
      requestId: "c",
      traceId: "t_unk",
      detailExecution: {
        stage: "read",
        cause: "deadline",
        dispatch: { upstreamRequest: "sent", directRead: "unconfirmed" }
      }
    });
    expect(unknown.recovery?.executionStatus).toBe("unknown");
  });
});
