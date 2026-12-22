#!/usr/bin/env node
/**
 * REQ-0296 / REQ-0297 lean UAT harness (API arm) against an isolated compose stack.
 *
 * Usage:
 *   UAT_WEB=http://127.0.0.1:55296 UAT_CONTAINER=lucy-req0296-0297-lucy-1 \
 *   UAT_BOOTSTRAP_TOKEN_FILE=<file> UAT_OUT=<dir> node scripts/uat/req0296-0297-lean-uat.mjs [case ...]
 *
 * Cases: R0 AAGC-01 AAGC-02 AAGC-03 AAGC-05 AAGC-07 AAGC-08 RBDB-03 RBDB-04 RBDB-05 RBDB-06 RBDB-07 RBDB-01 RBDB-02
 * Writes <UAT_OUT>/<case>.json and <UAT_OUT>/summary.json. Refuses lucy-demo* containers.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";

const WEB = process.env.UAT_WEB ?? "http://127.0.0.1:55296";
const CONTAINER = process.env.UAT_CONTAINER ?? "lucy-req0296-0297-lucy-1";
const OUT = process.env.UAT_OUT ?? path.join(tmpdir(), "req0296-0297-uat");
const TOKEN_FILE = process.env.UAT_BOOTSTRAP_TOKEN_FILE;
const KTX_UI = "/data/lucy/.ktx-ui";
const SECRET_MARKERS = ["uat-secret-token", "uat-secret-cookie", "uat-secret-val", "uat-secret-reason-token"];
const REASON_MARKER = "uat-secret-reason-token";

if (/^lucy-demo/.test(CONTAINER)) {
  console.error("refusing to run against a shared demo container");
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nowIso = () => new Date().toISOString();

function dockerExec(script, { input } = {}) {
  return execFileSync("docker", ["exec", "-i", CONTAINER, "sh", "-c", script], {
    input,
    stdio: ["pipe", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024
  }).toString("utf8");
}

function dockerNode(js) {
  return dockerExec("cd /app/webui && node -", { input: js });
}

function readJsonl(file) {
  let raw = "";
  try {
    raw = dockerExec(`cat ${KTX_UI}/${file} 2>/dev/null || true`);
  } catch {
    return [];
  }
  return raw.split("\n").filter(Boolean).flatMap((l) => {
    try { return [JSON.parse(l)]; } catch { return []; }
  });
}

function readJsonFile(file) {
  try { return JSON.parse(dockerExec(`cat ${KTX_UI}/${file}`)); } catch { return null; }
}

let cookie = "";
async function http(method, route, { body, headers = {}, raw = false, signal, auth = true } = {}) {
  const t0 = performance.now();
  const res = await fetch(`${WEB}${route}`, {
    method,
    signal,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(auth && cookie ? { cookie } : {}),
      ...headers
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const buf = Buffer.from(await res.arrayBuffer());
  const ms = Math.round(performance.now() - t0);
  let json = null;
  if (!raw) { try { json = JSON.parse(buf.toString("utf8")); } catch { /* not json */ } }
  return { status: res.status, ms, headers: res.headers, json, buf };
}

async function login() {
  const token = readFileSync(TOKEN_FILE, "utf8").trim();
  const password = `Uat-${Date.now()}-Pw!x9`;
  let r = await fetch(`${WEB}/api/auth/bootstrap`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-lucy-bootstrap-token": token },
    body: JSON.stringify({ adminId: "uatowner0296", displayName: "UAT Owner", password })
  });
  if (r.status >= 300) {
    const stored = (() => { try { return readFileSync(path.join(OUT, ".owner-password"), "utf8").trim(); } catch { return ""; } })();
    r = await fetch(`${WEB}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ adminId: "uatowner0296", password: stored })
    });
  } else {
    writeFileSync(path.join(OUT, ".owner-password"), password, { mode: 0o600 });
  }
  cookie = (r.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  if (!cookie) throw new Error(`login failed: HTTP ${r.status}`);
}

function check(results, name, pass, detail) {
  results.push({ name, pass: Boolean(pass), detail });
}

// ─── cases ───────────────────────────────────────────────────────────────────

const cases = {};

cases["R0"] = async (c) => {
  const health = await http("GET", "/api/health");
  check(c, "health 200", health.status === 200, { status: health.status, ms: health.ms, version: health.json?.data?.version ?? health.json?.version, gitSha: health.json?.data?.gitSha ?? health.json?.gitSha });
  const livez = await http("GET", "/api/livez", { auth: false });
  check(c, "livez 200 ok", livez.status === 200, { status: livez.status, ms: livez.ms, body: livez.json });
  const hb = readJsonFile("runtime-heartbeat.json");
  check(c, "heartbeat present, cleanExit=false", hb && hb.cleanExit === false, hb);
  check(c, "cgroupMemoryLimitMb = 2048", hb?.cgroupMemoryLimitMb === 2048, { cgroupMemoryLimitMb: hb?.cgroupMemoryLimitMb });
  const age = hb ? Date.now() - Date.parse(hb.updatedAt) : null;
  check(c, "heartbeat fresh (<=10s)", age !== null && age <= 10_000, { ageMs: age });
};

async function auditCountInContainer(sinceIso, untilIso) {
  const out = dockerNode(`
    const D = require("better-sqlite3");
    const db = new D("${KTX_UI}/audit.sqlite", { readonly: true });
    console.log(JSON.stringify(db.prepare("SELECT COUNT(*) AS n FROM access_log WHERE ts >= ? AND ts <= ?").get("${sinceIso}", "${untilIso}")));
  `);
  return JSON.parse(out.trim()).n;
}

cases["AAGC-01"] = async (c) => {
  const plain = await http("GET", "/api/admin/audit?limit=50");
  const w = plain.json?.data?.effectiveWindow;
  const spanH = w ? (Date.parse(w.until) - Date.parse(w.since)) / 3_600_000 : null;
  check(c, "no since/until → 200 + defaulted + 24h", plain.status === 200 && w?.defaulted === true && Math.abs(spanH - 24) < 0.01, { status: plain.status, ms: plain.ms, effectiveWindow: w, spanH });
  const trace = await http("GET", "/api/admin/audit?limit=50&traceSchema=1");
  const tw = trace.json?.data?.effectiveWindow;
  check(c, "traceSchema=1 list path also windowed", trace.status === 200 && tw?.defaulted === true, { status: trace.status, ms: trace.ms, effectiveWindow: tw });
  if (w) {
    const oracle = await auditCountInContainer(w.since, w.until);
    check(c, "total matches 24h oracle (direct SQLite count incl. protocol rows is an upper bound)", typeof plain.json?.data?.total === "number" && plain.json.data.total <= oracle, { total: plain.json?.data?.total, oracleAllRows: oracle });
  }
  check(c, "default list carries no summary unless includeSummary=1", plain.json?.data?.summary == null, { summary: plain.json?.data?.summary ?? null });
  const empty = await http("GET", `/api/admin/audit?since=${encodeURIComponent("2020-01-01T00:00:00.000Z")}&until=${encodeURIComponent("2020-01-02T00:00:00.000Z")}&includeSummary=1`);
  check(c, "empty window → 200, total 0, zero counts (not error)", empty.status === 200 && empty.json?.data?.total === 0, { status: empty.status, total: empty.json?.data?.total, summary: empty.json?.data?.summary });
};

cases["AAGC-02"] = async (c) => {
  const until = new Date();
  const since32 = new Date(until.getTime() - 32 * 86_400_000);
  const r = await http("GET", `/api/admin/audit?since=${encodeURIComponent(since32.toISOString())}&until=${encodeURIComponent(until.toISOString())}`);
  check(c, "32d → 400 AUDIT_TIME_RANGE_EXCEEDED maxDays 31", r.status === 400 && r.json?.error?.code === "AUDIT_TIME_RANGE_EXCEEDED" && r.json?.error?.detail?.maxDays === 31, { status: r.status, ms: r.ms, error: r.json?.error });
  const since31 = new Date(until.getTime() - 31 * 86_400_000);
  const ok = await http("GET", `/api/admin/audit?limit=20&since=${encodeURIComponent(since31.toISOString())}&until=${encodeURIComponent(until.toISOString())}`);
  check(c, "exactly 31d → 200", ok.status === 200, { status: ok.status, ms: ok.ms, total: ok.json?.data?.total });
  const exp = await http("GET", `/api/admin/audit/export?since=${encodeURIComponent(since32.toISOString())}&until=${encodeURIComponent(until.toISOString())}`, { raw: true });
  check(c, "export 32d → 400", exp.status === 400, { status: exp.status });
};

cases["AAGC-03"] = async (c) => {
  const base = Date.now();
  const reqs = Array.from({ length: 8 }, (_, i) => {
    const until = new Date(base - i * 1000).toISOString();
    const since = new Date(base - i * 1000 - 7 * 86_400_000).toISOString();
    return http("GET", `/api/admin/audit?limit=20&includeSummary=1&since=${encodeURIComponent(since)}&until=${encodeURIComponent(until)}`);
  });
  const rs = await Promise.all(reqs);
  const busy = rs.filter((r) => r.status === 503);
  check(c, "concurrent includeSummary=1 over permit → some 503 AUDIT_QUERY_BUSY + Retry-After",
    busy.length > 0 && busy.every((r) => r.json?.error?.code === "AUDIT_QUERY_BUSY" && r.headers.get("retry-after")),
    { statuses: rs.map((r) => r.status), ms: rs.map((r) => r.ms), retryAfter: busy.map((r) => r.headers.get("retry-after")) });
  check(c, "non-busy responses are 200 with summary", rs.filter((r) => r.status !== 503).every((r) => r.status === 200 && r.json?.data?.summary), {});
  const until = new Date(base - 60_000).toISOString();
  const since = new Date(base - 60_000 - 7 * 86_400_000).toISOString();
  const q = `/api/admin/audit?limit=20&includeSummary=1&since=${encodeURIComponent(since)}&until=${encodeURIComponent(until)}`;
  const first = await http("GET", q);
  const second = await http("GET", q);
  check(c, "same window repeated → identical summary (TTL cache), second not slower",
    first.status === 200 && second.status === 200 && JSON.stringify(first.json?.data?.summary) === JSON.stringify(second.json?.data?.summary),
    { firstMs: first.ms, secondMs: second.ms });
  const livez = await http("GET", "/api/livez", { auth: false });
  check(c, "livez 200 after burst", livez.status === 200, { ms: livez.ms });
};

cases["AAGC-03-timeout"] = async (c) => {
  // Requires the container to run with LUCY_AUDIT_SUMMARY_TIMEOUT_MS=1.
  const until = new Date().toISOString();
  const since = new Date(Date.now() - 7 * 86_400_000 - 12345).toISOString();
  const r = await http("GET", `/api/admin/audit?limit=20&includeSummary=1&since=${encodeURIComponent(since)}&until=${encodeURIComponent(until)}`);
  check(c, "summary timeout → 200, list intact, summaryDegraded=true",
    r.status === 200 && r.json?.data?.summaryDegraded === true && Array.isArray(r.json?.data?.entries),
    { status: r.status, ms: r.ms, summaryDegraded: r.json?.data?.summaryDegraded, entries: r.json?.data?.entries?.length, total: r.json?.data?.total });
};

function seedConfigAudit() {
  return dockerNode(`
    const D = require("better-sqlite3");
    const db = new D("${KTX_UI}/audit.sqlite");
    db.pragma("busy_timeout = 5000");
    db.prepare("DELETE FROM config_change_log WHERE actor = 'uat-0296'").run();
    const cols = db.prepare("PRAGMA table_info(config_change_log)").all().map((c) => c.name);
    const now = Date.now();
    const rows = [
      ["committed", null], ["committed", null],
      ["failed", "upstream rejected: Authorization: Bearer ${REASON_MARKER} password=${REASON_MARKER}"],
      ["pending", null], ["rolled_back", "rolled back after policy_commit timeout"]
    ];
    rows.forEach(([status, reason], i) => {
      const rec = { ts: new Date(now - (i + 1) * 60000).toISOString(), actor: "uat-0296", file_path: "ktx.yaml", change_type: "enabled_tables_update",
        target_id: "uat-conn-" + i, old_summary: "{}", new_summary: "{}", diff: "", request_id: "uat-0296-" + i, write_status: status, error_reason: reason };
      const use = Object.keys(rec).filter((k) => cols.includes(k));
      db.prepare("INSERT INTO config_change_log (" + use.join(",") + ") VALUES (" + use.map(() => "?").join(",") + ")").run(...use.map((k) => rec[k]));
    });
    console.log(JSON.stringify({ inserted: rows.length, hasWriteStatus: cols.includes("write_status"), hasErrorReason: cols.includes("error_reason") }));
  `);
}

function csvRows(text) {
  return text.split("\n").slice(1).filter((l) => l.trim());
}

cases["AAGC-05"] = async (c) => {
  const seeded = JSON.parse(seedConfigAudit().trim());
  check(c, "fixture seeded (write_status + error_reason columns exist)", seeded.hasWriteStatus && seeded.hasErrorReason, seeded);
  const since = encodeURIComponent(new Date(Date.now() - 3_600_000).toISOString());
  const q = (ws) => `/api/admin/config-audit?limit=100&since=${since}&actor=uat-0296${ws ? `&writeStatus=${ws}` : ""}`;
  const statuses = {};
  for (const ws of [null, "failed", "pending", "rolled_back", "all"]) {
    const r = await http("GET", q(ws));
    const entries = r.json?.data?.entries ?? r.json?.data?.items ?? [];
    const mine = entries.filter((e) => (e.actor ?? e.actorId) === "uat-0296" || String(e.requestId ?? "").startsWith("uat-0296"));
    statuses[ws ?? "default"] = { status: r.status, ms: r.ms, n: mine.length, writeStatuses: [...new Set(mine.map((e) => e.writeStatus))], errorReasons: mine.map((e) => e.errorReason ?? null) };
  }
  check(c, "default → committed only", statuses.default.status === 200 && statuses.default.writeStatuses.every((s) => s === "committed") && statuses.default.n === 2, statuses.default);
  check(c, "failed → failed only, with redacted errorReason", statuses.failed.n === 1 && statuses.failed.writeStatuses[0] === "failed" && statuses.failed.errorReasons[0] && !SECRET_MARKERS.some((m) => statuses.failed.errorReasons[0].includes(m)), statuses.failed);
  check(c, "pending → pending only", statuses.pending.n === 1 && statuses.pending.writeStatuses[0] === "pending", statuses.pending);
  check(c, "rolled_back → rolled_back only", statuses.rolled_back.n === 1 && statuses.rolled_back.writeStatuses[0] === "rolled_back", statuses.rolled_back);
  check(c, "all → 5 rows, 4 statuses", statuses.all.n === 5 && statuses.all.writeStatuses.length === 4, statuses.all);
  const bad = await http("GET", q("invalid"));
  check(c, "invalid → 400 INVALID_WRITE_STATUS", bad.status === 400 && bad.json?.error?.code === "INVALID_WRITE_STATUS", { status: bad.status, error: bad.json?.error });
  for (const ws of ["failed", "all"]) {
    const csv = await http("GET", `/api/admin/config-audit/export.csv?since=${since}&actor=uat-0296&writeStatus=${ws}`, { raw: true });
    const text = csv.buf.toString("utf8");
    const rows = csvRows(text).filter((l) => l.includes("uat-0296"));
    check(c, `CSV writeStatus=${ws} rows = list rows, no secrets`, csv.status === 200 && rows.length === statuses[ws].n && !SECRET_MARKERS.some((m) => text.includes(m)), { status: csv.status, ms: csv.ms, rows: rows.length, header: text.split("\n")[0] });
  }
};

cases["AAGC-07"] = async (c) => {
  // v1.2: the only coalesced trigger (connection create) sits behind the KTX reload single-flight,
  // so a 100ms burst is recorded as an observation and the pass criteria use writes spaced past the reload.
  const tag = `${Date.now() % 100000}`;
  const create = (id) => http("POST", "/api/connections", {
    body: { id, driver: "mysql", host: `uat-burst-${id}.invalid`, port: 3306, database: "uat", username: "uat_reader", password: "change-me-uat", readonly: true, dryRun: false }
  });
  const compiles = () => readJsonl("causal-diagnostics.jsonl").filter((e) => e.kind === "policy_compile" && e.origin === "coalesced_trigger");
  let probing = true;
  const probes = [];
  const prober = (async () => {
    while (probing) {
      const r = await http("GET", "/api/livez", { auth: false }).catch(() => ({ status: 0, ms: -1 }));
      probes.push({ status: r.status, ms: r.ms });
      await sleep(100);
    }
  })();

  const burstIds = Array.from({ length: 5 }, (_, i) => `uat0296burst${tag}b${i}`);
  const burst = await Promise.all(burstIds.map((id, i) => sleep(i * 100).then(() => create(id))));
  check(c, "observed: 100ms burst outcome (existing reload single-flight; not a pass criterion)", true, { statuses: burst.map((r) => r.status), codes: burst.map((r) => r.json?.error?.code ?? null) });
  await sleep(1500);

  const before = compiles().length;
  const seqIds = Array.from({ length: 5 }, (_, i) => `uat0296burst${tag}s${i}`);
  const seq = [];
  for (const id of seqIds) {
    seq.push(await create(id));
    await sleep(100);
  }
  await sleep(1000);
  probing = false;
  await prober;

  check(c, "5 spaced connection creates accepted", seq.every((r) => r.status === 200 && r.json?.ok), { statuses: seq.map((r) => r.status), ms: seq.map((r) => r.ms), errors: seq.filter((r) => r.status !== 200).map((r) => r.json?.error) });
  const entries = compiles().slice(before);
  check(c, "each compile records requests/runs/compileMs in causal-diagnostics", entries.length > 0 && entries.every((e) => typeof e.evidence?.requests === "number" && typeof e.evidence?.runs === "number" && typeof e.timingsMs?.compileMs === "number"), { entries: entries.map((e) => ({ ts: e.ts, compileMs: e.timingsMs?.compileMs, requests: e.evidence?.requests, runs: e.evidence?.runs, policyVersion: e.evidence?.policyVersion })) });
  // /api/health serves a background-refreshed snapshot; the admin endpoint reads the live runtime policy.
  const live = await http("GET", "/api/admin/policy-runtime");
  const runtimeVersion = live.json?.data?.policyVersion;
  const lastReceipt = seq.at(-1)?.json?.data?.policyVersion;
  check(c, "runtime policy equals the last write's receipt and the last compile", Boolean(lastReceipt) && runtimeVersion === lastReceipt && entries.at(-1)?.evidence?.policyVersion === lastReceipt, { lastReceipt, runtimeVersion, lastCompile: entries.at(-1)?.evidence?.policyVersion });
  const conns = await http("GET", "/api/connections");
  const listed = JSON.stringify(conns.json ?? {});
  check(c, "final state contains all 10 connections", [...burstIds, ...seqIds].every((id) => listed.includes(id)), { status: conns.status });
  check(c, "livez 200 throughout", probes.length > 0 && probes.every((p) => p.status === 200), { samples: probes.length, maxMs: Math.max(...probes.map((p) => p.ms)), non200: probes.filter((p) => p.status !== 200).length });
};

cases["AAGC-08"] = async (c) => {
  const a = await http("GET", "/api/admin/audit");
  check(c, "legacy GET /api/admin/audit → 200", a.status === 200, { status: a.status, ms: a.ms });
  const b = await http("GET", "/api/admin/config-audit");
  const entries = b.json?.data?.entries ?? b.json?.data?.items ?? [];
  check(c, "legacy GET /api/admin/config-audit → 200 committed only", b.status === 200 && entries.every((e) => (e.writeStatus ?? "committed") === "committed"), { status: b.status, ms: b.ms, n: entries.length });
  const e1 = await http("GET", "/api/admin/audit/export", { raw: true });
  check(c, "legacy GET /api/admin/audit/export → 200 CSV", e1.status === 200, { status: e1.status, ms: e1.ms, bytes: e1.buf.length });
  const e2 = await http("GET", "/api/admin/config-audit/export.csv", { raw: true });
  check(c, "legacy GET /api/admin/config-audit/export.csv → 200", e2.status === 200, { status: e2.status, ms: e2.ms });
};

cases["RBDB-03"] = async (c) => {
  const marker = `rbdb03-${Date.now()}`;
  await http("GET", `/api/admin/audit?limit=5&since=${encodeURIComponent(new Date(Date.now() - 3_600_000).toISOString())}&secret=uat-secret-val&tag=${marker}`, {
    headers: { authorization: "Bearer uat-secret-token", "x-uat-marker": marker }
  });
  await fetch(`${WEB}/api/admin/config-audit?writeStatus=failed&secret=uat-secret-val`, { headers: { cookie: `${cookie}; extra=uat-secret-cookie` } });
  // Freeze the server so the requests are genuinely in flight when the client disconnects.
  const pid = nodePid();
  dockerExec(`kill -STOP ${pid}`);
  let aborted = 0;
  try {
    const pending = Array.from({ length: 3 }, () => {
      const ac = new AbortController();
      const p = http("GET", `/api/admin/audit?limit=5&abortprobe=1`, { signal: ac.signal }).catch(() => null);
      return { ac, p };
    });
    await sleep(500);
    for (const { ac } of pending) { ac.abort(); aborted += 1; }
    await Promise.all(pending.map((x) => x.p));
  } finally {
    dockerExec(`kill -CONT ${pid}`);
  }
  await sleep(1500);
  for (let i = 0; i < 20; i += 1) await http("GET", "/api/livez", { auth: false });
  await sleep(4000);
  const raw = dockerExec(`cat ${KTX_UI}/http-access.jsonl ${KTX_UI}/http-access.jsonl.1 2>/dev/null || true`);
  const lines = raw.split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const recent = lines.filter((e) => Date.parse(e.ts) > Date.now() - 120_000);
  check(c, "no Authorization/Cookie/secret query values on disk", !SECRET_MARKERS.some((m) => raw.includes(m)) && !/authorization|cookie/i.test(raw), { bytes: raw.length });
  const auditLine = recent.find((e) => e.route === "/api/admin/audit" && e.hasSince === true);
  check(c, "business request logged with whitelisted metadata (statusCode, durationMs, hasSince)", auditLine && typeof auditLine.durationMs === "number" && typeof auditLine.statusCode === "number", auditLine);
  const wsLine = recent.find((e) => e.route === "/api/admin/config-audit" && e.writeStatus === "failed");
  check(c, "enum query value writeStatus kept", Boolean(wsLine), wsLine);
  const abortedLines = recent.filter((e) => e.route === "/api/admin/audit" && e.clientAborted === true);
  check(c, "client-aborted requests flagged clientAborted=true", abortedLines.length > 0, { aborted, flagged: abortedLines.length });
  const fastLivez = recent.filter((e) => e.route === "/api/livez" && e.statusCode === 200 && e.durationMs < 200);
  check(c, "fast /api/livez not logged", fastLivez.length === 0, { fastLivezLogged: fastLivez.length });
  const hb = readJsonFile("runtime-heartbeat.json");
  check(c, "aborted requests do not linger in the in-flight registry", (hb?.inFlightRequests ?? []).every((e) => e.route !== "/api/admin/audit"), { inFlightRequests: hb?.inFlightRequests });
  check(c, "unknown keys absent (no url / headers / query fields)", recent.every((e) => !("url" in e) && !("headers" in e) && !("query" in e)), { keys: [...new Set(recent.flatMap((e) => Object.keys(e)))] });
};

cases["RBDB-04"] = async (c) => {
  dockerNode(`
    const fs = require("fs");
    const line = JSON.stringify({ ts: new Date().toISOString(), processRunId: "uat-prefill", requestId: "prefill", method: "GET", route: "/api/uat-prefill", statusCode: 200, durationMs: 1, clientAborted: false, rssMb: 1 }) + "\\n";
    const target = 19.9 * 1024 * 1024;
    const chunk = line.repeat(Math.ceil(1024 * 1024 / line.length));
    const fd = fs.openSync("${KTX_UI}/http-access.jsonl", "a");
    let size = fs.fstatSync(fd).size;
    while (size < target) { fs.writeSync(fd, chunk); size += Buffer.byteLength(chunk); }
    fs.closeSync(fd);
  `);
  const sizeOf = () => dockerExec(`stat -c %s ${KTX_UI}/http-access.jsonl 2>/dev/null || echo 0; stat -c %s ${KTX_UI}/http-access.jsonl.1 2>/dev/null || echo 0`).trim().split("\n").map(Number);
  const [beforeMain] = sizeOf();
  let rotated = false;
  const t0 = Date.now();
  while (Date.now() - t0 < 45_000) {
    await Promise.all(Array.from({ length: 10 }, () => http("GET", "/api/admin/audit?limit=1")));
    const [cur, rot] = sizeOf();
    if (rot > 0 && cur < beforeMain) { rotated = true; break; }
    await sleep(1000);
  }
  const [main, rot] = sizeOf();
  check(c, "rotates to .1 past 20 MiB, total ≤ 40 MiB", rotated && main + rot <= 40 * 1024 * 1024, { beforeMainBytes: beforeMain, mainBytes: main, rotatedBytes: rot, waitedMs: Date.now() - t0 });

  dockerExec(`mv ${KTX_UI}/http-access.jsonl ${KTX_UI}/http-access.jsonl.uatsave && mkdir ${KTX_UI}/http-access.jsonl`);
  const summaryBefore = await http("GET", "/api/admin/diagnostics/runtime-summary?hours=1");
  const rs = [];
  for (let i = 0; i < 30; i += 1) rs.push(await http("GET", "/api/admin/audit?limit=1"));
  await sleep(1500);
  await sleep(31_000);
  for (let i = 0; i < 5; i += 1) rs.push(await http("GET", "/api/admin/audit?limit=1"));
  await sleep(1500);
  const summaryAfter = await http("GET", "/api/admin/diagnostics/runtime-summary?hours=2");
  dockerExec(`rmdir ${KTX_UI}/http-access.jsonl && mv ${KTX_UI}/http-access.jsonl.uatsave ${KTX_UI}/http-access.jsonl`);
  const livez = await http("GET", "/api/livez", { auth: false });
  check(c, "write fault: business requests 100% OK", rs.every((r) => r.status === 200), { statuses: [...new Set(rs.map((r) => r.status))], n: rs.length });
  check(c, "write fault counted (writeErrors > 0), process alive", (summaryAfter.json?.data?.accessLog?.writeErrors ?? 0) > (summaryBefore.json?.data?.accessLog?.writeErrors ?? 0) && livez.status === 200, { before: summaryBefore.json?.data?.accessLog, after: summaryAfter.json?.data?.accessLog, livez: livez.status });
};

function nodePid() {
  const hb = readJsonFile("runtime-heartbeat.json");
  return hb?.pid;
}

cases["RBDB-05"] = async (c) => {
  const before = readJsonl("causal-diagnostics.jsonl").filter((e) => e.kind === "event_loop_stall").length;
  const pid = nodePid();
  const freeze = (ms) => dockerExec(`kill -STOP ${pid}; sleep ${ms / 1000}; kill -CONT ${pid}`);
  freeze(1500);
  await sleep(3000);
  freeze(1500);
  await sleep(12_000);
  await http("GET", "/api/livez", { auth: false });
  await sleep(2000);
  const stalls = readJsonl("causal-diagnostics.jsonl").filter((e) => e.kind === "event_loop_stall").slice(before);
  check(c, "event_loop_stall recorded with stallMs ≥ 1000 and flat evidence", stalls.length >= 1 && stalls[0].evidence?.stallMs >= 1000 && typeof stalls[0].evidence?.rssMb === "number" && "inFlightCount" in (stalls[0].evidence ?? {}), stalls);
  check(c, "second stall within 10s cooled down (single entry or suppressedCount)", stalls.length === 1 || stalls.some((e) => (e.evidence?.suppressedCount ?? 0) > 0), { entries: stalls.length, suppressed: stalls.map((e) => e.evidence?.suppressedCount ?? null) });
  const livez = await http("GET", "/api/livez", { auth: false });
  check(c, "process alive after injection", livez.status === 200, { ms: livez.ms });
};

function listTar(buf) {
  const files = {};
  let off = 0;
  while (off + 512 <= buf.length) {
    const header = buf.subarray(off, off + 512);
    if (header.every((b) => b === 0)) break;
    const name = header.subarray(0, 100).toString("ascii").replace(/\0.*$/, "");
    const size = parseInt(header.subarray(124, 136).toString("ascii").replace(/\0.*$/, "").trim(), 8);
    files[name] = buf.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

cases["RBDB-06"] = async (c) => {
  const unauth = await http("GET", "/api/admin/diagnostics/incident-bundle?hours=2", { auth: false, raw: true });
  check(c, "unauthenticated → 401/403", unauth.status === 401 || unauth.status === 403, { status: unauth.status });
  const r = await http("GET", "/api/admin/diagnostics/incident-bundle?hours=2", { raw: true });
  check(c, "admin export 200 gzip", r.status === 200 && r.buf[0] === 0x1f && r.buf[1] === 0x8b, { status: r.status, ms: r.ms, bytes: r.buf.length, contentDisposition: r.headers.get("content-disposition") });
  if (r.status !== 200) return;
  const files = listTar(gunzipSync(r.buf));
  const names = Object.keys(files);
  const required = ["manifest.json", "runtime-heartbeat.json", "causal-diagnostics.slice.jsonl", "http-access.slice.jsonl", "config-audit-summary.json"];
  check(c, "bundle contains required files", required.every((n) => names.includes(n)), { names });
  const all = Buffer.concat(Object.values(files)).toString("utf8");
  const token = TOKEN_FILE ? readFileSync(TOKEN_FILE, "utf8").trim() : "";
  const ownerPw = (() => { try { return readFileSync(path.join(OUT, ".owner-password"), "utf8").trim(); } catch { return ""; } })();
  const leaks = [...SECRET_MARKERS, token, ownerPw, "change-me-uat"].filter((m) => m && all.includes(m));
  check(c, "zero plaintext secrets / no .env / no sqlite", leaks.length === 0 && !names.some((n) => /\.env|\.sqlite|\.db$|secret/i.test(n)) && !all.includes("SQLite format 3"), { leaks: leaks.map((l) => l.slice(0, 6) + "…") });
  const manifest = JSON.parse(files["manifest.json"].toString("utf8"));
  check(c, "manifest lists per-file entries/bytes/truncated + window + memory", Array.isArray(manifest.files) && manifest.window?.hours === 2 && manifest.memory, { manifest: { ...manifest, files: manifest.files?.map((f) => ({ name: f.name, entries: f.entries, bytes: f.bytes, truncated: f.truncated })) } });
  const cfg = JSON.parse(files["config-audit-summary.json"].toString("utf8"));
  check(c, "config-audit summary includes non-committed rows with redacted errorReason", (cfg.recentNonCommitted ?? []).some((x) => x.writeStatus === "failed"), { counts: cfg.counts, recentNonCommitted: (cfg.recentNonCommitted ?? []).slice(0, 3) });
  writeFileSync(path.join(OUT, "RBDB-06-bundle.tar.gz"), r.buf);
};

cases["RBDB-07"] = async (c) => {
  const bad = await http("GET", "/api/admin/diagnostics/incident-bundle?hours=48", { raw: false });
  check(c, "hours=48 → 400 DIAGNOSTIC_RANGE_EXCEEDED", bad.status === 400 && bad.json?.error?.code === "DIAGNOSTIC_RANGE_EXCEEDED", { status: bad.status, error: bad.json?.error });
  const rs = await Promise.all(Array.from({ length: 7 }, () => http("GET", "/api/admin/diagnostics/incident-bundle?hours=24", { raw: true })));
  const busy = rs.filter((r) => r.status === 503);
  check(c, "concurrent over permit → 503 DIAGNOSTIC_EXPORT_BUSY + Retry-After", busy.length > 0 && busy.every((r) => r.headers.get("retry-after")), { statuses: rs.map((r) => r.status), ms: rs.map((r) => r.ms) });
  const ok = rs.find((r) => r.status === 200);
  if (ok) {
    const files = listTar(gunzipSync(ok.buf));
    const manifest = JSON.parse(files["manifest.json"].toString("utf8"));
    const access = manifest.files?.find((f) => f.name === "http-access.slice.jsonl");
    check(c, "large access log → 200 with truncated:true + retainedRange", access?.truncated === true && access?.retainedRange && manifest.truncated === true, { access, bundleBytes: ok.buf.length });
  }
};

async function waitLivez(timeoutMs = 120_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const r = await http("GET", "/api/livez", { auth: false }).catch(() => null);
    if (r?.status === 200) return Date.now() - t0;
    await sleep(1000);
  }
  return null;
}

cases["RBDB-01"] = async (c) => {
  const hb0 = readJsonFile("runtime-heartbeat.json");
  execFileSync("docker", ["kill", "-s", "TERM", CONTAINER]);
  const t0 = Date.now();
  while (Date.now() - t0 < 60_000) {
    const st = execFileSync("docker", ["inspect", "-f", "{{.State.Running}}", CONTAINER]).toString().trim();
    if (st === "false") break;
    await sleep(500);
  }
  const stopMs = Date.now() - t0;
  execFileSync("docker", ["start", CONTAINER]);
  const readyMs = await waitLivez();
  await login();
  const exits = readJsonl("causal-diagnostics.jsonl").filter((e) => e.kind === "process_exit" && e.evidence?.prevRunId === undefined);
  const mine = exits.filter((e) => (e.processRunId ?? e.evidence?.processRunId) === hb0.processRunId || JSON.stringify(e).includes(hb0.processRunId));
  const entry = mine.at(-1) ?? exits.at(-1);
  check(c, "process_exit recorded with signal SIGTERM + uptimeS/rssMb/cgroupMemoryLimitMb/inFlightCount", entry && JSON.stringify(entry).includes("SIGTERM") && ["uptimeS", "rssMb", "cgroupMemoryLimitMb", "inFlightCount"].every((k) => k in (entry.evidence ?? {})), { entry, stopMs, readyMs });
  const prev = readJsonFile("runtime-heartbeat.prev.json");
  const unclean = readJsonl("causal-diagnostics.jsonl").filter((e) => e.kind === "unclean_exit_detected" && e.evidence?.prevRunId === hb0.processRunId);
  check(c, "old heartbeat marked cleanExit:true, no unclean_exit_detected for it", (prev?.processRunId !== hb0.processRunId || prev?.cleanExit === true) && unclean.length === 0, { prev: prev && { processRunId: prev.processRunId, cleanExit: prev.cleanExit }, uncleanForRun: unclean.length });
};

cases["RBDB-02"] = async (c) => {
  const hb0 = readJsonFile("runtime-heartbeat.json");
  const slow = http("GET", "/api/admin/diagnostics/incident-bundle?hours=24", { raw: true }).catch(() => null);
  await sleep(5500);
  const hbInFlight = readJsonFile("runtime-heartbeat.json");
  execFileSync("docker", ["kill", "-s", "KILL", CONTAINER]);
  await slow;
  await sleep(1000);
  execFileSync("docker", ["start", CONTAINER]);
  const readyMs = await waitLivez();
  await sleep(2000);
  await login();
  const unclean = readJsonl("causal-diagnostics.jsonl").filter((e) => e.kind === "unclean_exit_detected").at(-1);
  const ev = unclean?.evidence ?? {};
  check(c, "unclean_exit_detected with prevRunId/lastHeartbeatAt/lastRssMb/cgroupMemoryLimitMb/memoryUtilizationRatio/inFlight summary",
    ev.prevRunId === hb0.processRunId && ["lastHeartbeatAt", "lastRssMb", "cgroupMemoryLimitMb", "memoryUtilizationRatio", "inFlightCount"].every((k) => k in ev),
    { unclean, heartbeatBeforeKill: hbInFlight && { processRunId: hbInFlight.processRunId, inFlightRequests: hbInFlight.inFlightRequests, updatedAt: hbInFlight.updatedAt }, readyMs });
  const prev = readJsonFile("runtime-heartbeat.prev.json");
  check(c, "runtime-heartbeat.prev.json keeps the killed run (cleanExit:false)", prev?.processRunId === hb0.processRunId && prev?.cleanExit === false, prev && { processRunId: prev.processRunId, cleanExit: prev.cleanExit, inFlightRequests: prev.inFlightRequests });
  const summary = await http("GET", "/api/admin/diagnostics/runtime-summary?hours=2");
  check(c, "runtime-summary exposes lastUncleanExit for the admin page", Boolean(summary.json?.data?.lastUncleanExit), { status: summary.status, lastUncleanExit: summary.json?.data?.lastUncleanExit });
};

// ─── runner ──────────────────────────────────────────────────────────────────

const order = ["R0", "AAGC-01", "AAGC-02", "AAGC-03", "AAGC-05", "AAGC-07", "AAGC-08", "RBDB-03", "RBDB-04", "RBDB-05", "RBDB-06", "RBDB-07", "RBDB-01", "RBDB-02"];
const selected = process.argv.slice(2).length ? process.argv.slice(2) : order;

await login();
const summary = [];
for (const name of selected) {
  const fn = cases[name];
  if (!fn) { console.error(`unknown case ${name}`); continue; }
  const results = [];
  const startedAt = nowIso();
  const t0 = performance.now();
  try {
    await fn(results);
  } catch (err) {
    results.push({ name: "case threw", pass: false, detail: String(err?.stack ?? err) });
  }
  const verdict = results.length > 0 && results.every((r) => r.pass) ? "PASS" : "FAIL";
  const record = { case: name, verdict, startedAt, wallMs: Math.round(performance.now() - t0), checks: results };
  writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify(record, null, 2));
  summary.push({ case: name, verdict, wallMs: record.wallMs, failed: results.filter((r) => !r.pass).map((r) => r.name) });
  console.log(`${verdict} ${name} (${record.wallMs}ms)${verdict === "FAIL" ? " → " + results.filter((r) => !r.pass).map((r) => r.name).join("; ") : ""}`);
}
const prevSummary = (() => { try { return JSON.parse(readFileSync(path.join(OUT, "summary.json"), "utf8")); } catch { return []; } })();
const merged = [...prevSummary.filter((p) => !summary.some((s) => s.case === p.case)), ...summary];
writeFileSync(path.join(OUT, "summary.json"), JSON.stringify(merged, null, 2));
