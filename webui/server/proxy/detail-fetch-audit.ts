/** Classify a detail receipt by its business outcome, not by JSON-RPC transport success. */
export function detailFetchAudit(result: unknown): {
  outcome: "ok" | "error" | "denied";
  decisionReason: string;
  failureDimension?: "权限拒绝";
  responseRowCount?: number;
} {
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    return { outcome: "error", decisionReason: "detail_fetch_invalid_response" };
  }
  const envelope = result as Record<string, unknown>;
  if (envelope.isError === true) {
    return { outcome: "error", decisionReason: "detail_fetch_request_failed" };
  }
  const value = envelope.structuredContent;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { outcome: "error", decisionReason: "detail_fetch_invalid_response" };
  }
  const receipt = value as Record<string, unknown>;
  if (receipt.status === "incomplete") {
    if (receipt.incompleteReason === "authorization_changed") {
      return { outcome: "denied", decisionReason: "detail_fetch_authorization_changed", failureDimension: "权限拒绝", responseRowCount: 0 };
    }
    if (receipt.incompleteReason === "cancelled") {
      return { outcome: "ok", decisionReason: "cancelled", responseRowCount: 0 };
    }
    const allowedReasons = new Set(["unsupported", "view_changed", "expired", "row_too_wide", "budget"]);
    const reason = typeof receipt.incompleteReason === "string" && allowedReasons.has(receipt.incompleteReason)
      ? receipt.incompleteReason : "unknown";
    return { outcome: "error", decisionReason: `detail_fetch_${reason}`, responseRowCount: 0 };
  }
  if ((receipt.status === "complete" || receipt.status === "in_progress") && Array.isArray(receipt.rows)) {
    return { outcome: "ok", decisionReason: "allowed", responseRowCount: receipt.rows.length };
  }
  return { outcome: "error", decisionReason: "detail_fetch_invalid_response" };
}
