/**
 * REQ-0270 — public MCP unavailable envelope for raw detail execution failures.
 * Builds recovery + host-visible hint in one structural projection; detailExecution
 * is attached only to args_summary for authorized audit readers.
 */

import type { InquiryFeedbackContext } from "./inquiry-feedback.js";
import {
  attachDetailExecutionToArgsSummary,
  type DetailExecutionRecord
} from "./detail-execution-diagnostics.js";
import {
  rawDetailExecutionHint,
  recoveryForRawDetailExecution,
  type DetailRecovery
} from "./detail-recovery.js";

export type RawDetailUnavailableRpc = {
  jsonrpc: "2.0";
  id: string | number;
  result: {
    isError: true;
    content: [{ type: "text"; text: string }];
    data: {
      reason: "raw_detail_execution_unavailable";
      recovery?: DetailRecovery;
    };
  };
};

/** Public MCP failure — reason + recovery only; no detailExecution on the wire. */
export function buildRawDetailUnavailableRpc(input: {
  requestId: string | number;
  traceId: string;
  detailExecution: DetailExecutionRecord;
}): {
  body: string;
  recovery?: DetailRecovery;
  failureFeedback: InquiryFeedbackContext;
  argsSummaryPatch: Record<string, unknown>;
} {
  // A lease may end on cancellation or a budget cutoff, as well as a permission change.
  const revoked = input.detailExecution.cause === "lease_revoked";
  const recovery = revoked
    ? undefined
    : recoveryForRawDetailExecution({
        detailExecution: input.detailExecution,
        traceId: input.traceId
      });
  const text = revoked
    ? "本次明细未完成，发送前校验未通过。"
    : recovery?.hint ?? rawDetailExecutionHint(input.traceId);
  const data: RawDetailUnavailableRpc["result"]["data"] = {
    reason: "raw_detail_execution_unavailable"
  };
  if (recovery) data.recovery = recovery;
  const envelope: RawDetailUnavailableRpc = {
    jsonrpc: "2.0",
    id: input.requestId,
    result: {
      isError: true,
      content: [{ type: "text", text }],
      data
    }
  };
  return {
    body: JSON.stringify(envelope),
    // Only the local reader knows why this call failed. Do not infer trust
    // from a reason supplied in an upstream JSON-RPC envelope.
    failureFeedback: {
      origin: "local",
      reason: data.reason,
      category: revoked ? "unknown" : "availability",
      traceId: input.traceId,
      recovery
    },
    recovery,
    argsSummaryPatch: attachDetailExecutionToArgsSummary({}, input.detailExecution)
  };
}

export {
  attachDetailExecutionToArgsSummary,
  recoveryForRawDetailExecution,
  rawDetailExecutionHint
};
