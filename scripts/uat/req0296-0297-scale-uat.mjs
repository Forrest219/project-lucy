#!/usr/bin/env node
/**
 * REQ-0296 AAGC-04 scale arm: concurrent `GET /api/admin/audit?includeSummary=1`
 * against a ~1M-row audit.sqlite while `/api/livez` is probed every 200ms.
 *
 * Env: UAT_WEB, UAT_CONTAINER, UAT_OUT (holds .owner-password), UAT_DURATION_MS (60000),
 *      UAT_CONCURRENCY (8), UAT_TRACE=1 (UI trace path `traceSchema=1`), UAT_WINDOWS (24h,7d,30d).
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";

const WEB = process.env.UAT_WEB ?? "http://127.0.0.1:55296";
const CONTAINER = process.env.UAT_CONTAINER ?? "lucy-req0296-0297-lucy-1";
const OUT = process.env.UAT_OUT;
const DURATION_MS = Number(process.env.UAT_DURATION_MS ?? 60_000);
const CONCURRENCY = Number(process.env.UAT_CONCURRENCY ?? 8);
if (!OUT) throw new Error("UAT_OUT is required");
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (xs, p) => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};

async function login() {
  const password = readFileSync(path.join(OUT, ".owner-password"), "utf8").trim();
  const r = await fetch(`${WEB}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ adminId: "uatowner0296", password })
  });
  const cookie = (r.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  if (!cookie) throw new Error(`login failed: HTTP ${r.status}`);
  return cookie;
}

async function timed(url, init) {
  const t0 = performance.now();
  try {
    const res = await fetch(url, init);
    const text = await res.text();
    return { status: res.status, ms: Math.round(performance.now() - t0), text };
  } catch (err) {
    return { status: 0, ms: Math.round(performance.now() - t0), text: String(err) };
  }
}

function containerState() {
  const out = execFileSync("docker", ["inspect", "-f", "{{.State.StartedAt}} {{.RestartCount}} {{.State.Running}}", CONTAINER]).toString().trim();
  const [startedAt, restartCount, running] = out.split(" ");
  return { startedAt, restartCount: Number(restartCount), running: running === "true" };
}

function auditRowCount() {
  const script = `const D=require("better-sqlite3");const db=new D("/data/lucy/.ktx-ui/audit.sqlite",{readonly:true});console.log(db.prepare("select count(*) n from access_log").get().n);`;
  return Number(execFileSync("docker", ["exec", "-w", "/app/webui", CONTAINER, "node", "-e", script]).toString().trim());
}

const cookie = await login();
const rows = auditRowCount();
const stateBefore = containerState();
const TRACE = process.env.UAT_TRACE === "1";
const windows = [
  { label: "24h", days: 1 },
  { label: "7d", days: 7 },
  { label: "30d", days: 30 }
].filter((w) => (process.env.UAT_WINDOWS ?? "24h,7d,30d").split(",").includes(w.label));

const probes = [];
let running = true;
const prober = (async () => {
  while (running) {
    const r = await timed(`${WEB}/api/livez`);
    probes.push({ status: r.status, ms: r.ms });
    await sleep(200);
  }
})();

const calls = [];
const deadline = Date.now() + DURATION_MS;
const workers = Array.from({ length: CONCURRENCY }, async (_, w) => {
  let i = 0;
  while (Date.now() < deadline) {
    const win = windows[(w + i) % windows.length];
    i += 1;
    const until = new Date().toISOString();
    const since = new Date(Date.now() - win.days * 86_400_000).toISOString();
    const r = await timed(
      TRACE
        ? `${WEB}/api/admin/audit?since=${encodeURIComponent(since)}&includeProtocol=false&accessClass=all&limit=50&offset=0&traceSchema=1`
        : `${WEB}/api/admin/audit?limit=50&includeSummary=1&since=${encodeURIComponent(since)}&until=${encodeURIComponent(until)}`,
      { headers: { cookie } }
    );
    let summaryDegraded = null;
    let total = null;
    let code = null;
    try {
      const j = JSON.parse(r.text);
      summaryDegraded = j?.data?.summaryDegraded ?? null;
      total = j?.data?.total ?? null;
      code = j?.error?.code ?? null;
    } catch { /* non-json */ }
    calls.push({ window: win.label, status: r.status, ms: r.ms, summaryDegraded, total, code });
  }
});
await Promise.all(workers);
await sleep(1000);
running = false;
await prober;
const stateAfter = containerState();

const livezMs = probes.map((p) => p.ms);
const byStatus = (xs) => xs.reduce((acc, x) => ({ ...acc, [x.status]: (acc[x.status] ?? 0) + 1 }), {});
const perWindow = Object.fromEntries(windows.map((w) => {
  const xs = calls.filter((c) => c.window === w.label);
  const ok = xs.filter((c) => c.status === 200);
  return [w.label, {
    n: xs.length,
    statuses: byStatus(xs),
    errorCodes: [...new Set(xs.map((c) => c.code).filter(Boolean))],
    summaryDegraded: ok.filter((c) => c.summaryDegraded === true).length,
    p50Ms: pct(ok.map((c) => c.ms), 50),
    p95Ms: pct(ok.map((c) => c.ms), 95),
    maxMs: ok.length ? Math.max(...ok.map((c) => c.ms)) : null,
    sampleTotal: ok.find((c) => typeof c.total === "number")?.total ?? null
  }];
}));

const livez = {
  samples: probes.length,
  statuses: byStatus(probes),
  p50Ms: pct(livezMs, 50),
  p99Ms: pct(livezMs, 99),
  maxMs: Math.max(...livezMs)
};
const checks = [
  { name: "fixture ≥ 1,000,000 audit rows", pass: rows >= 1_000_000, detail: { rows } },
  { name: "/api/livez 100% 200", pass: probes.length > 0 && probes.every((p) => p.status === 200), detail: livez },
  { name: "/api/livez P99 < 200ms", pass: livez.p99Ms !== null && livez.p99Ms < 200, detail: { p99Ms: livez.p99Ms } },
  { name: "no 502 on audit calls", pass: calls.every((c) => c.status !== 502), detail: byStatus(calls) },
  { name: "no process restart", pass: stateBefore.startedAt === stateAfter.startedAt && stateBefore.restartCount === stateAfter.restartCount && stateAfter.running, detail: { stateBefore, stateAfter } }
];
const verdict = checks.every((c) => c.pass) ? "PASS" : "FAIL";
const record = {
  case: "AAGC-04",
  path: TRACE ? "trace" : "legacy",
  verdict,
  durationMs: DURATION_MS,
  concurrency: CONCURRENCY,
  auditCalls: { n: calls.length, statuses: byStatus(calls), perWindow },
  livez,
  checks
};
writeFileSync(path.join(OUT, "AAGC-04.json"), JSON.stringify(record, null, 2));
console.log(JSON.stringify({ verdict, rows, livez, auditCalls: record.auditCalls }, null, 2));
