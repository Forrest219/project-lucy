// REQ-0310 RS-11/13. The caller owns the isolated stack, credentials,
// continuous SSE, database oracle and run manifest. No release verdict here.
import { createHash } from "node:crypto";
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
export async function dualSample({ runId, tick, readState, probe,
  now = () => performance.now(), wallNow = Date.now }) {
  const sample = { runId, tick, tsMs: wallNow(), monotonicMs: now(), direct: {}, gateway: {}, requests: [] };
  await Promise.all([
    Promise.resolve().then(readState).then(state => {
      for (const key of ["heartbeat", "oomKills", "newUncleanExits"]) sample[key] = state[key];
    }).catch(() => { sample.stateUnavailable = true; }),
    ...["direct","gateway"].flatMap(route => ["readyz","health","livez"].map(async endpoint => {
      const start = now();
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
      sample[route][endpoint] = { status, ok, ms: Math.round(now() - start) };
    }))
  ]);
  return sample;
}

// Keep the original slot numbers for checkContinuity. A missed second must
// stay missing, even if a burst of catch-up probes would all have succeeded.
export async function scheduleDualSamples({ runId, seconds, readState, probe, signal,
  now = () => performance.now(), wallNow = Date.now,
  wait = (ms, s) => delay(ms, undefined, { signal: s }) }) {
  if (!runId || !Number.isSafeInteger(seconds) || seconds < 1) throw new Error("invalid sampling plan");
  const start = now();
  const pending = [];
  try {
    for (let tick = 0; tick < seconds; tick++) {
      const due = start + tick * 1000;
      signal?.throwIfAborted();
      while (now() < due) {
        await wait(due - now(), signal);
        signal?.throwIfAborted();
      }
      if (now() - due >= 1000) continue;
      pending.push(dualSample({ runId, tick, readState, probe, now, wallNow }));
    }
  } finally {
    // Also drain in-flight probes on scheduler cancellation.
    await Promise.allSettled(pending);
  }
  return Promise.all(pending);
}

// Caller supplies independently observed identity and already-redacted bytes.
// No filesystem reads, credential discovery or reserialization of the files.
function validIdentity(id) {
  return typeof id?.runId === "string" && id.runId.trim().length > 0 &&
    typeof id.commit === "string" && /^[a-f0-9]{40}$/.test(id.commit) &&
    typeof id.imageDigest === "string" && /^sha256:[a-f0-9]{64}$/.test(id.imageDigest);
}

// Before opening a window, compare the independently read runtime identity
// against the pinned run. This covers only the identity portion of RS-00.
export function matchesCandidate(expected, observed) {
  return validIdentity(expected) && ["runId", "commit", "imageDigest"].every(k => expected[k] === observed?.[k]);
}

export function buildEvidenceManifest(identity, entries) {
  if (!validIdentity(identity) || !Array.isArray(entries) || !entries.length) throw new Error("missing evidence");
  const { runId, commit, imageDigest } = identity;
  const paths = new Set();
  const files = entries.map(({ runId: source, path, data }) => {
    if (source !== runId || typeof path !== "string" || paths.has(path) ||
        path.split("/").some(part => !part || part === "." || part === ".." || /[\\:\x00-\x1f]/.test(part)) ||
        !(data instanceof Uint8Array) || !data.byteLength) throw new Error("invalid evidence entry");
    paths.add(path);
    return { path, bytes: data.byteLength, sha256: createHash("sha256").update(data).digest("hex") };
  });
  return { runId, commit, imageDigest, files };
}

// Expected identity and required paths come from the frozen plan, never
// from the manifest under review. VERIFIED only covers evidence integrity.
export function checkEvidenceManifest(expected, manifest, entries) {
  if (!matchesCandidate(expected, manifest) ||
      !Array.isArray(expected.paths) || !Array.isArray(manifest.files)) return "BLOCKED";
  try {
    const actual = buildEvidenceManifest(expected, entries);
    const files = new Map(actual.files.map(file => [file.path, file]));
    const required = new Set(expected.paths);
    if (required.size !== expected.paths.length || required.size !== files.size ||
        manifest.files.length !== files.size) return "BLOCKED";
    for (const { path, bytes, sha256 } of manifest.files) {
      const raw = files.get(path);
      if (!required.delete(path) || !raw || raw.bytes !== bytes || raw.sha256 !== sha256) return "BLOCKED";
    }
    return required.size ? "BLOCKED" : "VERIFIED";
  } catch { return "BLOCKED"; }
}

// Only normalized unclean exits from a reconciled cursor. exitMs comes from
// the actual process timeline, never the detection time or last heartbeat.
export function reconcileExitWindow({ instanceId, fromMs, toMs, cursorComplete, drained }, events) {
  if (!instanceId || !Number.isSafeInteger(fromMs) || !Number.isSafeInteger(toMs) ||
      fromMs >= toMs || !Array.isArray(events)) return { verdict: "BLOCKED" };
  let gap = cursorComplete !== true || drained !== true;
  const runs = new Set();
  for (const event of events) {
    if (event?.instanceId !== instanceId || typeof event.prevRunId !== "string" ||
        !event.prevRunId.trim() || !Number.isSafeInteger(event.exitMs)) { gap = true; continue; }
    if (event.exitMs >= fromMs && event.exitMs < toMs) runs.add(event.prevRunId);
  }
  return { verdict: runs.size ? "FAIL" : gap ? "BLOCKED" : "VERIFIED", newUncleanExits: runs.size, gap };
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
