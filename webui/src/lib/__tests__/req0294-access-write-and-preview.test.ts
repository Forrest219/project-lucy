import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, GATEWAY_TIMEOUT, apiPost } from "../apiClient";
import {
  MSG_ACCESS_WRITE_PREP_TIMEOUT,
  classifyRolesAgentWriteError,
  formatAccessWriteBusyMessage,
  isTransportUncertainError
} from "../rolesAgentAccessWrite";

describe("REQ-0294 Frontend — apiClient 504 fallback & rolesAgentAccessWrite classification", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("SC-10: non-JSON 504 HTML maps to GATEWAY_TIMEOUT (never INVALID_RESPONSE)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("<html><body>504 Gateway Time-out</body></html>", {
        status: 504,
        headers: { "content-type": "text/html" }
      })
    );
    await expect(apiPost("/api/admin/roles/r1", {})).rejects.toMatchObject({
      code: GATEWAY_TIMEOUT,
      httpStatus: 504
    });
  });

  it("SC-10: non-JSON 504 with X-Lucy-Error-Code maps to ACCESS_WRITE_PREPARATION_TIMEOUT", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("Gateway Timeout", {
        status: 504,
        headers: {
          "content-type": "text/plain",
          "x-lucy-error-code": "ACCESS_WRITE_PREPARATION_TIMEOUT",
          "retry-after": "5"
        }
      })
    );
    await expect(apiPost("/api/admin/roles/r1", {})).rejects.toMatchObject({
      code: "ACCESS_WRITE_PREPARATION_TIMEOUT",
      httpStatus: 504,
      retryAfterSeconds: 5
    });
  });

  it("SC-10: classifyRolesAgentWriteError differentiates 504 timeout, 409 busy reasons, and re-enable block", () => {
    const prepErr = new ApiError({
      code: "ACCESS_WRITE_PREPARATION_TIMEOUT",
      message: MSG_ACCESS_WRITE_PREP_TIMEOUT
    });
    expect(isTransportUncertainError(prepErr)).toBe(false);
    expect(classifyRolesAgentWriteError(prepErr)).toMatchObject({
      kind: "preparation_timeout",
      code: "ACCESS_WRITE_PREPARATION_TIMEOUT",
      userMessage: MSG_ACCESS_WRITE_PREP_TIMEOUT
    });

    const gwTimeout = new ApiError({ code: GATEWAY_TIMEOUT, message: "网关请求超时" });
    expect(isTransportUncertainError(gwTimeout)).toBe(true);
    expect(classifyRolesAgentWriteError(gwTimeout).kind).toBe("transport_uncertain");

    const reasons = [
      "lock_held",
      "connection_fence_busy",
      "admission_capacity_exhausted",
      "candidate_rebuild_exhausted"
    ] as const;
    const messages = new Set(reasons.map((reason) => formatAccessWriteBusyMessage({ reason })));
    expect(messages.size).toBe(4);
    for (const reason of reasons) {
      const classified = classifyRolesAgentWriteError(
        new ApiError({ code: "ACCESS_WRITE_BUSY", message: "busy", detail: { reason } })
      );
      expect(classified.kind).toBe("publish_busy");
      expect(classified.userMessage).toBe(formatAccessWriteBusyMessage({ reason }));
    }

    const reenableErr = new ApiError({
      code: "AGENT_REENABLE_ROW_POLICY_BLOCKED",
      message: "行级策略冲突",
      detail: { failedTables: [{ tableKey: "warehouse.fin.ledger_a", reason: "column_not_found" }] }
    });
    expect(classifyRolesAgentWriteError(reenableErr)).toMatchObject({
      kind: "agent_reenable_row_policy_blocked",
      code: "AGENT_REENABLE_ROW_POLICY_BLOCKED"
    });
  });
});
