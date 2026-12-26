// RS-00 / RS-11. An isolated calibrated window, never a long-soak verdict.
import { checkContinuity } from "./req0310-continuity.mjs";
import { checkNegativeControls, matchesCandidate, reconcileExitWindow, scheduleDualSamples } from "./req0310-mixed.mjs";

export function admit(expected, actual) {
  return matchesCandidate(expected, actual) && actual.gitDirty === false &&
    actual.productVersion === expected.productVersion && !!expected.productVersion &&
    actual.owner === true && actual.policyHealthy === true && !!actual.policyVersion &&
    Number.isFinite(actual.clockSkewMs) && actual.clockSkewMs >= -1000 && actual.clockSkewMs <= 1000;
}

export async function collectWindow({ plan, initial, probe, readState, workload, signal, now = Date.now }) {
  const samples = scheduleDualSamples({ runId: plan.runId, seconds: plan.seconds, readState, probe, signal });
  const requests = [];
  const observe = event => requests.push({ ...event, tsMs: now() });
  const tasks = await Promise.allSettled([samples, Promise.resolve().then(() => workload(observe))]);
  if (tasks[0].status === "rejected") throw tasks[0].reason;
  const rows = tasks[0].value;
  const outside = [];
  for (const event of requests) {
    const tick = Math.floor((event.tsMs - rows[0]?.tsMs) / 1000);
    const row = rows.find(s => s.tick === tick);
    if (row) row.requests.push(event);
    else outside.push(event);
  }
  const result = checkContinuity(plan, rows);
  if (tasks[1].status === "rejected" || outside.some(event => !event.ok)) result.failures.push("workload_failed");
  if (outside.length) result.missing.push("outside_window");
  if (!initial?.heartbeat?.processRunId) result.missing.push("initial_heartbeat");
  else if (rows.some(r => r.heartbeat && r.heartbeat.processRunId !== initial.heartbeat.processRunId))
    result.failures.push("startup_generation_changed");
  if (result.failures.length) result.verdict = "FAIL";
  else if (result.missing.length) result.verdict = "BLOCKED";
  return { result, rows, outside };
}

// Replay mutated copies, never modify the original positive window or subtract
// failures. A complete, passing base is required to avoid vacuous controls.
export function replayControls(plan, rows) {
  if (plan.directOnly || rows.length < 2 || checkContinuity(plan, rows).verdict !== "PASS")
    throw Error("dual baseline required");
  const controls = [];
  function check(name, mutate, expected = "FAIL") {
    const copy = structuredClone(rows);
    mutate(copy);
    controls.push({ name, expected, actual: checkContinuity(plan, copy).verdict });
  }
  check("pid_reuse", r => { r[1].heartbeat = { ...r[1].heartbeat, processRunId: r[1].heartbeat.processRunId + "-new" }; });
  for (const status of [502, 503])
    check("gateway_" + status, r => { r[1].gateway.readyz = { status, ok: false }; });
  check("app_500", r => { r[1].direct.health = { status: 500, ok: false }; });
  check("http200_tool_error", r => {
    const request = r.flatMap(row => row.requests).find(event => event.kind === "mcp");
    Object.assign(request, { status: 200, ok: false, error: "tool_error" });
  });
  for (const error of ["timeout", "reset"])
    check(error, r => { r[1].gateway.health = { status: 0, ok: false, error }; });
  check("lost_tick", r => r.pop(), "BLOCKED");
  const fromMs = rows[0].tsMs;
  const bounds = { instanceId: plan.runId, fromMs, toMs: fromMs + 1000, cursorComplete: true, drained: true };
  const old = { instanceId: plan.runId, prevRunId: "old", exitMs: fromMs - 1 };
  const late = { instanceId: plan.runId, prevRunId: "new", exitMs: fromMs + 1 };
  for (const [name, events, expected] of [["old_duplicates", [old, old], "VERIFIED"],
    ["late_duplicates", [old, late, late], "FAIL"]]) {
    const { verdict, newUncleanExits } = reconcileExitWindow(bounds, events);
    controls.push({ name, expected, actual: verdict, newUncleanExits, expectedCount: name === "old_duplicates" ? 0 : 1 });
  }
  const event = { runId: plan.runId, caseId: "RS-11", target: "mcp", requestId: "control",
    code: "protected_blocked", generation: rows[0].heartbeat.generation, tsMs: fromMs + 1 };
  const permitted = [{ ...event, count: 1, fromMs, toMs: fromMs + 1000 }];
  for (const [name, events, expected] of [["one_denial", [event], "PASS"], ["extra_denial", [event, event], "FAIL"],
    ["foreign_id", [{ ...event, requestId: "other" }], "FAIL"]])
    controls.push({ name, expected, actual: checkNegativeControls(permitted, events) });
  return controls;
}
