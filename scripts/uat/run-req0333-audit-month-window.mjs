#!/usr/bin/env node
/**
 * REQ-0333 audit month-window UAT driver.
 * Starts an isolated Docker stack with the 2C/4Gi gate overlay, attaches the
 * stability sentinel + process continuity gate, then runs the site-scale
 * probe, regression tests and the inject-event-lag negative control inside a
 * 2C/4Gi constrained container. Prints and writes sanitized evidence only.
 */
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { promisify } from "node:util";
import { ensureWebuiBootstrapToken } from "../smoke/ensure-webui-bootstrap-token.mjs";
import {
  captureProcessContinuityHttp,
  evaluateProcessContinuity
} from "./lib/process-continuity-gate.mjs";

import { checkProject, verifyAbort, verifyMatrix, verifySentinel, verifyStackWindow } from "./lib/req0333-window.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../..");
const IMAGE = process.env.UAT_IMAGE || "project-lucy:uat-req0319";
const PROJECT = process.env.UAT_COMPOSE_PROJECT || "lucy-uat-req0333";
const WEB = (process.env.UAT_WEBUI || "http://127.0.0.1:55192").replace(/\/+$/, "");
const MCP = (process.env.UAT_MCP || "http://127.0.0.1:57912/mcp").replace(/\/+$/, "");
const OUT = process.env.UAT_OUT || path.join(repoRoot, "inbox/req0333-uat");
let secretDir = process.env.UAT_SECRET_DIR || "";
let ownsSecretDir = false;
let ownsStack = false;
let activeSentinel;
const OWNER_ID = process.env.UAT_OWNER_ID || "owner";
const OWNER_PASSWORD = process.env.UAT_OWNER_PASSWORD || "req0333-owner-password-1";
const SENTINEL = path.join(here, "stability-sentinel.mjs");
const COMPOSE = [
  "compose",
  "-f", "deploy/compose/docker-compose.sqlite-demo.yml",
  "-f", "deploy/compose/docker-compose.customer-stability.yml",
  "-f", "scripts/uat/lib/req0333-window.yml",
  "-p", PROJECT
];
const results = [];
const session = { cookie: "" };
const execFileAsync = promisify(execFile);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertPermitsCleared(snapshot, label) {
  assert(snapshot && Number.isInteger(snapshot.running) && Number.isInteger(snapshot.waiting),
    `${label}: permit snapshot fields missing`);
  assert(snapshot.running === 0 && snapshot.waiting === 0,
    `${label}: permit leak ${JSON.stringify(snapshot)}`);
}

/** Seed the scale audit baseline (200k rows in the 30-day window) into the
 * Compose stack's audit DB BEFORE the sentinel/probes start, so seed write
 * contention is not attributed to the 720h request path. */
function seedStackScaleAuditRows() {
  const container = `${PROJECT}-lucy-1`;
  const active = Number(docker(["exec", container, "node", "-e",
    "const D=require('/app/node_modules/better-sqlite3');const db=new D('/data/lucy/.ktx-ui/audit.sqlite',{readonly:true});" +
    "console.log(db.prepare(\"SELECT count(*) n FROM access_log WHERE request_id LIKE 'uat-scale-%' AND ts >= ?\").get(new Date(Date.now()-30*86400000).toISOString()).n);db.close();"
  ]).trim());
  assert(Number.isSafeInteger(active) && active >= 0, "invalid scale preflight");
  if (active >= 200000) return `existing window rows=${active}`;
  const out = execFileSync("node", [
    "scripts/uat/seed-scale-audit-rows.mjs", "--container", container, "--i-know-this-writes-container"
  ], {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: 1_800_000,
    maxBuffer: 64 * 1024 * 1024,
    env: {
      ...process.env,
      LUCY_DEMO_WEBUI_HOST_PORT: new URL(WEB).port,
      UAT_HEALTH_URL: `${WEB}/api/health`,
      UAT_WINDOW_ROWS: "200000",
      UAT_HISTORY_ROWS: "0"
    }
  });
  return out.split("\n").filter(Boolean).slice(-3).join(" | ");
}

function checkpointStackAuditDb() {
  return docker([
    "exec", `${PROJECT}-lucy-1`, "node", "-e",
    "const D=require('/app/node_modules/better-sqlite3');const db=new D('/data/lucy/.ktx-ui/audit.sqlite');console.log('checkpoint',JSON.stringify(db.pragma('wal_checkpoint(PASSIVE)')));db.close();"
  ]).trim();
}

function ensureStackAuditIndexes() {
  return docker([
    "exec", `${PROJECT}-lucy-1`, "node", "-e",
    "const D=require('/app/node_modules/better-sqlite3');const db=new D('/data/lucy/.ktx-ui/audit.sqlite');db.exec('CREATE INDEX IF NOT EXISTS idx_al_ts ON access_log(ts); CREATE INDEX IF NOT EXISTS idx_al_ts_duration ON access_log(ts, duration_ms);');const n=db.prepare(\"SELECT COUNT(*) c FROM sqlite_master WHERE type='index' AND name IN ('idx_al_ts','idx_al_ts_duration')\").pluck().get();db.close();console.log('stack-audit-indexes='+n);"
  ]).trim();
}

function stackCoveringIndexPlan() {
  const out = docker([
    "exec", `${PROJECT}-lucy-1`, "node", "-e",
    "const D=require('/app/node_modules/better-sqlite3');const db=new D('/data/lucy/.ktx-ui/audit.sqlite',{readonly:true});const rows=db.prepare('EXPLAIN QUERY PLAN SELECT COUNT(*) AS cnt FROM access_log INDEXED BY idx_al_ts_duration WHERE ts >= ?').all(new Date(Date.now()-30*86400000).toISOString());console.log(JSON.stringify(rows));db.close();"
  ]).trim();
  return JSON.parse(out).map((row) => String(row.detail ?? ""));
}

async function waitForStackQuiescence(deadlineMs = 150_000) {
  const started = Date.now();
  let snapshot = null;
  const history = [];
  while (Date.now() - started < deadlineMs) {
    const health = await api("/api/health", { timeoutMs: 8_000 });
    const el = health.body?.data?.eventLoop;
    snapshot = { status: health.status, p99Ms: el?.p99Ms ?? null, maxMs: el?.maxMs ?? null };
    history.push({ elapsedMs: Date.now() - started, ...snapshot });
    await writeFile(path.join(OUT, "quiescence.json"), JSON.stringify(history) + "\n");
    if (health.status === 200 && health.body?.ok === true &&
      Number.isFinite(el?.p99Ms) && el.p99Ms <= 50 &&
      Number.isFinite(el?.maxMs) && el.maxMs <= 200) {
      return { waitedMs: Date.now() - started, eventLoop: { p99Ms: el.p99Ms, maxMs: el.maxMs } };
    }
    await sleep(1_000);
  }
  throw new Error(`stack quiescence timeout: ${JSON.stringify(snapshot)}`);
}

async function queryStackMonthWindow(tag) {
  const started = performance.now();
  const response = await api(
    "/api/admin/audit/turns?traceSchema=1&source=all&hours=720&accessClass=all&limit=50&offset=0",
    { timeoutMs: 30_000 }
  );
  return {
    tag,
    status: response.status,
    ms: Math.round(performance.now() - started),
    code: response.body?.error?.code ?? null,
    total: response.body?.data?.total ?? null,
    totalExact: response.body?.data?.totalExact ?? null,
    partialScan: response.body?.data?.partialScan ?? null
  };
}

function sanitizeLog(text) {
  return String(text ?? "")
    .replace(/readToken=[^&\s"]+/g, "readToken=<redacted>")
    .replace(/Bearer\s+[A-Za-z0-9._~+\/-]{16,}/g, "Bearer <redacted>")
    .replace(/(cookie|set-cookie)\s*[:=]\s*[^\r\n]+/gi, "$1: <redacted>");
}

async function cleanupStackAndSecrets() {
  let cleanupError = null;
  try {
    if (activeSentinel?.exitCode === null && !activeSentinel.killed) activeSentinel.kill("SIGTERM");
    if (ownsStack) compose(["down"], { timeout: 120_000 });
  } catch (error) {
    cleanupError = error;
  }
  if (ownsSecretDir) {
    try {
      await rm(secretDir, { recursive: true, force: true });
    } catch (error) {
      cleanupError = cleanupError ?? error;
    }
  }
  return cleanupError;
}

function composeEnv() {
  return {
    ...process.env,
    LUCY_SQLITE_DEMO_IMAGE: IMAGE,
    LUCY_SQLITE_DEMO_SECRET_DIR: secretDir,
    LUCY_SQLITE_DEMO_WEBUI_HOST_PORT: new URL(WEB).port,
    LUCY_SQLITE_DEMO_PROXY_HOST_PORT: new URL(MCP).port
  };
}

function compose(args, options = {}) {
  return execFileSync("docker", [...COMPOSE, ...args], {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: options.timeout ?? 180_000,
    maxBuffer: 64 * 1024 * 1024,
    env: composeEnv()
  });
}

function docker(args, options = {}) {
  return execFileSync("docker", args, {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: options.timeout ?? 900_000,
    maxBuffer: 128 * 1024 * 1024,
    env: options.env ?? composeEnv()
  });
}

function dockerAsync(args, options = {}) {
  return execFileAsync("docker", args, {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: options.timeout ?? 900_000,
    maxBuffer: 128 * 1024 * 1024,
    env: options.env ?? composeEnv()
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function api(pathName, init = {}) {
  const headers = {
    "content-type": "application/json",
    ...(session.cookie ? { cookie: session.cookie } : {}),
    ...(init.headers ?? {})
  };
  try {
    const response = await fetch(`${WEB}${pathName}`, {
      ...init,
      headers,
      signal: AbortSignal.timeout(init.timeoutMs ?? 30_000)
    });
    const text = await response.text();
    let body = null;
    try { body = JSON.parse(text); } catch { body = null; }
    const setCookie = response.headers.getSetCookie?.().map((value) => value.split(";")[0]).filter(Boolean).join("; ");
    if (setCookie) session.cookie = setCookie;
    return { status: response.status, body, text };
  } catch (error) {
    return { status: 0, body: null, text: String(error) };
  }
}

async function waitForHealth(deadlineMs = 180_000) {
  const started = Date.now();
  while (Date.now() - started < deadlineMs) {
    const [live, ready, health] = await Promise.all([
      fetch(`${WEB}/api/livez`, { signal: AbortSignal.timeout(5_000) }).then((r) => r.status).catch(() => 0),
      fetch(`${WEB}/api/readyz`, { signal: AbortSignal.timeout(5_000) }).then((r) => r.status).catch(() => 0),
      api("/api/health", { timeoutMs: 8_000 })
    ]);
    if (live === 200 && ready === 200 && health.status === 200 && health.body?.ok === true) return health.body;
    await sleep(1_000);
  }
  throw new Error("stack health timeout");
}

async function login() {
  const token = (await readFile(path.join(secretDir, "webui-bootstrap-token"), "utf8")).trim();
  const bootstrap = await api("/api/auth/bootstrap", {
    method: "POST",
    headers: { "x-lucy-bootstrap-token": token },
    body: JSON.stringify({ adminId: OWNER_ID, displayName: "REQ0333 Owner", password: OWNER_PASSWORD })
  });
  if (bootstrap.status === 200 || bootstrap.status === 201) return;
  const loginResponse = await api("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ adminId: OWNER_ID, password: OWNER_PASSWORD })
  });
  assert(loginResponse.status === 200, `owner login failed: HTTP ${loginResponse.status}`);
}

function parseJsonLines(text) {
  return text
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => {
      try { return JSON.parse(line); } catch { return null; }
    })
    .filter(Boolean);
}

function disposable(command) {
  return [...COMPOSE, "run", "--rm", "--no-deps", "--entrypoint", "sh", "window-probe", "-c", command];
}

function probeArgs(flags) {
  return disposable(`cd /app/webui && node --import tsx server/__tests__/fixtures/req0314-turns-probe.mjs ${flags}`);
}

async function runProbe(name, flags) {
  const started = performance.now();
  let stdout = "";
  let stderr = "";
  let exitCode = 0;
  try {
    const result = await dockerAsync(probeArgs(flags));
    stdout = result.stdout ?? "";
    stderr = result.stderr ?? "";
  } catch (error) {
    exitCode = typeof error.code === "number" ? error.code : 1;
    stdout = error.stdout ?? "";
    stderr = error.stderr ?? String(error);
  }
  const logText = sanitizeLog(stdout + (stderr ? `\n[stderr]\n${stderr}` : ""));
  const logFile = `${name}.log`;
  await writeFile(path.join(OUT, logFile), logText, "utf8");
  const sha256 = createHash("sha256").update(logText).digest("hex");
  return {
    exitCode,
    durationMs: Math.round(performance.now() - started),
    records: parseJsonLines(stdout),
    logFile,
    sha256
  };
}

function answersOf(records) {
  return records.flatMap((record) =>
    (record.answer ?? []).map((answer) => ({
      window: record.window,
      phase: record.phase,
      parallel: record.parallel,
      accessClass: record.accessClass,
      maxLagMs: record.maxLagMs ?? 0,
      beforeSettle: record.beforeSettle,
      afterSettle: record.afterSettle,
      ...answer
    }))
  );
}

async function record(caseId, fn) {
  const started = performance.now();
  try {
    const detail = await fn();
    results.push({ caseId, status: "PASS", durationMs: Math.round(performance.now() - started), detail });
    console.log(`[req0333] PASS ${caseId}`);
  } catch (error) {
    const message = sanitizeLog(error instanceof Error ? error.message : String(error));
    results.push({ caseId, status: "FAIL", durationMs: Math.round(performance.now() - started), detail: message });
    console.error(`[req0333] FAIL ${caseId}: ${message}`);
  }
}

async function main() {
  await mkdir(OUT, { recursive: true });
  if (!secretDir) {
    secretDir = await mkdtemp(path.join(os.tmpdir(), `req0333-secrets-${PROJECT}-`));
    ownsSecretDir = true;
  }
  await ensureWebuiBootstrapToken(secretDir);
  const label = "label=com.docker.compose.project=" + PROJECT;
  checkProject({project: PROJECT, reuse: process.env.UAT_REUSE_PROJECT,
    containers: docker(["ps", "-aq", "--filter", label]),
    volumes: docker(["volume", "ls", "-q", "--filter", label])});
  ownsStack = true;
  compose(["up", "-d", "--no-build"]);
  await waitForHealth();
  await login();
  const capacity = docker(["inspect", `${PROJECT}-lucy-1`, "--format", "{{.HostConfig.Memory}} {{.HostConfig.NanoCpus}}"]).trim();
  assert(capacity === "4294967296 2000000000", "expected 2C/4Gi before seeding");
  const seedStarted = performance.now();
  const seedSummary = seedStackScaleAuditRows();
  const seedIndexes = ensureStackAuditIndexes();
  const seedCheckpoint = checkpointStackAuditDb();
  const quiesced = await waitForStackQuiescence();
  console.log(`[req0333] stack scale audit seeded in ${Math.round(performance.now() - seedStarted)}ms; quiesced in ${quiesced.waitedMs}ms`);
  const continuityBefore = await captureProcessContinuityHttp({ baseUrl: WEB, cookie: session.cookie, sinceMs: Date.now() });

  const sentinelOut = path.join(OUT, "sentinel-summary.json");
  const sentinelLog = path.join(OUT, "sentinel.jsonl");
  const sentinelStarted = performance.now();
  const sentinelSince = Date.now();
  const { spawn } = await import("node:child_process");
  const sentinel = spawn("node", [
    SENTINEL, "--mode=gate", "--base-url", WEB, "--interval-ms=1000",
    "--login-every=600", "--continuity-mode=http", "--out", sentinelOut, "--log", sentinelLog, "--quiet"
  ], {
    cwd: repoRoot,
    env: {
      ...process.env,
      LUCY_MCP_URL: MCP,
      LUCY_SENTINEL_ADMIN_ID: OWNER_ID,
      LUCY_SENTINEL_ADMIN_PASSWORD: OWNER_PASSWORD
    }
  });
  activeSentinel = sentinel;
  let sentinelStderr = "";
  sentinel.stderr.on("data", (chunk) => { sentinelStderr += chunk.toString(); });
  const sentinelDone = new Promise((resolve) => sentinel.on("close", (code, signal) => resolve({ code, signal })));
  let sentinelExit = null;
  let sentinelSummary = null;

  await record("UAT-0333-R0", async () => {
    const livez = await fetch(`${WEB}/api/livez`);
    const readyz = await fetch(`${WEB}/api/readyz`);
    assert(livez.status === 200 && readyz.status === 200, `probes failed: livez=${livez.status} readyz=${readyz.status}`);
    const health = await api("/api/health");
    assert(health.status === 200 && health.body?.ok === true, `health not ok: ${health.text.slice(0, 160)}`);
    const container = `${PROJECT}-lucy-1`;
    const limits = docker(["inspect", container, "--format", "{{.HostConfig.Memory}} {{.HostConfig.NanoCpus}}"]).trim().split(/\s+/).map(Number);
    assert(limits[0] === 4 * 1024 ** 3, `memory limit=${limits[0]} (expected 4Gi)`);
    assert(limits[1] === 2_000_000_000, `cpu limit=${limits[1]} (expected 2C)`);
    assert(continuityBefore.processRunId && continuityBefore.uncleanExitCount === 0, "continuity baseline invalid");
    const lint = execFileSync("npm", ["run", "lint:uat-anti-greenwash"], { cwd: repoRoot, encoding: "utf8", timeout: 60_000 });
    assert(lint.includes("PASS"), `anti-greenwash lint did not PASS: ${lint.slice(-160)}`);
    return {
      livez: livez.status,
      readyz: readyz.status,
      memoryLimitBytes: limits[0],
      nanoCpus: limits[1],
      processRunId: continuityBefore.processRunId,
      uncleanExitCount: continuityBefore.uncleanExitCount
    };
  });

  const measureStart = Date.now();
  await record("UAT-0333-01", async () => {
    const siteScale = await runProbe("probe-site-scale-month", "--site-scale --profile-sql --day --month");
    verifyMatrix(siteScale.records, "site");
    assert(siteScale.exitCode === 0, `site-scale probe exit=${siteScale.exitCode}`);
    const monthAnswers = answersOf(siteScale.records).filter((answer) => answer.window === "month");
    assert(monthAnswers.length >= 2, `month answers=${monthAnswers.length}`);
    assert(monthAnswers.every((answer) => answer.status === 200 && answer.valid === true), "month answer not 200/valid");
    const cold = monthAnswers.filter((answer) => answer.phase === "cold").map((answer) => answer.ms);
    const warm = monthAnswers.filter((answer) => answer.phase === "warm").map((answer) => answer.ms);
    assert(cold.length >= 1 && warm.length >= 1, `month cold/warm answers missing: cold=${cold.length} warm=${warm.length}`);
    const maxMs = Math.max(...monthAnswers.map((answer) => answer.ms));
    assert(maxMs <= 5_000, `month max latency ${maxMs}ms > 5000ms`);
    const daily = await runProbe("probe-daily-month", "--daily-month");
    verifyMatrix(daily.records, "daily");
    assert(daily.exitCode === 0, `daily-month probe exit=${daily.exitCode}`);
    const dailyAnswers = answersOf(daily.records);
    assert(dailyAnswers.length >= 8, `daily-month answers=${dailyAnswers.length}`);
    assert(dailyAnswers.every((answer) => answer.status === 200 && answer.valid === true), "daily-month answer not 200/valid");
    const allRecords = [...siteScale.records, ...daily.records];
    // REQ-0333 covers the traceSchema=1 Worker path; legacy arms are recorded
    // for coverage only and run the pre-existing synchronous reader.
    const traceRecords = allRecords.filter((record) => record.window !== "month" || record.branch === "trace");
    const legacyMonthLag = allRecords
      .filter((record) => record.window === "month" && record.branch === "legacy")
      .map((record) => record.maxLagMs ?? 0);
    const maxLagMs = Math.max(...traceRecords.map((record) => record.maxLagMs ?? 0));
    assert(maxLagMs <= 1_000, `probe maxLagMs=${maxLagMs} > 1000ms`);
    const plan = stackCoveringIndexPlan();
    assert(plan.some((line) => line.includes("COVERING INDEX idx_al_ts_duration")), `stack plan unexpected: ${plan.join(" | ")}`);
    const stackCold = await queryStackMonthWindow("cold");
    const stackWarm = await queryStackMonthWindow("warm");
    verifyStackWindow(stackCold);
    verifyStackWindow(stackWarm);
    assert(stackCold.status === 200 && stackCold.code === null, `stack 720h cold HTTP ${stackCold.status} code=${stackCold.code}`);
    assert(stackWarm.status === 200 && stackWarm.code === null, `stack 720h warm HTTP ${stackWarm.status} code=${stackWarm.code}`);
    assert(stackCold.ms <= 5_000 && stackWarm.ms <= 5_000, `stack 720h latency cold=${stackCold.ms} warm=${stackWarm.ms}`);
    assert(typeof stackCold.total === "number" && typeof stackWarm.total === "number", "stack 720h total missing");
    return {
      siteScale: { exit: 0, monthColdMs: cold, monthWarmMs: warm, monthMaxMs: maxMs, answers: monthAnswers.length, sha256: siteScale.sha256 },
      dailyMonth: { exit: 0, answers: dailyAnswers.length, sha256: daily.sha256 },
      stackScale720h: {
        seed: seedSummary,
        indexes: seedIndexes,
        checkpoint: seedCheckpoint,
        quiesced,
        plan,
        cold: stackCold,
        warm: stackWarm
      },
      maxLagMs,
      legacyMonthMaxLagMs: legacyMonthLag.length ? Math.max(...legacyMonthLag) : 0
    };
  });

  await record("UAT-0333-02", async () => {
    const pair = await runProbe("probe-site-scale-pair", "--site-scale --profile-sql --day --month --pair");
    verifyMatrix(pair.records, "pair");
    assert(pair.exitCode === 0, `pair probe exit=${pair.exitCode}`);
    const pairAnswers = answersOf(pair.records);
    assert(pairAnswers.length >= 8, `pair answers=${pairAnswers.length}`);
    assert(pairAnswers.every((answer) => answer.status === 200 && answer.valid === true), "pair answer not 200/valid");
    assert(pairAnswers.every((answer) =>
      answer.beforeSettle && Number.isInteger(answer.beforeSettle.running) && Number.isInteger(answer.beforeSettle.waiting) &&
      answer.afterSettle && Number.isInteger(answer.afterSettle.running) && Number.isInteger(answer.afterSettle.waiting)
    ), "pair permit snapshot fields missing");
    const leaked = pairAnswers.filter((answer) =>
      answer.beforeSettle.running + answer.beforeSettle.waiting > 0 ||
      answer.afterSettle.running + answer.afterSettle.waiting > 0
    );
    assert(leaked.length === 0, `permit leak in ${leaked.length} pair answers`);
    let vitestStdout = "";
    let vitestExit = 0;
    try {
      const result = await dockerAsync(disposable(
        "cd /app/webui && ./node_modules/.bin/vitest run --maxWorkers=1 server/__tests__/req0314-audit-sql-pagination.test.ts server/__tests__/req0301-audit-trace-read-worker.test.ts server/__tests__/admin-audit-worker-permit.test.ts"
      ), { timeout: 900_000 });
      vitestStdout = result.stdout ?? "";
    } catch (error) {
      vitestExit = typeof error.code === "number" ? error.code : 1;
      vitestStdout = (error.stdout ?? "") + (error.stderr ?? "");
    }
    const sanitizedVitest = sanitizeLog(vitestStdout);
    await writeFile(path.join(OUT, "regression-vitest.log"), sanitizedVitest, "utf8");
    assert(vitestExit === 0, `regression vitest exit=${vitestExit}`);
    const small = await api("/api/admin/audit/turns?traceSchema=1&hours=24&accessClass=all&limit=5&offset=0&source=all");
    const big = await api("/api/admin/audit/turns?traceSchema=1&hours=720&accessClass=all&limit=5&offset=0&source=all");
    assert(small.status === 200 && small.body?.ok === true, `24h turns HTTP ${small.status}`);
    assert(big.status === 200 && big.body?.ok === true, `720h turns HTTP ${big.status}`);
    const pairCold = pairAnswers.filter((answer) => answer.window === "month" && answer.phase === "cold").map((answer) => answer.ms);
    const pairWarm = pairAnswers.filter((answer) => answer.window === "month" && answer.phase === "warm").map((answer) => answer.ms);
    return {
      pair: { exit: 0, monthColdMs: pairCold, monthWarmMs: pairWarm, answers: pairAnswers.length, permitLeaks: 0, sha256: pair.sha256 },
      regressionVitestExit: 0,
      apiSmallWindow: small.status,
      apiMonthWindow: big.status
    };
  });

  await record("UAT-0333-03", async () => {
    const negative = await runProbe("probe-inject-event-lag", "--inject-event-lag");
    assert(negative.exitCode === 1, `negative control exit=${negative.exitCode} (expected 1: probe CLI fails on HTTP 5xx)`);
    const terminal = answersOf(negative.records).find((answer) => answer.status === 503);
    const recovery = answersOf(negative.records).find((answer) => answer.phase === "recovery");
    const jobRound0 = negative.records.find((record) => record.round === 0)?.jobs?.[0];
    assert(terminal, "negative control did not return 503");
    assert(terminal.code === "AUDIT_TRACE_READ_TIMEOUT", `terminal code=${terminal.code}`);
    assert(terminal.retryAfter === "3", `retryAfter=${terminal.retryAfter}`);
    assert(jobRound0?.injectedWaits >= 1 && jobRound0?.terminal === "terminate", `job round0=${JSON.stringify(jobRound0)}`);
    const round0 = negative.records.find((record) => record.round === 0);
    assertPermitsCleared(round0?.beforeSettle, "negative before");
    assertPermitsCleared(round0?.afterSettle, "negative after");
    assert(recovery && recovery.status === 200 && recovery.valid === true, `recovery answer=${JSON.stringify(recovery)}`);
    const recoveryJob = negative.records.find((record) => record.phase === "recovery")?.jobs?.[0];
    assert(recoveryJob?.injectedWaits === 0, `recovery injectedWaits=${recoveryJob?.injectedWaits}`);
    const cancel = await runProbe("probe-cancel", "--cancel");
    assert(cancel.exitCode === 0, `cancel probe exit=${cancel.exitCode}`);
    const cancelRecord = cancel.records.find((record) => record.phase === "cancel");
    verifyAbort(cancelRecord);
    assert(cancelRecord?.aborted === true, `cancel was not observed: ${JSON.stringify(cancelRecord)}`);
    assertPermitsCleared(cancelRecord?.permitsBefore, "cancel before");
    assertPermitsCleared(cancelRecord?.permitsAfter, "cancel after");
    assert(cancelRecord?.recovery?.status === 200 && cancelRecord?.recovery?.valid === true,
      `cancel recovery invalid: ${JSON.stringify(cancelRecord?.recovery)}`);
    assert(Array.isArray(cancelRecord?.recoveryJobs) &&
      cancelRecord.recoveryJobs.some((job) => job.terminal === "outcome"), "cancel recovery job missing");
    assert(Array.isArray(cancelRecord?.cancelJobs) && cancelRecord.cancelJobs.length <= 1, "cancel triggered silent retry");
    return {
      negativeExit: 1,
      terminalStatus: terminal.status,
      terminalCode: terminal.code,
      retryAfter: terminal.retryAfter,
      injectedWaits: jobRound0.injectedWaits,
      recoveryStatus: recovery.status,
      permitsCleared: true,
      sha256: negative.sha256,
      cancel: {
        exit: 0,
        aborted: cancelRecord.aborted,
        observedStatus: cancelRecord.observedStatus,
        settleMs: cancelRecord.settleMs,
        permitsAfter: cancelRecord.permitsAfter,
        recoveryStatus: cancelRecord.recovery.status,
        recoveryJobs: cancelRecord.recoveryJobs.length,
        cancelJobs: cancelRecord.cancelJobs.length,
        sha256: cancel.sha256
      }
    };
  });

  const measureEnd = Date.now();
  const stillRunning = sentinel.exitCode === null && sentinel.signalCode === null;
  if (stillRunning) sentinel.kill("SIGTERM");
  sentinelExit = await sentinelDone;
  try { sentinelSummary = JSON.parse(await readFile(sentinelOut, "utf8")); } catch { sentinelSummary = null; }
  if (sentinelStderr.trim()) {
    await writeFile(path.join(OUT, "sentinel.stderr.log"), sanitizeLog(sentinelStderr.slice(0, 16_384)), "utf8");
  }

  await record("UAT-0333-04", async () => {
    const continuityAfter = await captureProcessContinuityHttp({
      baseUrl: WEB,
      cookie: session.cookie,
      sinceMs: continuityBefore.serverNowMs ?? Date.now()
    });
    const continuity = evaluateProcessContinuity(continuityBefore, continuityAfter);
    assert(continuity.violations.length === 0, `continuity violations: ${JSON.stringify(continuity.violations)}`);
    assert(sentinelExit.code === 0, `sentinel exit=${sentinelExit.code} signal=${sentinelExit.signal}`);
    assert(sentinelSummary?.verdict === "PASS", `sentinel verdict=${sentinelSummary?.verdict}`);
    assert(stillRunning, "sentinel exited before completion");
    verifySentinel(sentinelSummary, parseJsonLines(await readFile(sentinelLog,"utf8")),
      sentinelSince, Date.now(), measureStart, measureEnd);
    assert(sentinelSummary?.continuityVerified === true, "sentinel continuity not verified");
    const violations = sentinelSummary?.violations ?? [];
    assert(violations.length === 0, `sentinel violations: ${JSON.stringify(violations.slice(0, 3))}`);
    const probeLag = results.flatMap((item) => (typeof item.detail?.maxLagMs === "number" ? [item.detail.maxLagMs] : []));
    return {
      sentinelDurationMs: Math.round(performance.now() - sentinelStarted),
      sentinelSamples: sentinelSummary?.sampleCount ?? null,
      sentinelVerdict: sentinelSummary?.verdict,
      continuityVerified: sentinelSummary?.continuityVerified,
      processRunId: continuityAfter.processRunId,
      violations: violations.length,
      maxObservedP99Ms: sentinelSummary?.metrics?.maxObservedP99Ms ?? null,
      maxObservedEventLoopMs: sentinelSummary?.metrics?.maxObservedEventLoopMs ?? null,
      probeMaxLagMs: probeLag.length ? Math.max(...probeLag) : 0
    };
  });

  const cleanupError = await cleanupStackAndSecrets();
  if (cleanupError) {
    results.push({
      caseId: "UAT-0333-CLEANUP",
      status: "FAIL",
      durationMs: 0,
      detail: sanitizeLog(cleanupError instanceof Error ? cleanupError.message : String(cleanupError))
    });
  }

  const summary = {
    suite: "UAT-SUITE-REQ0333-AUDIT-TRACE-MONTH-WINDOW",
    generatedAt: new Date().toISOString(),
    image: IMAGE,
    webui: WEB,
    mcp: MCP,
    results
  };
  await writeFile(path.join(OUT, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  const lines = [
    "# REQ-0333 local Docker UAT",
    "",
    "| 元数据 | 内容 |",
    "| --- | --- |",
    "| 文档名称 | REQ-0333 审计月窗隔离 2C/4Gi UAT 报告 |",
    "| 文档类型 | Test Report |",
    "| 版本 | v1.0 |",
    `| 撰写日期 | ${summary.generatedAt.slice(0, 10)} |`,
    "| 撰写人 | Codex |",
    "| 委托人 | 张兴晨 |",
    "| 基于材料 | `run-req0333-audit-month-window.mjs`、`req0314-turns-probe.mjs`、`stability-sentinel.mjs` |",
    "| 适用范围 | REQ-0333 `UAT-0333-R0` + `01`–`04` 本地隔离 Docker 取证；不构成可上线结论 |",
    `| 输出位置 | ${path.join(OUT, "report.md")} |`,
    "",
    `- 时间：${summary.generatedAt}`,
    `- 镜像：${IMAGE}`,
    `- 堆栈：${WEB} , ${MCP}（2C/4Gi overlay）`,
    "",
    "| 用例 | 结果 | 耗时 ms | 摘要 |",
    "| --- | --- | ---: | --- |",
    ...results.map((item) => `| ${item.caseId} | ${item.status} | ${item.durationMs} | ${item.detail instanceof Object ? JSON.stringify(item.detail).replace(/\|/g, "\\|") : String(item.detail).replace(/\|/g, "\\|")} |`),
    ""
  ];
  await writeFile(path.join(OUT, "report.md"), lines.join("\n"), "utf8");
  const failed = results.filter((item) => item.status !== "PASS");
  console.log(`[req0333] ${results.length - failed.length}/${results.length} PASS; evidence=${OUT}`);
  process.exitCode = failed.length > 0 ? 1 : 0;
}

main().catch(async (error) => {
  console.error(sanitizeLog(error instanceof Error ? error.message : String(error)));
  await cleanupStackAndSecrets();
  process.exitCode = 2;
});
