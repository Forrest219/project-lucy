import test from "node:test";
import assert from "node:assert/strict";
import {
  FACE_MAP,
  validateFaceMap,
  formatDisclaimer,
  main,
} from "../b-tier-journey-ux-preflight.mjs";

test("FACE_MAP covers governance / ops / publish", () => {
  const { ok, missing } = validateFaceMap(FACE_MAP);
  assert.equal(ok, true);
  assert.deepEqual(missing, []);
  for (const face of ["governance", "ops", "publish"]) {
    assert.ok(FACE_MAP.some((r) => r.face === face), `missing face ${face}`);
  }
});

test("validateFaceMap fails when a face is dropped", () => {
  const truncated = FACE_MAP.filter((r) => r.face !== "ops");
  const { ok, missing } = validateFaceMap(truncated);
  assert.equal(ok, false);
  assert.deepEqual(missing, ["ops"]);
});

test("disclaimer forbids consumer UAT PASS claim", () => {
  const text = formatDisclaimer();
  assert.match(text, /master_gate_ok ≠ consumer_uat_pass/);
  assert.match(text, /does not claim any consumer suite UAT PASS/);
});

test("SC-03：target-10k check 非零 → preflight 转发非零", () => {
  const code = main([], {
    runTarget10kCheck: () => ({ status: 1, stdout: "FAIL mocked\n", stderr: "" }),
  });
  assert.equal(code, 1);
});

test("SC-02：target-10k check 零 → preflight 零", () => {
  const code = main([], {
    runTarget10kCheck: () => ({ status: 0, stdout: "OK mocked\n", stderr: "" }),
  });
  assert.equal(code, 0);
});
