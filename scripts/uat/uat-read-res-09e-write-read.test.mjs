import { test } from "node:test";
import assert from "node:assert/strict";
import { buildMarker, judgeRound, judgeWriteRead } from "./uat-read-res-09e-write-read.mjs";

function roundResult(over = {}) {
  return {
    round: 1,
    targetId: "uat-irre-abc",
    marker: "UAT-IRRE-abc-1",
    writeOk: true,
    writeStatus: 200,
    navError: null,
    primaryReadyMs: 800,
    pageShowsMarker: true,
    rosterShowsMarker: true,
    rosterStatus: 200,
    ...over
  };
}

test("buildMarker uses the nonce and round", () => {
  assert.equal(buildMarker("abc123", 3), "UAT-IRRE-abc123-3");
});

test("judgeRound: clean round passes; each failure axis breaks it", () => {
  assert.equal(judgeRound(roundResult()), true);
  assert.equal(judgeRound(roundResult({ writeOk: false })), false);
  assert.equal(judgeRound(roundResult({ navError: "reset" })), false);
  assert.equal(judgeRound(roundResult({ pageShowsMarker: false })), false);
  assert.equal(judgeRound(roundResult({ rosterShowsMarker: false })), false);
});

test("judgeWriteRead: 5/5 passes; any fail fails", () => {
  const allPass = judgeWriteRead(Array.from({ length: 5 }, (_, i) => roundResult({ round: i + 1 })));
  assert.equal(allPass.verdict, "PASS");
  assert.equal(allPass.passed, 5);

  const oneFail = judgeWriteRead([
    roundResult({ round: 1 }),
    roundResult({ round: 2, rosterShowsMarker: false })
  ]);
  assert.equal(oneFail.verdict, "FAIL");
  assert.equal(oneFail.passed, 1);
});
