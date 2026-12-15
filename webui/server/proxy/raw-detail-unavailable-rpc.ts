/**
 * REQ-0270 — public MCP unavailable envelope for raw detail execution failures.
 * Builds recovery + host-visible hint in one structural projection; detailExecution
 * is attached only to args_summary for authorized audit readers.
 */

import {
  attachDetailExecutionToArgsSummary,
  unknownDetailExecution,
  type DetailExecutionRecord
} from "./detail-execution-diagnostics.js";
import {
  rawDetailExecutionHint,
  recoveryForRawDetailExecution,
  type DetailRecovery
} from "./detail-recovery.js";

/**
 * Proxy boundary fallback after an observed upstream round-trip when the
 * reader did not latch detailExecution (missing record or thrown path).
 * Upstream is sent; directRead must stay unconfirmed — never forge not_sent.
 */
export function unknownDetailExecutionAfterUpstreamSent(): DetailExecutionRecord {
  return {
    ...unknownDetailExecution(),
    dispatch: { upstreamRequest: "sent", directRead: "unconfirmed" }
  };
}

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
  /** When false, omit recovery (authorization paths must not use this helper). */
  includeRecovery?: boolean;
}): { body: string; recovery?: DetailRecovery; argsSummaryPatch: Record<string, unknown> } {
  const recovery = input.includeRecovery === false
    ? undefined
    : recoveryForRawDetailExecution({
        detailExecution: input.detailExecution,
        traceId: input.traceId
      });
  const text = recovery?.hint ?? rawDetailExecutionHint(input.traceId);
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
    recovery,
    argsSummaryPatch: attachDetailExecutionToArgsSummary({}, input.detailExecution)
  };
}

export {
  attachDetailExecutionToArgsSummary,
  recoveryForRawDetailExecution,
  rawDetailExecutionHint
};
