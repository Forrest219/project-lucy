import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyReceipt, parseHoldKinds } from "./uat-read-res-09-matrix.mjs";

const REGISTERED = new Set(["write_pending", "warming_up"]);

function receipt(over = {}) {
  return {
    id: "r1-X0-001-api-1",
    logicalId: "r1-X0-001-api-1",
    attempt: 1,
    step: "X0-001:/api/project",
    syncPoint: null,
    agentId: "uat-runner-browser",
    role: "lucy_admin",
    connection: "/",
    sentMs: 0,
    clientDoneMs: 100,
    httpStatus: 200,
    headers: {},
    expected: { allow: true },
    ...over
  };
}

test("parseHoldKinds accepts build/metadata/digest and rejects unknown", () => {
  assert.deepEqual(parseHoldKinds("build,metadata,digest"), ["build", "metadata", "digest"]);
  assert.deepEqual(parseHoldKinds(" build , "), ["build"]);
  assert.throws(() => parseHoldKinds("build,unknown"), /unknown hold kind/);
});

test("09-B: stale 200 with age/generation is allowed and records display state", () => {
  const issues = classifyReceipt(
    receipt({ display: { state: "stale", ageMs: 1_200, generation: "7" } }),
    REGISTERED,
    { allowDegraded: true }
  );
  assert.ok(issues.some((i) => i.code === "display_stale"));
  assert.ok(!issues.some((i) => i.code === "degraded_missing_evidence"));
});

test("09-B: pending 200 needs pendingMs when age/generation absent", () => {
  const missing = classifyReceipt(
    receipt({ display: { state: "pending" } }),
    REGISTERED,
    { allowDegraded: true }
  );
  assert.ok(missing.some((i) => i.code === "degraded_missing_evidence"));

  const ok = classifyReceipt(
    receipt({ display: { state: "pending", pendingMs: 400 } }),
    REGISTERED,
    { allowDegraded: true }
  );
  assert.ok(!ok.some((i) => i.code === "degraded_missing_evidence"));
});

test("09-B: A-class and unregistered 503 still fail", () => {
  const aClass = classifyReceipt(
    receipt({ httpStatus: 503, busyReason: "build_wait_timeout" }),
    REGISTERED,
    { allowDegraded: true }
  );
  assert.ok(aClass.some((i) => i.code === "classA_503"));

  const unregistered = classifyReceipt(
    receipt({ httpStatus: 503, busyReason: "mystery" }),
    REGISTERED,
    { allowDegraded: true }
  );
  assert.ok(unregistered.some((i) => i.code === "unregistered_503"));
});

test("09-A: stale is recorded but not auto-failed; 09-B evidence gate is opt-in", () => {
  const stale = receipt({ display: { state: "stale", ageMs: 100 } });
  const asA = classifyReceipt(stale, REGISTERED);
  assert.ok(asA.some((i) => i.code === "display_stale"));
  assert.ok(!asA.some((i) => i.code === "degraded_missing_evidence"));

  const missingEvidence = classifyReceipt(
    receipt({ display: { state: "stale" } }),
    REGISTERED,
    { allowDegraded: true }
  );
  assert.ok(missingEvidence.some((i) => i.code === "degraded_missing_evidence"));
});

test("09-B: fresh 200 has no degraded evidence issue", () => {
  const issues = classifyReceipt(
    receipt({ display: { state: "fresh", ageMs: 0 } }),
    REGISTERED,
    { allowDegraded: true }
  );
  assert.ok(!issues.some((i) => i.code === "degraded_missing_evidence"));
});
