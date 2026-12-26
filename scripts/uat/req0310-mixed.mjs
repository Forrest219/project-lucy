// REQ-0310 RS-11/13. The caller owns the isolated stack, credentials,
// continuous SSE, database oracle and run manifest. No release verdict here.
import { setTimeout as delay } from "node:timers/promises";
import { questions, verifyRows } from "./req0310-q8.mjs";

export function armQuestions(arm) {
  if (!["P", "U", "R"].includes(arm)) throw new Error("unknown arm");
  const original = questions();
  if (arm !== "U") return original;
  // The synthetic fixture's order_id is unique. Group by the stable key
  // and the other non-numeric columns so the SUM preserves size and nulls.
  // This is an aggregate query only, with an independently checked row set.
  return original.map(item => {
    if (item.args.measures) return item;
    return {
      columns: ["order_id", "region", "note", "total_amount"],
      rows: item.rows.map(([id, region, amount, note]) => [id, region, note, amount]),
      args: { dimensions: ["order_id", "region", "note"].map(k => ({ field: "orders." + k })),
        filters: item.args.filters, measures: ["orders.total_amount"] }
    };
  });
}

export function assertArm(arm, state) {
  if (!["P", "U", "R"].includes(arm) || state?.connections !== 12 ||
      state?.active !== true || state?.arm !== arm) throw new Error("arm precondition");
  if (arm === "U") {
    if (state.unknown !== 11 || state.proofState !== "unavailable" ||
        state.proofReason !== "execution_gate_armed" || state.detailReadiness !== "protected_blocked" ||
        state.rebuilds !== 0) throw new Error("protection not established");
  } else if (state.proofState !== "proven" || (arm === "P" && state.rebuilds !== 0)) {
    throw new Error("invalid proven baseline");
  }
}

// The adapters provide a distinct authenticated session for each management
// lane. Their return values contain status/semantic verdict only, never a body.
export async function naturalCycle({ arm, readArm, admins, query, observe, signal,
  now = () => performance.now(), wait = (ms, s) => delay(ms, undefined, { signal: s }) }) {
  if (!Array.isArray(admins) || admins.length !== 4 ||
      new Set(admins.map(a => a.sessionId)).size !== 4 ||
      admins.some(a => !a.sessionId || typeof a.read !== "function")) throw new Error("four sessions required");
  const items = armQuestions(arm);
  assertArm(arm, await readArm());
  const start = now();
  let nextAdmin = start;
  let reads = 0, calls = 0, firstQuery;
  const adminWindows = [];
  async function adminRound() {
    const due = nextAdmin;
    nextAdmin += 60000;
    const all = await Promise.allSettled(admins.map(async (a, lane) => {
      const begin = now();
      let status = 0, ok = false;
      try {
        const result = await a.read(signal);
        status = result.status;
        ok = status === 200 && result.ok === true;
        if (!ok) throw new Error("admin response");
        reads++;
      } finally {
        const end = now();
        adminWindows.push([begin, end]);
        observe({ kind: "admin", lane, begin, end, due, status, ok });
      }
    }));
    if (all.some(r => r.status === "rejected")) throw new Error("admin failure");
  }
  const stop = new AbortController();
  const clock = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
  // Independent monotonic timetable. Never overlap an unfinished round or
  // issue catch-up reads after a missed minute. Drain an already active one.
  async function scheduleAdmins() {
    while (!clock.aborted) {
      const pause = nextAdmin - now();
      if (pause > 0) {
        try { await wait(pause, clock); }
        catch (err) { if (stop.signal.aborted) return; throw err; }
      }
      if (clock.aborted) break;
      if (now() - nextAdmin >= 1000) throw new Error("admin schedule missed");
      await adminRound();
    }
  }
  async function ask(index) {
    const begin = now();
    let status = 0, truth;
    try {
      const item = items[index];
      const res = await query({ ...item.args, limit: 1000 }, signal);
      status = res.status;
      if (status !== 200 || res.error || !res.result || res.result.isError) throw new Error("tool failure");
      truth = verifyRows(item, res.result);
      calls++;
    } finally {
      const end = now();
      firstQuery ??= [begin, end];
      observe({ kind: "mcp", position: index + 1, begin, end, status, ok: !!truth, ...truth });
    }
  }
  const running = scheduleAdmins();
  running.catch(err => stop.abort(err));
  try {
    for (const indices of [[0,1,2,3,4,5,6,7], [6,7], [6,7], [6,7]]) {
      for (const index of indices) {
        clock.throwIfAborted();
        await ask(index);
      }
      await wait(180000, clock);
      clock.throwIfAborted();
      assertArm(arm, await readArm());
    }
  } finally {
    stop.abort();
    await running;
  }
  const overlap = adminWindows.some(([a,b]) => a < firstQuery[1] && b > firstQuery[0]);
  if (!overlap || reads < 48 || calls !== 14) throw new Error("insufficient mixed load");
  return { arm, elapsedMs: now() - start, reads, calls, overlap };
}

// Six independent observations per tick, with transport failures retained.
// readState returns normalized heartbeat and exit deltas from the frozen cursor.
export async function dualSample({ runId, tick, readState, probe }) {
  const tsMs = Date.now();
  const sample = { runId, tick, tsMs, direct: {}, gateway: {}, requests: [] };
  await Promise.all([
    Promise.resolve().then(readState).then(state => {
      for (const key of ["heartbeat", "oomKills", "newUncleanExits"]) sample[key] = state[key];
    }).catch(() => { sample.stateUnavailable = true; }),
    ...["direct","gateway"].flatMap(route => ["readyz","health","livez"].map(async endpoint => {
      const start = performance.now();
      let status = 0, ok = false;
      try {
        const res = await probe(route, endpoint, AbortSignal.timeout(1800));
        status = res.status;
        if (status === 200 && /^application\/json(?:;|$)/i.test(res.headers.get("content-type") ?? "")) {
          const body = await res.json();
          ok = body?.ok === true && (endpoint !== "health" ||
            (body.data?.status === "ok" && body.data?.ktxRuntime?.ready === true));
        } else await res.body?.cancel();
      } catch { /* no retry: keep failed response */ }
      sample[route][endpoint] = { status, ok, ms: Math.round(performance.now() - start) };
    }))
  ]);
  return sample;
}

// Apply only to predeclared negative-control runs. Never subtract from
// a positive window. The caller supplies matched server request IDs.
export function checkNegativeControls(expected, actual) {
  if (!Array.isArray(expected) || !expected.length || !Array.isArray(actual)) return "BLOCKED";
  const pending = new Map();
  const key = c => JSON.stringify([c.runId, c.caseId, c.target, c.generation, c.requestId, c.code]);
  const valid = c => c && [c.runId, c.caseId, c.target, c.requestId, c.code].every(
    v => typeof v === "string" && v.trim().length > 0) && Number.isSafeInteger(c.generation) && c.generation > 0;
  for (const c of expected) {
    if (!valid(c) || pending.has(key(c)) || !Number.isSafeInteger(c.count) || c.count < 1 ||
        !Number.isSafeInteger(c.fromMs) || !Number.isSafeInteger(c.toMs) || c.fromMs > c.toMs) return "BLOCKED";
    pending.set(key(c), { ...c });
  }
  let gap = false;
  for (const event of actual) {
    if (!valid(event) || !Number.isSafeInteger(event.tsMs)) { gap = true; continue; }
    const c = pending.get(key(event));
    if (!c || event.tsMs < c.fromMs || event.tsMs > c.toMs || c.count === 0) return "FAIL";
    c.count--;
  }
  if (gap) return "BLOCKED";
  return [...pending.values()].some(c => c.count !== 0) ? "FAIL" : "PASS";
}
