// Accelerated REQ-0310 Day-0 only. One real SQLite connection and a narrow
// MCP role. No credential, request body or returned row is emitted.
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { parse, stringify } from "yaml";
import { checkContinuity, selectWindow } from "./req0310-continuity.mjs";

export const extraTables = Array.from({ length: 3438 }, (_, i) => "rs_source_" + String(i).padStart(4, "0"));

export function scaleManifest(yaml) {
  const manifest = parse(yaml);
  const template = manifest.tables.rs_source_0000;
  if (template.table !== extraTables[0] || template.columns.length !== 12) throw new Error("unexpected schema");
  for (const table of extraTables) manifest.tables[table] = { ...structuredClone(template), table };
  return stringify(manifest);
}

export const sizes = [714, 874, 959, 955, 707, 201];

export function questions() {
  const groups = new Map();
  const details = sizes.map((size, index) => {
    const part = index + 1;
    const rows = Array.from({ length: size }, (_, j) => {
      const i = j + 1;
      const region = "Group" + String(i % 18).padStart(2, "0");
      const amount = i % 13 + 1;
      groups.set(region, (groups.get(region) ?? 0) + amount);
      return [part * 10000 + i, region, amount, i % 11 === 0 ? null : "x".repeat(40 + part * 6)];
    });
    const columns = ["order_id", "region", "amount", "note"];
    return { columns, rows, args: {
      dimensions: columns.map(name => ({ field: "orders." + name })),
      filters: [{ field: "orders.customer_id", op: "=", value: part }]
    } };
  });
  const total = [...groups.values()].reduce((a, b) => a + b, 0);
  return [
    { columns: ["row_count", "total_amount"], rows: [[sizes.reduce((a, b) => a + b), total]],
      args: { measures: ["orders.row_count", "orders.total_amount"] } },
    ...details.slice(0, 5),
    { columns: ["region", "total_amount"], rows: [...groups],
      args: { dimensions: [{ field: "orders.region" }], measures: ["orders.total_amount"] } },
    details[5]
  ];
}

function digest(rows) {
  return createHash("sha256").update(JSON.stringify(rows.map(row => JSON.stringify(row)).sort())).digest("hex");
}

export function verifyRows(question, result) {
  const { headers, rows } = result?.structuredContent ?? {};
  if (!Array.isArray(headers) || !Array.isArray(rows) || rows.length !== question.rows.length ||
      headers.length !== question.columns.length) throw new Error("shape");
  const indices = question.columns.map(name => headers.indexOf(name));
  if (indices.includes(-1)) throw new Error("columns");
  const normalized = rows.map(row => {
    if (!Array.isArray(row) || row.length !== headers.length) throw new Error("width");
    return indices.map(i => row[i]);
  });
  const actual = digest(normalized);
  if (digest(question.rows) !== actual) throw new Error("truth");
  return { rows: rows.length, digest: actual };
}

const log = row => console.log("[req0310-q8]", JSON.stringify(row));

const auditErrors = new Set(["AUDIT_QUERY_BUSY", "AUDIT_TRACE_READ_TIMEOUT", "AUDIT_TRACE_READ_OVERLOADED"]);

// Preserve enough context to separate an intentional refusal from a failed
// gateway. Never emit arbitrary headers, URLs, response text or error strings.
export async function readApi(call, route, timeoutMs = 3000) {
  const start = performance.now();
  try {
    const { res, body } = await call(route, { signal: AbortSignal.timeout(timeoutMs) });
    const ok = res.ok && body?.ok === true && !!res.headers.get("content-type")?.includes("application/json")
      && (!route.includes("/live-schemas") || body.data?.status === "ok");
    const result = { status: res.status, ok, ms: Math.round(performance.now() - start) };
    if (!ok) {
      const type = res.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
      result.format = type === "application/json" ? "json" : type === "text/html" ? "html" : "other";
      if (result.format === "json" && auditErrors.has(body?.error?.code)) result.code = body.error.code;
    }
    return result;
  } catch { return { status: 0, ok: false, ms: Math.round(performance.now() - start) }; }
}

const adminPaths = [
  ["audit", "/api/admin/audit?limit=50"],
  ["auditTrace", "/api/admin/audit?limit=50&traceSchema=1"],
  ["accessMap", "/api/admin/access-map"],
  ["schemaRefresh", "/api/connections/sqlite-demo/live-schemas?purpose=manual&refresh=1"]
];

export async function runQ8({ rounds, openSession, openStream, closeSession, query, owner, observe }) {
  const cases = questions();
  const abort = new AbortController();
  const streams = [];
  const streamIds = new Set();
  let disconnected = false;
  try {
    for (let i = 0; i < 3; i++) {
      const id = await openSession("stream-" + i);
      if (streamIds.has(id)) throw new Error("duplicate SSE session");
      streamIds.add(id);
      const timer = setTimeout(() => abort.abort(), 10000);
      try {
        const response = await openStream(id, abort.signal);
        if (response.status !== 200 || !response.headers.get("content-type")?.includes("text/event-stream")) {
          throw new Error("SSE rejected");
        }
        // Drain continuously, so an EOF or reset before teardown is a failure.
        streams.push(response.body.pipeTo(new WritableStream(), { signal: abort.signal }).catch(() => {}).finally(() => {
          if (!abort.signal.aborted) disconnected = true;
        }));
      } finally { clearTimeout(timer); }
    }
    for (let round = 0; round < rounds; round++) {
      const session = await openSession("queries-" + round);
      for (const [index, question] of cases.entries()) {
        const start = performance.now();
        const [{ res, body, text, ms }, reads] = await Promise.all([
          query(session, { connectionId: "sqlite-demo", limit: 1000, ...question.args })
            .then(result => ({ ...result, ms: Math.round(performance.now() - start) })),
          Promise.all((index === 0 ? adminPaths : []).map(async ([operation, path]) => ({
            operation, ...await readApi(owner, path)
          })))
        ]);
        for (const read of reads) observe("admin", read);
        if (res.status !== 200 || !body?.result || body.error || body.result.isError) {
          throw new Error("query rejected at position " + (index + 1));
        }
        const truth = verifyRows(question, body.result);
        observe("mcp", { status: res.status, ok: true });
        log({ round, position: index + 1, ...truth, bytes: Buffer.byteLength(text),
          ms, admin: reads.length, streams: streams.length });
        if (reads.some(read => !read.ok)) throw new Error("management read failed");
        if (disconnected) throw new Error("SSE disconnected");
      }
      await closeSession(session);
    }
    if (disconnected) throw new Error("SSE disconnected");
  } finally {
    abort.abort();
    await Promise.allSettled(streams);
  }
  for (const id of streamIds) await closeSession(id);
}

// The sampler runs independently of slow MCP calls. It starts before the
// file burst, so a successful request after a restart cannot hide an outage.
export async function monitorQ8({ api, diagnostics, readState, runId, rounds }, work) {
  const initial = await readState();
  const samples = [];
  let stopped = false;
  let seq = 0;
  const observe = (kind, result) => {
    const req = { id: String(++seq), kind, ...result };
    samples.at(-1).requests.push(req);
    log({ at: Date.now(), request: req });
  };
  async function tick() {
    const tsMs = Date.now();
    const [state, readyz, livez, health] = await Promise.all([
      readState().catch(() => null), ...["readyz", "livez", "health"].map(name => readApi(api, "/api/" + name, 1800))
    ]);
    const row = { runId, tick: samples.length, tsMs, direct: { readyz, livez, health },
      heartbeat: state?.heartbeat, newUncleanExits: state?.unclean - initial.unclean,
      oomKills: state?.oom - initial.oom, requests: [] };
    samples.push(row);
    log({ ...row, sampleMs: Date.now() - tsMs });
  }
  const start = performance.now();
  await tick();
  const loop = (async () => {
    while (!stopped) {
      await delay(Math.max(0, start + samples.length * 1000 - performance.now()));
      if (!stopped) await tick();
    }
  })();
  let completed = false;
  try {
    await work(observe);
    completed = true;
  } finally {
    // Give delayed heartbeat and supervisor events time to appear, even on failure.
    await delay(11000);
    stopped = true;
    await loop;
    const result = checkContinuity({ seconds: samples.length, admin: rounds * 4, mcp: rounds * 8,
      runId, directOnly: true }, samples);
    if (!completed || initial.heartbeat.processRunId !== samples[0].heartbeat?.processRunId) {
      result.verdict = "FAIL";
      result.failures.push(!completed ? "workload_incomplete" : "startup_generation_changed");
    }
    const window = { startMs: samples[0].tsMs, endMs: Date.now(), processRunId: initial.heartbeat.processRunId };
    await attachStallEvidence(result, diagnostics, window);
    log({ ...result, runId });
    if (completed && result.verdict !== "PASS") throw new Error("Q8 continuity " + result.verdict);
  }
}

// Supplemental events are best effort. Zero records never prove zero stalls.
export async function attachStallEvidence(result, diagnostics, window) {
  try {
    const { res, body } = await diagnostics(
      "/api/admin/diagnostics/causal?kind=event_loop_stall&sinceMs=" + window.startMs + "&limit=1000",
      { signal: AbortSignal.timeout(3000) }
    );
    const data = body?.data;
    if (!res.ok || body?.ok !== true || !Array.isArray(data?.entries) ||
        !data.processRunId?.trim() || data.entries.some(e => e.kind !== "event_loop_stall")) {
      throw new Error("diagnostics unavailable");
    }
    const { before, after, foreign, stallsMs } = selectWindow(data.entries, window);
    result.stallEvents = { before, after, foreign, stallsMs };
    if (foreign || data.processRunId !== window.processRunId) {
      result.verdict = "FAIL";
      result.failures.push("diagnostic_generation_changed");
    }
    if (data.totalMatched !== data.entries.length) throw new Error("truncated");
  } catch {
    result.missing.push("stall_diagnostics");
    if (result.verdict === "PASS") result.verdict = "BLOCKED";
  }
}
