import { test } from "node:test";
import assert from "node:assert/strict";
import { judgeBoundaryWindow } from "./uat-read-res-10-boundary.mjs";

test("10 clean boundary window passes", () => {
  const receipts = [
    { id: "a", kind: "save", httpStatus: 200, freshVerified: true, display: { state: "fresh" } },
    { id: "b", kind: "dryRun", httpStatus: 200, freshVerified: true },
    { id: "c", kind: "preview", httpStatus: 200, freshVerified: true },
    { id: "d", kind: "revoked-read", containsRevokedContent: false },
    { id: "e", display: { state: "pending" }, hasData: false, fakeEmpty: false },
    { id: "f", httpStatus: 503, busyReason: "DISPLAY_RECONCILIATION_FAILED" },
    { id: "g", httpStatus: 200, display: { state: "stale", prolonged: true } },
    { id: "h", kind: "cross-identity", expectedIdentity: "user-a", observedIdentity: "user-a" }
  ];
  const result = judgeBoundaryWindow({ receipts });
  assert.equal(result.verdict, "PASS");
  assert.deepEqual(result.issues, []);
});

test("10-A: write paths must not consume stale/pending views or skip fresh verification", () => {
  const result = judgeBoundaryWindow({
    receipts: [
      { id: "a", kind: "save", httpStatus: 200, display: { state: "stale" } },
      { id: "b", kind: "preview", httpStatus: 200, freshVerified: false }
    ]
  });
  assert.ok(result.issues.some((i) => i.code === "write_used_degraded_view"));
  assert.ok(result.issues.some((i) => i.code === "write_not_fresh_verified"));
});

test("10-B/H: revoked content must not leak; 10-C pending must not carry data", () => {
  const result = judgeBoundaryWindow({
    receipts: [
      { id: "a", kind: "revoked-read", containsRevokedContent: true },
      { id: "b", display: { state: "pending" }, hasData: true },
      { id: "c", display: { state: "pending" }, fakeEmpty: true }
    ]
  });
  assert.ok(result.issues.some((i) => i.code === "revoked_content_leaked"));
  assert.ok(result.issues.some((i) => i.code === "pending_has_data"));
  assert.ok(result.issues.some((i) => i.code === "pending_fake_empty"));
});

test("10-D/J: C-class 503 needs a stable reason; 10-I prolonged must stay 200", () => {
  const result = judgeBoundaryWindow({
    receipts: [
      { id: "a", httpStatus: 503, busyReason: "mystery" },
      { id: "b", httpStatus: 503, busyReason: "ACCESS_RECOVERY_REQUIRED" },
      { id: "c", httpStatus: 500, display: { state: "stale", prolonged: true } }
    ]
  });
  assert.ok(result.issues.some((i) => i.code === "c_class_missing_stable_reason" && i.id === "a"));
  assert.ok(!result.issues.some((i) => i.code === "c_class_missing_stable_reason" && i.id === "b"));
  assert.ok(result.issues.some((i) => i.code === "prolonged_not_200"));
});

test("10-F: cross-identity views must not mix", () => {
  const result = judgeBoundaryWindow({
    receipts: [{ id: "a", kind: "cross-identity", expectedIdentity: "user-a", observedIdentity: "user-b" }]
  });
  assert.ok(result.issues.some((i) => i.code === "cross_identity_view_leak"));
});
