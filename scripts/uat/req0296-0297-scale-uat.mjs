#!/usr/bin/env node
/**
 * REQ-0296 AAGC-04 scale arm: concurrent `GET /api/admin/audit?includeSummary=1`
 * against a ~1M-row audit.sqlite while `/api/livez` is probed every 200ms.
 *
 * Env: UAT_WEB, UAT_CONTAINER, UAT_OUT, UAT_DURATION_MS (60000),
 *      UAT_CONCURRENCY (default 4; cache-bust default 8), UAT_TRACE=1,
 *      UAT_CACHE_BUST=1, UAT_WINDOWS (24h,7d,30d),
 *      LUCY_DEMO_ADMIN_ID / LUCY_DEMO_ADMIN_PASSWORD / LUCY_DEMO_LOGIN_FILE.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { performance } from "node:perf_hooks";
import {
  captureProcessContinuityHttp,
  evaluateProcessContinuity,
  resolveEffectiveSinceMs,
} from "./lib/process-continuity-gate.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (xs, p) => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};

function byStatus(xs) {
  return xs.reduce((acc, x) => ({ ...acc, [x.status]: (acc[x.status] ?? 0) + 1 }), {});
}

function parseLoginFile(filePath) {
  const text = readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  const namedId = text.match(/(?:姓名|adminId|账号|登录账户|登录账号)[：:]\s*(\S+)/i)?.[1];
  const namedPw = text.match(/(?:密码|password|登录密码)[：:]\s*(\S+)/i)?.[1];
  if (namedId && namedPw) return { adminId: namedId, password: namedPw };
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length >= 2) return { adminId: lines[0], password: lines[1] };
  throw new Error("login file unparseable");
}

export function resolveAagc04Creds(env = process.env, outDir = env.UAT_OUT) {
  const envId = (env.LUCY_DEMO_ADMIN_ID || "").trim();
  const envPw = env.LUCY_DEMO_ADMIN_PASSWORD || "";
  if (envId && envPw) return { adminId: envId, password: envPw };
  const loginFile = (env.LUCY_DEMO_LOGIN_FILE || "").trim();
  if (loginFile && existsSync(loginFile)) return parseLoginFile(loginFile);
  if (!outDir) throw new Error("UAT_OUT is required when LUCY_DEMO_ADMIN_* is absent");
  return {
    adminId: "uatowner0296",
    password: readFileSync(path.join(outDir, ".owner-password"), "utf8").trim(),
  };
}

export function evaluateAagc04({
  rows,
  probes = [],
  calls = [],
  warmupFailures = [],
  continuityBefore,
  continuityAfter,
  containerBefore,
  containerAfter,
  warmup = null,
  livez: livezOverride = null,
} = {}) {
  const livezMs = probes.map((p) => p.ms);
  const livez = livezOverride ?? {
    samples: probes.length,
    statuses: byStatus(probes),
    p50Ms: pct(livezMs, 50),
    p99Ms: pct(livezMs, 99),
    maxMs: livezMs.length ? Math.max(...livezMs) : null,
  };
  const totalCalls = calls.length;
  const ok200 = calls.filter((c) => c.status === 200).length;
  const non200 = totalCalls - ok200;
  const count503 = calls.filter((c) => c.status === 503).length;
  const count5xx = calls.filter((c) => c.status >= 500).length;
  const ratio503 = totalCalls > 0 ? Math.round((count503 / totalCalls) * 10000) / 100 : 0;
  const summaryMetrics = { totalCalls, ok200, non200, count503, ratio503, count5xx };

  const continuity = evaluateProcessContinuity(continuityBefore, continuityAfter, {
    sinceMs: resolveEffectiveSinceMs(continuityBefore, continuityBefore?.sinceMs),
  });

  const checks = [
    { name: "fixture ≥ 1,000,000 audit rows", pass: rows >= 1_000_000, detail: { rows } },
    { name: "/api/livez 100% 200", pass: probes.length > 0 && probes.every((p) => p.status === 200), detail: livez },
    { name: "/api/livez P99 < 200ms", pass: livez.p99Ms !== null && livez.p99Ms < 200, detail: { p99Ms: livez.p99Ms } },
    {
      name: "audit calls 100% HTTP 200",
      pass: calls.length > 0 && non200 === 0 && warmupFailures.length === 0,
      detail: { ...summaryMetrics, warmupFailures: warmupFailures.length, statuses: byStatus(calls) },
    },
    { name: "process continuity", pass: continuity.pass === true, detail: continuity },
    {
      name: "container running stable",
      pass: Boolean(
        containerBefore &&
        containerAfter &&
        containerBefore.startedAt === containerAfter.startedAt &&
        containerBefore.restartCount === containerAfter.restartCount &&
        containerAfter.running === true,
      ),
      detail: { containerBefore, containerAfter },
    },
  ];

  const failureReasons = [];
  if (!(rows >= 1_000_000)) failureReasons.push(`fixture rows=${rows} < 1000000`);
  if (!(probes.length > 0 && probes.every((p) => p.status === 200))) {
    failureReasons.push(`livez non-200 or empty samples=${probes.length}`);
  }
  if (!(livez.p99Ms !== null && livez.p99Ms < 200)) failureReasons.push(`livez p99Ms=${livez.p99Ms}`);
  if (!(calls.length > 0 && non200 === 0)) {
    failureReasons.push(`non200=${non200} count503=${count503} ratio503=${ratio503}%`);
  }
  if (warmupFailures.length > 0) failureReasons.push(`warmupFailures=${warmupFailures.length}`);
  if (!continuity.pass) {
    failureReasons.push(`continuity FAIL: ${(continuity.violations || []).map((v) => v.rule).join(",")}`);
  }
  if (!checks[5].pass) failureReasons.push("container state changed or not running");

  const verdict = checks.every((c) => c.pass) ? "PASS" : "FAIL";
  return {
    verdict,
    failureReasons,
    summaryMetrics,
    warmup,
    livez,
    continuity,
    checks,
    statuses: byStatus(calls),
  };
}

async function login(web, creds) {
  const r = await fetch(`${web}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ adminId: creds.adminId, password: creds.password }),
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
    const retryAfter = res.headers.get("retry-after");
    return { status: res.status, ms: Math.round(performance.now() - t0), text, retryAfter };
  } catch (err) {
    return { status: 0, ms: Math.round(performance.now() - t0), text: String(err), retryAfter: null };
  }
}

function containerState(container) {
  const out = execFileSync("docker", ["inspect", "-f", "{{.State.StartedAt}} {{.RestartCount}} {{.State.Running}}", container]).toString().trim();
  const [startedAt, restartCount, running] = out.split(" ");
  return { startedAt, restartCount: Number(restartCount), running: running === "true" };
}

function auditRowCount(container) {
  const script = `const D=require("better-sqlite3");const db=new D("/data/lucy/.ktx-ui/audit.sqlite",{readonly:true});console.log(db.prepare("select count(*) n from access_log").get().n);`;
  return Number(execFileSync("docker", ["exec", "-w", "/app/webui", container, "node", "-e", script]).toString().trim());
}

function windowQuery(web, { trace, since, until }) {
  if (trace) {
    return `${web}/api/admin/audit?since=${encodeURIComponent(since)}&includeProtocol=false&accessClass=all&limit=50&offset=0&traceSchema=1`;
  }
  return `${web}/api/admin/audit?limit=50&includeSummary=1&since=${encodeURIComponent(since)}&until=${encodeURIComponent(until)}`;
}

function fixedWindow(anchorMs, days) {
  return {
    until: new Date(anchorMs).toISOString(),
    since: new Date(anchorMs - days * 86_400_000).toISOString(),
  };
}

async function warmupWindows({ web, cookie, windows, anchorMs, epoch, warmupFailures, warmupRecords }) {
  let allOk = true;
  for (const win of windows) {
    const range = fixedWindow(anchorMs, win.days);
    const r = await timed(windowQuery(web, { trace: false, ...range }), { headers: { cookie } });
    warmupRecords.push({ epoch, window: win.label, status: r.status, ms: r.ms, anchorMs });
    if (r.status !== 200) {
      warmupFailures.push({ epoch, window: win.label, status: r.status, ms: r.ms });
      allOk = false;
    }
  }
  return allOk;
}

export async function runAagc04(env = process.env) {
  const WEB = env.UAT_WEB ?? "http://127.0.0.1:55296";
  const CONTAINER = env.UAT_CONTAINER ?? "lucy-req0296-0297-lucy-1";
  const OUT = env.UAT_OUT;
  const DURATION_MS = Number(env.UAT_DURATION_MS ?? 60_000);
  const TRACE = env.UAT_TRACE === "1";
  const CACHE_BUST = env.UAT_CACHE_BUST === "1";
  const CONCURRENCY = Number(env.UAT_CONCURRENCY ?? (CACHE_BUST ? 8 : 4));
  if (!OUT) throw new Error("UAT_OUT is required");
  mkdirSync(OUT, { recursive: true });

  const creds = resolveAagc04Creds(env, OUT);
  const cookie = await login(WEB, creds);
  const rows = auditRowCount(CONTAINER);
  const stateBefore = containerState(CONTAINER);
  const runStartedAtMs = Date.now();
  const continuityBefore = await captureProcessContinuityHttp({
    baseUrl: WEB,
    cookie,
    sinceMs: runStartedAtMs,
  });
  const windows = [
    { label: "24h", days: 1 },
    { label: "7d", days: 7 },
    { label: "30d", days: 30 },
  ].filter((w) => (env.UAT_WINDOWS ?? "24h,7d,30d").split(",").includes(w.label));

  const warmupFailures = [];
  const warmupRecords = [];
  let warmup = { skipped: false, records: warmupRecords, failures: warmupFailures };
  const anchor0 = Math.floor(runStartedAtMs / 60_000) * 60_000;
  let activeAnchorMs = anchor0;
  let epoch = 0;
  let rotator = null;
  let rotatorRunning = false;

  if (TRACE) {
    warmup = { skipped: true, reason: "trace_path" };
  } else if (!CACHE_BUST) {
    const ok = await warmupWindows({
      web: WEB, cookie, windows, anchorMs: anchor0, epoch: 0, warmupFailures, warmupRecords,
    });
    if (ok) activeAnchorMs = anchor0;
    rotatorRunning = true;
    rotator = (async () => {
      while (rotatorRunning) {
        await sleep(20_000);
        if (!rotatorRunning) break;
        epoch += 1;
        const nextAnchorMs = anchor0 - epoch * 60_000;
        const warmed = await warmupWindows({
          web: WEB, cookie, windows, anchorMs: nextAnchorMs, epoch, warmupFailures, warmupRecords,
        });
        if (warmed) activeAnchorMs = nextAnchorMs;
      }
    })();
  } else {
    warmup = { skipped: true, reason: "cache_bust" };
  }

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
      let since;
      let until;
      if (CACHE_BUST || TRACE) {
        until = new Date(Date.now() + Math.floor(Math.random() * 1000)).toISOString();
        since = new Date(Date.now() - win.days * 86_400_000 - Math.floor(Math.random() * 1000)).toISOString();
      } else {
        ({ since, until } = fixedWindow(activeAnchorMs, win.days));
      }
      const r = await timed(windowQuery(WEB, { trace: TRACE, since, until }), { headers: { cookie } });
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
      if (r.status === 503) {
        const retryAfterSec = Number(r.retryAfter);
        const backoffMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0 ? retryAfterSec * 1000 : 200;
        await sleep(Math.min(backoffMs, 2_000));
      }
    }
  });
  await Promise.all(workers);
  rotatorRunning = false;
  if (rotator) await rotator;
  await sleep(1000);
  running = false;
  await prober;
  const stateAfter = containerState(CONTAINER);
  const continuityAfter = await captureProcessContinuityHttp({
    baseUrl: WEB,
    cookie,
    sinceMs: resolveEffectiveSinceMs(continuityBefore, runStartedAtMs),
  });

  const evaluated = evaluateAagc04({
    rows,
    probes,
    calls,
    warmupFailures,
    continuityBefore,
    continuityAfter,
    containerBefore: stateBefore,
    containerAfter: stateAfter,
    warmup,
  });

  const livezMs = probes.map((p) => p.ms);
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
      sampleTotal: ok.find((c) => typeof c.total === "number")?.total ?? null,
    }];
  }));

  const record = {
    case: "AAGC-04",
    path: TRACE ? "trace" : CACHE_BUST ? "cache-bust" : "legacy",
    verdict: evaluated.verdict,
    durationMs: DURATION_MS,
    concurrency: CONCURRENCY,
    cacheBust: CACHE_BUST,
    auditCalls: { n: calls.length, statuses: byStatus(calls), perWindow },
    livez: evaluated.livez,
    livezMaxMs: livezMs.length ? Math.max(...livezMs) : null,
    warmup,
    continuity: evaluated.continuity,
    summaryMetrics: evaluated.summaryMetrics,
    failureReasons: evaluated.failureReasons,
    checks: evaluated.checks,
  };
  writeFileSync(path.join(OUT, "AAGC-04.json"), JSON.stringify(record, null, 2));
  console.log(JSON.stringify({
    verdict: record.verdict,
    rows,
    livez: record.livez,
    auditCalls: record.auditCalls,
    summaryMetrics: record.summaryMetrics,
    failureReasons: record.failureReasons,
  }, null, 2));
  return evaluated.verdict === "PASS" ? 0 : 1;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  runAagc04()
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error(String(err?.stack || err));
      process.exit(1);
    });
}
