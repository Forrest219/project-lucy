import assert from "node:assert/strict";
import test from "node:test";
import { checkCrossing } from "../ior-ingress-windows.mjs";
import { closeFacts, isEarlyFailure } from "../ior-admission-disconnect.mjs";
import { checkRestartBinding } from "../iqc-live-cases.mjs";

const HOUR = 3600000;
const early = () => ({ partial: false, flushed: true, responded: false, received: 1, op: "op-early", access: 1,
  phases: ["received", "response_failed"], direct: false, reconstructed: false, projection: "failed",
  reason: "client_closed_before_send", detail: "client_closed_before_send" });

test("B5 early disconnect requires exactly one access row written by the close path", () => {
  assert.equal(isEarlyFailure(early()), true);
  for (const mutate of [
    s => { s.phases = ["received", "request_admitted", "response_failed"]; },
    s => { s.phases = ["received", "interrupted"]; },
    s => { s.access = 0; },
    s => { s.access = 2; },
    s => { s.direct = true; },
    s => { s.reconstructed = true; },
    s => { s.projection = "pending"; },
    s => { s.reason = "client_closed"; },
    s => { s.detail = "client_closed"; }
  ]) {
    const sample = early();
    mutate(sample);
    assert.equal(isEarlyFailure(sample), false, mutate.toString());
  }
  assert.equal(isEarlyFailure({ partial: true, flushed: true, responded: true }), false);
});

test("B5 close facts distinguish direct writes from ledger reconstruction", () => {
  const op = "op-1";
  const facts = {
    access: { [op]: [{ direct_write: 1, reconstructed_from_ledger: 0 }] },
    ledger: { [op]: [{ phase: "received" }, { phase: "response_failed", verdict: "failed", result_summary: JSON.stringify({ reason: "client_closed_before_send" }) }] },
    sop: { [op]: { state: "failed", detail: "client_closed_before_send" } }
  };
  const direct = closeFacts(facts, op);
  assert.deepEqual([direct.phases, direct.access, direct.direct, direct.reconstructed, direct.reason, direct.projection, direct.detail],
    [["received", "response_failed"], 1, true, false, "client_closed_before_send", "failed", "client_closed_before_send"]);
  const reconstructed = closeFacts({ ...facts, access: { [op]: [{ direct_write: 0, reconstructed_from_ledger: 1 }] } }, op);
  assert.equal(reconstructed.direct, false);
  assert.equal(reconstructed.reconstructed, true);
  assert.deepEqual(closeFacts({ access: {}, ledger: {}, sop: {} }, "missing"), { op: "missing", phases: [], access: 0, direct: false, reconstructed: false, reason: undefined, projection: undefined, detail: undefined });
});

test("B5 cross-hour SSE settles only when the live in-flight entry closes after the boundary", () => {
  const receivedAt = 10 * HOUR + 59 * 60 * 1000;
  const ws = 10 * HOUR;
  const base = { op: "op-x", receivedAt, observedAt: 11 * HOUR + 2000, open: true, frames: 3,
    before: { windowStartMs: ws, state: "pending", pendingReasons: ["in_flight"], oldestLiveAtMs: receivedAt, missingKeys: [], duplicateKeys: [], noTerminalKeys: [] },
    after: { windowStartMs: ws, state: "settled", pendingReasons: [], oldestLiveAtMs: null, missingKeys: [], duplicateKeys: [], noTerminalKeys: [] },
    terminal: "response_failed", reason: "subscription_closed_before_finish", rows: 1 };
  assert.equal(checkCrossing(base), true);
  for (const mutate of [
    s => { s.open = false; }, s => { s.frames = 0; }, s => { s.observedAt = ws + HOUR - 1; }, s => { s.observedAt = ws + 2 * HOUR; },
    s => { s.before.state = "settled"; }, s => { s.before.pendingReasons = []; }, s => { s.before.oldestLiveAtMs = receivedAt - 1; },
    s => { s.after.state = "pending"; }, s => { s.after.missingKeys = ["op-x"]; }, s => { s.after.duplicateKeys = ["op-x"]; },
    s => { s.rows = 2; }, s => { s.terminal = "response_delivered"; }, s => { s.reason = "client_closed"; }
  ]) {
    const sample = structuredClone(base);
    mutate(sample);
    assert.equal(checkCrossing(sample), false, mutate.toString());
  }
});

test("B5 restart binding accepts reuse or an explicit session-not-found, never a network error", () => {
  const sid = "sess-1";
  const original = "turn-1";
  const linked = (turn, session) => ({ ok: true, status: 200, calls: [{ lucy_turn_id: turn, lucy_session_id: session }], turns: [{ turn_id: turn, prev_inquiry_id: null }] });
  const reused = checkRestartBinding({ original, sid, resumed: linked(original, sid), fresh: linked("turn-2", "sess-2"), freshSid: "sess-2" });
  assert.deepEqual(reused, { reused: true, expired: false, independent: true });
  const expired = checkRestartBinding({ original, sid, fresh: linked("turn-2", "sess-2"), freshSid: "sess-2",
    resumed: { ok: false, status: 404, calls: [{ lucy_turn_id: null }], turns: [{ turn_id: original }] } });
  assert.deepEqual(expired, { reused: false, expired: true, independent: true });
  const networkError = checkRestartBinding({ original, sid, fresh: linked("turn-2", "sess-2"), freshSid: "sess-2",
    resumed: { ok: false, status: 0, calls: [{ lucy_turn_id: null }], turns: [{ turn_id: original }] } });
  assert.deepEqual(networkError, { reused: false, expired: false, independent: true });
  const sameSession = checkRestartBinding({ original, sid, resumed: linked(original, sid), fresh: linked("turn-2", sid), freshSid: sid });
  assert.equal(sameSession.independent, false);
});
