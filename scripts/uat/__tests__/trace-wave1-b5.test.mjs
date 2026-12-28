import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { checkCrossing } from "../ior-ingress-windows.mjs";
import { closeFacts, isEarlyFailure } from "../ior-admission-disconnect.mjs";
import { checkRestartBinding } from "../iqc-live-cases.mjs";

const HOUR = 3600000;
const folder = new URL("../../../docs/qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-28-trace-wave1-b5-flush/", import.meta.url);
const read = async name => JSON.parse(await readFile(new URL(name + ".json", folder), "utf8"));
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

test("B5 IOR-08 early disconnects land before admission with exactly one access row", async () => {
  const { cases } = await read("ior-on-recheck");
  const ior08 = cases.find(c => c.id === "ior08");
  assert.equal(ior08.status, "BLOCKED");
  const byName = Object.fromEntries(ior08.checks.map(c => [c.name, c]));
  for (const name of ["b2_flush_disconnect_early_failed", "b2_partial_body_flush_disconnect_early_failed"]) {
    assert.equal(byName[name].status, "PASS", name);
    assert.equal(isEarlyFailure(byName[name].detail), true, name);
    assert.equal(byName[name].detail.flushed, true, name);
    assert.equal(byName[name].detail.responded, false, name);
  }
  const control = byName.b3_admitted_disconnect_control.detail;
  assert.equal(byName.b3_admitted_disconnect_control.status, "PASS");
  assert.deepEqual(control.phases, ["received", "request_admitted", "response_failed"]);
  assert.ok(control.matchedAdmission && control.matchedRequest && control.access === 1 && control.reason === "client_closed");
  assert.equal(control.ingressKind, "tools_call");
  assert.equal(isEarlyFailure({ ...control, direct: false, reconstructed: false, detail: control.reason }), false);
  assert.equal(byName.e_sse_closed_midway_failed.status, "PASS");
  assert.deepEqual(ior08.checks.filter(c => c.status === "BLOCKED").map(c => c.name).sort(), ["f_restart_before_response_interrupted", "i_legacy_row_unknown_legacy"]);
});

test("B5 IOR-06 timing steps settle before the step window closes and keep earlier false failures on record", async () => {
  const recheck = await read("ior-on-recheck");
  const ior06 = recheck.cases.find(c => c.id === "ior06");
  assert.deepEqual(ior06.checks.filter(c => c.status !== "PASS" && c.status !== "INFO").map(c => c.name), ["buffer_overflow"]);
  for (const name of ["body_read_interrupted:exactly_one_ledger_ingress", "client_disconnect_before_response:exactly_one_ledger_ingress", "upstream_timeout:exactly_one_ledger_ingress"]) {
    assert.equal(ior06.checks.find(c => c.name === name).detail.ops, 1, name);
  }
  assert.equal(ior06.checks.find(c => c.name === "sse_at_least_3_frames_observed").detail.frames, 3);
  assert.equal(recheck.cases.find(c => c.id === "ior06").cleared, true);
  const first = await read("ior-first-on");
  assert.equal(first.cases.find(c => c.id === "ior06").checks.find(c => c.name === "body_read_interrupted:exactly_one_ledger_ingress").reason, "ledger_ingress_missing");
  const intermediate = await read("ior-on-intermediate");
  assert.equal(intermediate.cases.find(c => c.id === "ior06").checks.find(c => c.name === "upstream_timeout:exactly_one_ledger_ingress").reason, "ledger_ingress_duplicated");
  assert.equal(intermediate.cases.find(c => c.id === "ior08").checks.find(c => c.name === "e_sse_closed_midway_failed").status, "PASS");
});

test("B5 IOR-07 settles the retention window and keeps the kill and cross-hour gaps explicit", async () => {
  const { cases } = await read("ior-on");
  const byName = Object.fromEntries(cases.find(c => c.id === "ior07").checks.map(c => [c.name, c]));
  assert.equal(byName.F_backfilled_inquiry_not_counted_missing.status, "PASS");
  for (const name of ["A_all_queries_succeeded", "B_resume_catches_up", "D_delivery_unknown_no_terminal_after_settle", "G_after_backfill_delivery_unknown_no_terminal"]) {
    assert.equal(byName[name].status, "PASS", name);
  }
  assert.equal(byName.C_kill_at_handoff_stop_point.reason, "kill_not_authorized");
  assert.equal(byName.E_sse_spans_two_windows_pending_in_flight.reason, "cross_hour_wait_not_configured");
  const cross = await read("ior-on-crosshour");
  const e = cross.cases.find(c => c.id === "ior07").checks.find(c => c.name === "E_sse_spans_two_windows_pending_in_flight");
  assert.equal(e.status, "PASS");
  assert.equal(checkCrossing(e.detail), true);
});

test("B5 ATU-E observations cover every element group without page errors and pin the traceSchema separator fix", async () => {
  const observed = await read("elements-observed");
  assert.equal(observed.pageErrors, 0);
  assert.equal(observed.steps.length, 14);
  assert.ok(observed.steps.every(s => s.mcp === true));
  assert.deepEqual(observed.steps.filter(s => s.error !== undefined).map(s => s.name), ["event"]);
  assert.deepEqual([...new Set(observed.steps.flatMap(s => s.elements))].sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i + 1));
  const separator = await read("trace-schema-separator");
  assert.equal(separator.find(s => s.sep === "??").trace, false);
  assert.equal(separator.find(s => s.sep === "?").trace, true);
  const mip = await read("mip-summary");
  assert.equal(mip.mip.absolute.verdict, "PASS");
  assert.equal(mip.mip.effectiveVerdict, "SEED_ONLY");
  assert.equal(mip.sentinel.verdict, "FAIL");
});
