// REQ-0310 / RS-11. Evaluate a positive window only. Negative controls and
// fault injections must have separate samples. This is not a release verdict.
export function checkContinuity(plan, samples) {
  const failures = new Set();
  const missing = new Set();
  const ids = new Set();
  const ticks = new Set();
  const count = { admin: 0, mcp: 0 };
  const positive = n => Number.isSafeInteger(n) && n > 0;
  if (![plan.seconds, plan.admin, plan.mcp].every(positive) || !plan.runId) missing.add("plan");
  const routes = plan.directOnly === true ? ["direct"] : ["direct", "gateway"];
  let baseline;
  let startMs;
  let lastMs;
  for (const sample of samples) {
    if (sample.runId !== plan.runId) { missing.add("foreign_run"); continue; }
    const { tick, heartbeat: hb, requests } = sample;
    startMs ??= sample.tsMs;
    if (!positive(sample.tsMs) || (lastMs !== undefined && lastMs >= sample.tsMs) ||
        Math.abs(sample.tsMs - startMs - tick * 1000) >= 1000) missing.add("cadence");
    lastMs = sample.tsMs;
    if (!Number.isInteger(tick) || tick < 0 || tick >= plan.seconds || ticks.has(tick)) missing.add("tick");
    ticks.add(tick);
    if (hb?.cleanExit === true) failures.add("process_stopped");
    if (!hb?.processRunId || !positive(hb.pid) || !Number.isFinite(Date.parse(hb.startedAt)) ||
        !positive(hb.generation) || !hb.batch || hb.cleanExit !== false) missing.add("heartbeat");
    else {
      const identity = JSON.stringify([hb.processRunId, hb.pid, hb.startedAt, hb.generation, hb.batch]);
      if (baseline && baseline !== identity) failures.add("generation_changed");
      baseline ??= identity;
      const age = sample.tsMs - Date.parse(hb.updatedAt);
      if (!Number.isFinite(age) || age > 10000 || age < -1000) missing.add("heartbeat_age");
    }
    for (const key of ["newUncleanExits", "oomKills"]) {
      if (positive(sample[key])) failures.add(key);
      else if (sample[key] !== 0) missing.add(key);
    }
    const check = response => {
      if (!response || !Number.isInteger(response.status) || typeof response.ok !== "boolean") missing.add("response");
      if (response?.error || response?.ok === false || (Number.isInteger(response?.status) && response.status !== 200)) {
        failures.add("request_failed");
      }
    };
    for (const route of routes) {
      for (const endpoint of ["readyz", "health", "livez"]) check(sample[route]?.[endpoint]);
    }
    if (!Array.isArray(requests)) { missing.add("requests"); continue; }
    for (const request of requests) {
      check(request);
      if (!request?.id || ids.has(request.id) || !Object.hasOwn(count, request.kind)) {
        missing.add("request_id");
        continue;
      }
      ids.add(request.id);
      count[request.kind]++;
    }
  }
  if (ticks.size !== plan.seconds) missing.add("coverage");
  for (const kind of Object.keys(count)) if (count[kind] < plan[kind]) missing.add(kind);
  return { verdict: failures.size ? "FAIL" : missing.size ? "BLOCKED" : "PASS",
    scope: plan.directOnly === true ? "direct-smoke" : "dual-path", ticks: ticks.size, count,
    failures: [...failures], missing: [...missing] };
}

// Half-open observation window. Keep equal-time events, never infer a new run from the PID.
export function selectWindow(events, { startMs, endMs, processRunId } = {}) {
  if (
    !Array.isArray(events) ||
    !Number.isSafeInteger(startMs) ||
    !Number.isSafeInteger(endMs) ||
    startMs >= endMs ||
    typeof processRunId !== "string" ||
    processRunId.trim() === ""
  ) {
    throw new Error("Invalid window, run id, or events");
  }

  const selected = [];
  let before = 0;
  let after = 0;
  let foreign = 0;

  for (const event of events) {
    if (
      event === null ||
      typeof event !== "object" ||
      Array.isArray(event) ||
      !Number.isSafeInteger(event.tsMs) ||
      typeof event.kind !== "string" ||
      event.kind.trim() === "" ||
      typeof event.processRunId !== "string" ||
      event.processRunId.trim() === ""
    ) {
      throw new Error("Invalid event");
    }

    if (event.kind === "event_loop_stall") {
      const stallMs = event.evidence?.stallMs;
      if (!Number.isSafeInteger(stallMs) || stallMs < 0) {
        throw new Error("Invalid stallMs");
      }
    }

    if (event.tsMs < startMs) before++;
    else if (event.tsMs >= endMs) after++;
    else if (event.processRunId !== processRunId) foreign++;
    else selected.push(event);
  }

  selected.sort((a, b) => a.tsMs - b.tsMs);

  return {
    before,
    after,
    foreign,
    selected,
    stallsMs: selected
      .filter((event) => event.kind === "event_loop_stall")
      .map((event) => event.evidence.stallMs),
  };
}
