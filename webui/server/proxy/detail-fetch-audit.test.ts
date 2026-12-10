import { describe, expect, it } from "vitest";
import { detailFetchAudit } from "./detail-fetch-audit.js";

describe("detail fetch audit reflects the receipt", () => {
  it("records authorization failures as denied even when JSON-RPC succeeded", () => {
    expect(detailFetchAudit({ structuredContent: { status: "incomplete", incompleteReason: "authorization_changed", rows: [] } }))
      .toEqual({ outcome: "denied", decisionReason: "detail_fetch_authorization_changed", failureDimension: "权限拒绝", responseRowCount: 0 });
  });
  it.each(["unsupported", "view_changed", "expired", "row_too_wide", "budget"])("records %s without claiming success", (reason) => {
    expect(detailFetchAudit({ structuredContent: { status: "incomplete", incompleteReason: reason, rows: [] } }))
      .toMatchObject({ outcome: "error", decisionReason: `detail_fetch_${reason}` });
  });
  it("distinguishes a cancelled request and successful pages", () => {
    expect(detailFetchAudit({ structuredContent: { status: "incomplete", incompleteReason: "cancelled", rows: [] } }))
      .toMatchObject({ outcome: "ok", decisionReason: "cancelled" });
    for (const status of ["in_progress", "complete"]) {
      expect(detailFetchAudit({ structuredContent: { status, rows: [{}, {}] } }))
        .toEqual({ outcome: "ok", decisionReason: "allowed", responseRowCount: 2 });
    }
  });
  it("does not log arbitrary reason strings or treat malformed/error envelopes as success", () => {
    expect(detailFetchAudit({ structuredContent: { status: "incomplete", incompleteReason: "private", rows: [] } }).decisionReason)
      .toBe("detail_fetch_unknown");
    expect(detailFetchAudit({ isError: true }).outcome).toBe("error");
    expect(detailFetchAudit({}).outcome).toBe("error");
  });
});
