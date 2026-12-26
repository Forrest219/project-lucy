#!/usr/bin/env node
/**
 * REQ-0316 Day-0 UAT runner (S4 calibration alignment, 2026-12-26).
 * Fail-closed if REQ-0317 process-continuity-gate is missing.
 * Never prints credentials, cookies, tokens, or bootstrap secrets.
 */
import { assertIsolatedStack } from "./lib/req0316-isolation.mjs";
import { exerciseStreams } from "./lib/req0316-streams.mjs";
import { collectorVerdict, diagnosticReply, diagnosticWindow, combinedVerdict, compileEvidence, policyCommit, policyVerdict, strictPolicyVerdict, traceVerdict } from "./lib/req0316-verdicts.mjs";
import { spawn, spawnSync } from "node:child_process";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";

const here = path.dirname(fileURLToPath(import.meta.url));
const gatePath = path.join(here, "lib", "process-continuity-gate.mjs");

try {
  await access(gatePath);
} catch {
  console.error("[req0316] FAIL closed: scripts/uat/lib/process-continuity-gate.mjs is missing; refusing to skip REQ-0317 continuity checks");
  process.exit(2);
}

const {
  captureProcessContinuityHttp,
  evaluateProcessContinuity,
  resolveEffectiveSinceMs,
} = await import(gatePath);

if (typeof evaluateProcessContinuity !== "function") {
  console.error("[req0316] FAIL closed: process-continuity-gate.mjs does not export evaluateProcessContinuity");
  process.exit(2);
}

const WEB = (process.env.LUCY_DEMO_WEBUI || "http://127.0.0.1:55316").replace(/\/+$/, "");
const MCP = (process.env.LUCY_MCP_URL || "http://127.0.0.1:57916/mcp").replace(/\/+$/, "");
const CONTAINER = process.env.LUCY_DEMO_CONTAINER || "";
const OUT = process.env.LUCY_UAT_OUT || path.resolve("inbox/uat-req0316-day0");
const ROLE_RUN = (process.env.LUCY_UAT_ROLE_RUN || Date.now().toString(36)).replace(/[^A-Za-z0-9]/g, "").slice(0, 8) || "run";
const LOGIN_FILE = process.env.LUCY_DEMO_LOGIN_FILE || "";
const BOOTSTRAP_TOKEN_FILE = process.env.LUCY_BOOTSTRAP_TOKEN_FILE || "";
const MCP_QUERY_CONNECTION = "sqlite-demo";
const MCP_QUERY_MEASURES = ["orders.row_count"];
const HOST_CPU_COUNT = os.cpus().length || 1;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseLoginFile(filePath) {
  const text = readFileSync(filePath, "utf8").replace(/^﻿/, "");
  const namedId = text.match(/(?:登录账户|登录账号|姓名|adminId|账号)[：:]\s*(\S+)/i)?.[1];
  const namedPw = text.match(/(?:密码|登录密码|password)[：:]\s*(\S+)/i)?.[1];
  if (namedId && namedPw) return { adminId: namedId, password: namedPw };
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length >= 3) return { adminId: lines[0], password: lines[2] };
  if (lines.length >= 2) return { adminId: lines[0], password: lines[1] };
  throw new Error("login file unparseable");
}

function creds() {
  const envId = (process.env.LUCY_DEMO_ADMIN_ID || "").trim();
  const envPw = process.env.LUCY_DEMO_ADMIN_PASSWORD || "";
  if (envId && envPw) return { adminId: envId, password: envPw };
  if (!LOGIN_FILE) throw new Error("explicit isolated demo credentials required");
  return parseLoginFile(LOGIN_FILE);
}

function cookieFrom(res) {
  return (res.headers.getSetCookie?.() ?? []).map((c) => String(c).split(";")[0]).filter(Boolean).join("; ");
}

async function api(pathname, { method = "GET", cookie, body, headers = {}, timeoutMs = 15_000 } = {}) {
  const started = performance.now();
  try {
    const res = await fetch(`${WEB}${pathname}`, {
      method,
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = null; }
    return { status: res.status, json, text, ms: performance.now() - started, cookie: cookieFrom(res) };
  } catch (err) {
    return { status: 0, json: null, text: "", ms: performance.now() - started, error: err instanceof Error ? err.message : String(err) };
  }
}

function percentile(sorted, p) {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
  return sorted[idx];
}

function p99(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  return percentile(sorted, 0.99);
}

function summarizeMs(samples) {
  const clean = samples.filter((value) => Number.isFinite(value));
  if (!clean.length) return { n: 0, minMs: null, medianMs: null, p95Ms: null, maxMs: null };
  const sorted = [...clean].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const medianMs = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return {
    n: clean.length,
    minMs: sorted[0],
    medianMs,
    p95Ms: percentile(sorted, 0.95),
    maxMs: sorted[sorted.length - 1],
    samplesMs: clean,
  };
}

function sampleHostLoad() {
  const [load1, load5, load15] = os.loadavg();
  return {
    load1: Number(load1.toFixed(2)),
    load5: Number(load5.toFixed(2)),
    load15: Number(load15.toFixed(2)),
    cpuCount: HOST_CPU_COUNT,
    overBudget: load1 > HOST_CPU_COUNT,
    sampledAt: new Date().toISOString(),
  };
}

function combineHostLoad(start, end) {
  const maxLoad1 = Math.max(start?.load1 ?? 0, end?.load1 ?? 0);
  return {
    start: start ?? null,
    end: end ?? null,
    maxLoad1,
    cpuCount: HOST_CPU_COUNT,
    overBudget: maxLoad1 > HOST_CPU_COUNT,
  };
}

function docker(args, timeoutMs = 20_000) {
  if (!CONTAINER && args[0] !== "inspect") {
    return { status: 2, stdout: "", stderr: "LUCY_DEMO_CONTAINER unset" };
  }
  const result = spawnSync("docker", args, { encoding: "utf8", timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 });
  return { status: result.status ?? 1, stdout: result.stdout || "", stderr: result.stderr || "" };
}

function dockerAsync(args, timeoutMs = 20_000) {
  return new Promise((resolve) => {
    if (!CONTAINER && args[0] !== "inspect") {
      resolve({ status: 2, stdout: "", stderr: "LUCY_DEMO_CONTAINER unset" });
      return;
    }
    const child = spawn("docker", args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("close", (status) => {
      clearTimeout(timer);
      resolve({ status: status ?? 1, stdout, stderr });
    });
  });
}

/** Run a CommonJS script inside the container via stdin (`node -`). */
function dockerExecScript(script, { timeoutMs = 60_000 } = {}) {
  if (!CONTAINER) return { status: 2, stdout: "", stderr: "LUCY_DEMO_CONTAINER unset" };
  const result = spawnSync("docker", ["exec", "-i", CONTAINER, "node", "-"], {
    input: script,
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 16 * 1024 * 1024,
  });
  return { status: result.status ?? 1, stdout: result.stdout || "", stderr: result.stderr || "" };
}

function lastJsonLine(stdout) {
  const lines = String(stdout || "").trim().split(/\r?\n/).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try { return JSON.parse(lines[i]); } catch { /* continue */ }
  }
  return null;
}

function containerLogs(sinceMs) {
  const args = ["logs"];
  if (typeof sinceMs === "number" && Number.isFinite(sinceMs)) {
    // Filter to logs emitted in this case window so stale lines from earlier
    // runs/containers sharing the same log cannot satisfy or fail assertions.
    args.push("--since", new Date(sinceMs).toISOString());
  }
  args.push(CONTAINER);
  const row = docker(args, 30_000);
  return row.stdout + row.stderr;
}

async function loginOrBootstrap() {
  const { adminId, password } = creds();
  const login = await api("/api/auth/login", { method: "POST", body: { adminId, password } });
  if (login.status === 200 && login.cookie) return { cookie: login.cookie, adminId, via: "login" };
  if (!BOOTSTRAP_TOKEN_FILE || !existsSync(BOOTSTRAP_TOKEN_FILE)) {
    throw new Error(`login failed status=${login.status}`);
  }
  const token = (await readFile(BOOTSTRAP_TOKEN_FILE, "utf8")).trim();
  const boot = await api("/api/auth/bootstrap", {
    method: "POST",
    body: { adminId, displayName: adminId, password },
    headers: { "x-lucy-bootstrap-token": token },
  });
  if (boot.status === 200 && boot.cookie) return { cookie: boot.cookie, adminId, via: "bootstrap" };
  const retry = await api("/api/auth/login", { method: "POST", body: { adminId, password } });
  if (retry.status === 200 && retry.cookie) return { cookie: retry.cookie, adminId, via: "login-after-bootstrap" };
  throw new Error(`bootstrap/login failed boot=${boot.status} login=${retry.status}`);
}

async function issueMcpToken(cookie) {
  const issued = await api("/api/admin/agents/demo_agent/tokens", {
    method: "POST",
    cookie,
    body: { label: `uat-0316-${Date.now()}`, expires_in: "30d", device_name: "uat-0316" },
  });
  const token = issued.json?.data?.token || issued.json?.token || issued.json?.data?.secret;
  if (issued.status !== 200 || typeof token !== "string" || !token) {
    throw new Error(`token issue failed status=${issued.status}`);
  }
  return token;
}

let mcpCallSeq = 1;
async function mcpCall(bearer, method, params, id = undefined, timeoutMs = 20_000) {
  const callId = id ?? mcpCallSeq++;
  const started = performance.now();
  const res = await fetch(MCP, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${bearer}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: callId, method, params }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = null; }
  return { status: res.status, json, text, ms: performance.now() - started, session: res.headers.get("mcp-session-id") };
}

/** One legal pure-MCP data query against the frozen sqlite-demo fixture (exercises the KTX data plane). */
async function mcpQueryOnce(bearer) {
  try {
    const call = await mcpCall(bearer, "tools/call", {
      name: "lucy_query",
      arguments: { connectionId: MCP_QUERY_CONNECTION, measures: MCP_QUERY_MEASURES },
    }, undefined, 90_000);
    const result = call.json?.result;
    const rows = result?.structuredContent?.rows ?? result?.data?.rows ?? [];
    const isError = result?.isError === true;
    const values = Object.values(rows?.[0] ?? {});
    const ok = call.status === 200 && !call.json?.error && Boolean(result) && !isError
      && Array.isArray(rows) && rows.length === 1 && values.length === 1 && Number(values[0]) === 6;
    return {
      ok,
      ms: call.ms,
      status: call.status,
      isError,
      rowCount: Array.isArray(rows) ? rows.length : 0,
      errorCode: call.json?.error?.code ?? result?.data?.reason ?? null,
    };
  } catch (err) {
    return { ok: false, ms: null, status: 0, isError: false, rowCount: 0, errorCode: "fetch_failed", error: err instanceof Error ? err.message : String(err) };
  }
}

/** One legal pure-MCP catalog query; fast, stable sample for the mip-local comparison. */
async function mcpCatalogOnce(bearer) {
  try {
    const call = await mcpCall(bearer, "tools/call", { name: "lucy_catalog", arguments: {} }, undefined, 30_000);
    const result = call.json?.result;
    const isError = result?.isError === true;
    const ok = call.status === 200 && !call.json?.error && Boolean(result) && !isError;
    return {
      ok,
      ms: call.ms,
      status: call.status,
      isError,
      errorCode: call.json?.error?.code ?? result?.data?.reason ?? null,
    };
  } catch (err) {
    return { ok: false, ms: null, status: 0, isError: false, errorCode: "fetch_failed", error: err instanceof Error ? err.message : String(err) };
  }
}

function ktxMcpProcessCount() {
  if (!CONTAINER) return 0;
  const script = `
    const fs = require('fs');
    let found = 0;
    for (const name of fs.readdirSync('/proc')) {
      if (!/^\\d+$/.test(name)) continue;
      try {
        const cmd = fs.readFileSync('/proc/' + name + '/cmdline', 'utf8').replace(/\\0/g, ' ');
        if (cmd.includes('/usr/local/bin/ktx') && cmd.includes('mcp start')) found += 1;
      } catch {}
    }
    console.log(JSON.stringify({ ktxMcpProcesses: found }));
  `;
  const res = dockerExecScript(script, { timeoutMs: 30_000 });
  const parsed = lastJsonLine(res.stdout);
  return Number(parsed?.ktxMcpProcesses ?? 0);
}

async function isKtxMcpProcessAlive() {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (ktxMcpProcessCount() > 0) return true;
    await sleep(500);
  }
  return false;
}

async function sampleMcpCalls(fn, n = 5) {
  const attempts = [];
  const okSamples = [];
  for (let i = 0; i < n; i += 1) {
    let row;
    try {
      row = await fn();
    } catch (err) {
      row = { ok: false, ms: null, status: 0, isError: false, errorCode: "fetch_failed", error: err instanceof Error ? err.message : String(err) };
    }
    attempts.push(row);
    if (row.ok && Number.isFinite(row.ms)) okSamples.push(row.ms);
    if (i + 1 < n) await sleep(100);
  }
  const summary = summarizeMs(okSamples);
  return {
    n,
    okCount: attempts.filter((row) => row.ok).length,
    allOk: attempts.length === n && attempts.every((row) => row.ok),
    ...summary,
    attempts,
  };
}

async function mcpBaseline(bearer) {
  const init = await mcpCall(bearer, "initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "uat-0316", version: "0" },
  }, 1);
  const queries = await sampleMcpCalls(() => mcpCatalogOnce(bearer), 5);
  return { init, queries, ok: init.status === 200 && queries.allOk };
}

async function readDiagnosticState(cookie) {
  const res = await api("/api/admin/ops-step-uat/diagnostic-state", { cookie, timeoutMs: 5_000 });
  if (res.status !== 200) return null;
  return res.json?.data ?? null;
}

async function waitForDiagnosticState(cookie, predicate, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await readDiagnosticState(cookie);
    if (last && predicate(last)) return last;
    await sleep(500);
  }
  return null;
}

async function waitForDiagnosticReady(cookie, timeoutMs = 45_000) {
  return waitForDiagnosticState(
    cookie,
    (state) => state.inFlight === false && state.backgroundEnabled === false && state.cooldownRemainingMs === 0
      && Number.isSafeInteger(state.skippedInFlight) && Number.isFinite(state.lastFinishedAt),
    timeoutMs
  );
}

async function waitForHealth(predicate, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await api("/api/health");
    if (predicate(last)) return last;
    await sleep(500);
  }
  return last;
}

function readReplaceBudget() {
  const row = docker(["exec", CONTAINER, "node", "-e", "const fs=require('fs'); const p='/data/lucy/.ktx-ui/webui-replace-budget.json'; try { process.stdout.write(fs.readFileSync(p,'utf8')); } catch { process.stdout.write(''); }"]);
  return row.stdout || "";
}

function writeReplaceBudget(raw) {
  if (!raw) {
    docker(["exec", CONTAINER, "node", "-e", "try { require('fs').unlinkSync('/data/lucy/.ktx-ui/webui-replace-budget.json'); } catch {}"]);
    return;
  }
  docker(["exec", CONTAINER, "node", "-e", `require('fs').writeFileSync('/data/lucy/.ktx-ui/webui-replace-budget.json', ${JSON.stringify(raw)})`]);
}

function readHeartbeat() {
  const row = docker(["exec", CONTAINER, "node", "-e", "const fs=require('fs'); const hb=JSON.parse(fs.readFileSync('/data/lucy/.ktx-ui/runtime-heartbeat.json','utf8')); console.log(JSON.stringify({pid:hb.pid,processRunId:hb.processRunId}));"]);
  try {
    return JSON.parse(String(row.stdout || "").trim().split("\n").pop());
  } catch {
    return null;
  }
}

function readServingGeneration() {
  if (!CONTAINER) return null;
  const row = docker(["exec", CONTAINER, "sh", "-c", 'file=/data/lucy/.ktx-ui/field-exposure/serving-generation.json; if [ -f "$file" ]; then cat "$file"; fi']);
  const raw = String(row.stdout || "").trim();
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

function readLivenessProgress() {
  if (!CONTAINER) return null;
  const row = docker(["exec", CONTAINER, "node", "-e", "(async()=>{const r=await fetch('http://127.0.0.1:5174/api/internal/liveness-progress'); process.stdout.write(await r.text());})().catch(e=>{process.stderr.write(String(e&&e.message||e));process.exit(1)})"]);
  try { return JSON.parse(String(row.stdout || "").trim()); } catch { return null; }
}

function readRemainingTraces(prefix) {
  const row = docker([
    "exec", CONTAINER, "node", "-e",
    `const Database=require('/app/webui/node_modules/better-sqlite3'); try { const db=new Database('/data/lucy/.ktx-ui/audit.sqlite',{readonly:true}); console.log(db.prepare("SELECT COUNT(*) AS n FROM trace_events WHERE trace_id GLOB '${prefix}*'").get().n); } catch (e) { process.stdout.write(''); }`,
  ], 20_000);
  const value = row.stdout.trim();
  return row.status === 0 && /^\d+$/.test(value) ? Number(value) : null;
}

// Only after recording the purge observation, remove this run's synthetic
// rows in indexed, bounded transactions. Never wipe a previous run's rows.
function cleanupSeed(prefix) {
  const result = dockerExecScript(`
    const Database = require('/app/webui/node_modules/better-sqlite3');
    const db = new Database('/data/lucy/.ktx-ui/audit.sqlite', { fileMustExist: true });
    const pattern = '${prefix}*';
    const remove = db.prepare("DELETE FROM trace_events WHERE id IN (" +
      "SELECT id FROM trace_events INDEXED BY idx_trace_events_trace " +
      "WHERE trace_id GLOB ? AND span_id GLOB ? LIMIT 250)");
    let deleted = 0;
    for (let i = 0; i < 200; i++) {
      const n = remove.run(pattern, '${prefix}span-*').changes;
      deleted += n;
      if (n === 0) break;
    }
    db.close();
    console.log(JSON.stringify({ deleted }));
  `);
  return { deleted: lastJsonLine(result.stdout)?.deleted ?? null, remaining: readRemainingTraces(prefix) };
}

async function waitForCleanEventLoop(maxWaitMs = 130_000) {
  const startedAt = Date.now();
  let last = null;
  while (Date.now() - startedAt < maxWaitMs) {
    const health = await api("/api/health", { timeoutMs: 3_000 });
    const eventLoop = health.json?.data?.eventLoop ?? null;
    last = { status: health.status, eventLoop };
    const maxMs = eventLoop?.maxMs;
    const p99Ms = eventLoop?.p99Ms;
    if (health.status === 200 && Number.isFinite(maxMs) && Number.isFinite(p99Ms) && maxMs < 50 && p99Ms < 50) {
      return { clean: true, waitedMs: Date.now() - startedAt, baseline: last };
    }
    await sleep(2_000);
  }
  return { clean: false, waitedMs: Date.now() - startedAt, baseline: last };
}

async function continuityWindow(cookie, sinceMs) {
  const before = await captureProcessContinuityHttp({
    baseUrl: WEB,
    cookie,
    sinceMs: resolveEffectiveSinceMs(null, sinceMs),
  });
  return {
    before,
    async finish() {
      const after = await captureProcessContinuityHttp({
        baseUrl: WEB,
        cookie,
        sinceMs: resolveEffectiveSinceMs(before, sinceMs),
      });
      return { before, after, evaluated: evaluateProcessContinuity(before, after, { sinceMs: resolveEffectiveSinceMs(before, sinceMs) }) };
    },
  };
}

const report = {
  suite: "UAT-SUITE-REQ0316-RUNTIME-STALL-WATCHDOG",
  startedAt: new Date().toISOString(),
  web: WEB,
  mcp: MCP,
  container: CONTAINER || null,
  hostLoadInitial: sampleHostLoad(),
  cases: {},
};

function record(id, verdict, detail) {
  report.cases[id] = { verdict, ...detail };
  console.log(JSON.stringify({ id, verdict, summary: detail.summary || "" }));
}

async function caseR0(cookie, bearer) {
  const hostLoad = sampleHostLoad();
  const livez = await api("/api/livez");
  const readyz = await api("/api/readyz");
  const version = await api("/api/version");
  const health = await api("/api/health");
  const sinceMs = Date.now();
  const before = await captureProcessContinuityHttp({ baseUrl: WEB, cookie, sinceMs });
  const mcp = await mcpBaseline(bearer);
  const after = await captureProcessContinuityHttp({
    baseUrl: WEB,
    cookie,
    sinceMs: resolveEffectiveSinceMs(before, sinceMs),
  });
  const continuity = evaluateProcessContinuity(before, after, { sinceMs: resolveEffectiveSinceMs(before, sinceMs) });
  const ok = livez.status === 200 && readyz.status === 200 && version.status === 200
    && health.status === 200 && version.json?.data?.gitDirty === false && Boolean(version.json.data.gitSha)
    && Boolean(before.processRunId) && before.uncleanExitCount === 0
    && mcp.ok && continuity.pass;
  record("UAT-0316-R0", ok ? "PASS" : "FAIL", {
    summary: `livez=${livez.status} readyz=${readyz.status} mcpN=${mcp.queries.n} medianMs=${mcp.queries.medianMs === null ? "null" : mcp.queries.medianMs.toFixed(1)} p95Ms=${mcp.queries.p95Ms === null ? "null" : mcp.queries.p95Ms.toFixed(1)} runId=${before.processRunId || "missing"} load1=${hostLoad.load1}/${hostLoad.cpuCount}`,
    hostLoad,
    livez: livez.status,
    readyz: readyz.status,
    version: version.status,
    versionData: version.json?.data ?? null,
    healthStatus: health.json?.data?.status ?? null,
    eventLoopAtR0: health.json?.data?.eventLoop ?? null,
    mcpInitMs: mcp.init.ms,
    mcpBaseline: mcp.queries,
    continuity,
  });
  return { ok, baseline: mcp.queries };
}

async function case01(cookie, bearer) {
  if (!CONTAINER) {
    record("UAT-0316-01", "BLOCKED", { summary: "LUCY_DEMO_CONTAINER unset" });
    return;
  }
  const hostLoad = sampleHostLoad();
  const sinceMs = Date.now();
  const win = await continuityWindow(cookie, sinceMs);
  const hb = readHeartbeat();
  if (!hb || !hb.pid || !hb.processRunId) {
    record("UAT-0316-01", "FAIL", { summary: "heartbeat unreadable", hostLoad });
    return;
  }
  const pid = hb.pid;
  const runId = hb.processRunId;
  const previousBudget = readReplaceBudget();
  const now = Date.now();
  const seededNextAllowedAtMs = now + 25 * 60_000;
  const budget = JSON.stringify({
    attempts: [now - 3_000, now - 2_000, now - 1_000],
    lastPid: pid,
    lastReason: "uat-0316-budget-seed",
    nextAllowedAtMs: seededNextAllowedAtMs,
  });
  let hold = false;
  let recovered = false;
  let termKill = false;
  let afterPid = null;
  let afterRun = null;
  let livezOk = false;
  let livezUnavailableMs = null;
  let cooldownBudgetMs = null;
  let postRecoveryMcp = null;
  let postRecoveryAdmin = null;
  let continuity = null;
  const liveSamples = [];
  let sigstopAt = null;
  let sigcontAt = null;
  let livezRecoveredAt = null;
  try {
    writeReplaceBudget(budget);
    docker(["exec", CONTAINER, "node", "-e", `process.kill(${Number(pid)}, 'SIGSTOP')`]);
    sigstopAt = Date.now();
    const holdDeadline = Date.now() + 18_000;
    while (Date.now() < holdDeadline) {
      const t0 = Date.now();
      const live = await api("/api/livez", { timeoutMs: 1_500 });
      liveSamples.push({ atMs: t0, status: live.status, ms: live.ms });
      const logs = containerLogs(sinceMs);
      if (logs.includes("webui-replace: budget_denied_hold")) { hold = true; break; }
      await sleep(500);
    }
    sigcontAt = Date.now();
    docker(["exec", CONTAINER, "node", "-e", `try { process.kill(${Number(pid)}, 'SIGCONT'); } catch {}`]);
    const recoverDeadline = Date.now() + 12_000;
    while (Date.now() < recoverDeadline) {
      const t0 = Date.now();
      const live = await api("/api/livez", { timeoutMs: 2_000 });
      liveSamples.push({ atMs: t0, status: live.status, ms: live.ms });
      if (live.status === 200) { livezRecoveredAt = Date.now(); break; }
      await sleep(500);
    }
    const logDeadline = Date.now() + 12_000;
    while (Date.now() < logDeadline) {
      const logs = containerLogs(sinceMs);
      if (logs.includes("webui-replace: recovered_during_cooldown")) { recovered = true; break; }
      await sleep(500);
    }
    // REQ-0316 S4 calibration: after recovery, verify the pure MCP main path is
    // immediately usable (the freeze must not leave the data plane unavailable).
    postRecoveryAdmin = Boolean((await readDiagnosticState(cookie)));
    postRecoveryMcp = await mcpQueryOnce(bearer);
    const logs = containerLogs(sinceMs);
    hold = logs.includes("webui-replace: budget_denied_hold");
    recovered = logs.includes("webui-replace: recovered_during_cooldown");
    termKill = /webui-replace: (TERM|KILL) pid=/.test(logs);
    const nextAllowedMatch = /budget_denied_hold[^\n]*nextAllowedAtMs=(\d+)/.exec(logs);
    const nextAllowedAtMs = nextAllowedMatch ? Number(nextAllowedMatch[1]) : seededNextAllowedAtMs;
    cooldownBudgetMs = Number.isFinite(nextAllowedAtMs) && sigstopAt !== null
      ? Math.max(0, nextAllowedAtMs - sigstopAt)
      : seededNextAllowedAtMs - now;
    const hbAfter = readHeartbeat();
    afterPid = hbAfter?.pid ?? null;
    afterRun = hbAfter?.processRunId ?? null;
    continuity = await win.finish();
    livezOk = liveSamples.some((row) => row.status === 200);
    if (sigstopAt !== null && livezRecoveredAt !== null) {
      livezUnavailableMs = Math.max(0, livezRecoveredAt - sigstopAt);
    } else if (sigstopAt !== null && sigcontAt !== null) {
      livezUnavailableMs = Math.max(0, sigcontAt - sigstopAt);
    }
  } finally {
    docker(["exec", CONTAINER, "node", "-e", `try { process.kill(${Number(pid)}, 'SIGCONT'); } catch {}`]);
    writeReplaceBudget(previousBudget);
  }
  const freezeWithinBudget = livezUnavailableMs !== null && cooldownBudgetMs !== null && livezUnavailableMs < cooldownBudgetMs;
  const injectedFreezeMs = sigcontAt !== null && sigstopAt !== null ? sigcontAt - sigstopAt : null;
  const extraRecoveryMs = livezRecoveredAt !== null && sigcontAt !== null ? livezRecoveredAt - sigcontAt : null;
  const ok = postRecoveryAdmin && livezRecoveredAt !== null && hold && recovered && !termKill && afterPid === pid && afterRun === runId
    && continuity?.evaluated?.pass && postRecoveryMcp?.ok === true && freezeWithinBudget;
  record("UAT-0316-01", ok ? "PASS" : "FAIL", {
    summary: `hold=${hold} recovered=${recovered} termKill=${termKill} pid=${pid}->${afterPid} freezeMs=${livezUnavailableMs} budgetMs=${cooldownBudgetMs} postMcp=${postRecoveryMcp?.ok}`,
    hostLoad,
    hold, recovered, termKill, pid, afterPid, runId, afterRun,
    sigstopAtMs: sigstopAt, sigcontAtMs: sigcontAt, livezRecoveredAtMs: livezRecoveredAt,
    injectedFreezeMs, extraRecoveryMs, postRecoveryAdmin,
    livezUnavailableMs, cooldownBudgetMs, freezeWithinBudget,
    livezOk, liveSamples,
    postRecoveryMcp,
    continuity: continuity?.evaluated ?? null,
  });
}

async function case03(cookie, bearer) {
  if (!CONTAINER) {
    record("UAT-0316-03", "BLOCKED", { summary: "LUCY_DEMO_CONTAINER unset" });
    return;
  }
  const hostLoad = sampleHostLoad();
  const sinceMs = Date.now();
  const win = await continuityWindow(cookie, sinceMs);
  const cleanWindow = await waitForCleanEventLoop(130_000);
  const prefix = "uat0316-" + ROLE_RUN + "-" + Date.now() + "-";
  const seed = docker(["exec", CONTAINER, "node", "-e", `
    const Database = require('/app/webui/node_modules/better-sqlite3');
    const db = new Database('/data/lucy/.ktx-ui/audit.sqlite');
    const auto = db.pragma('auto_vacuum', { simple: true });
    const bytes = db.pragma("page_count", { simple: true }) * db.pragma("page_size", { simple: true });
    const insertTrace = db.prepare("INSERT INTO trace_events (trace_id, span_id, span_type, actor_kind, status, started_at, created_at) VALUES (?, ?, 'query', 'agent', 'ok', ?, ?)");
    const old = new Date(Date.now() - 400 * 86400000).toISOString();
    const tx = db.transaction(() => {
      for (let i = 0; i < 50000; i++) insertTrace.run('${prefix}' + i, '${prefix}span-' + i, old, old);
    });
    try { tx(); } catch (err) {
      console.log(JSON.stringify({ ok: false, auto, error: String(err && err.message || err) }));
      process.exit(0);
    }
    const n = db.prepare("SELECT COUNT(*) AS n FROM trace_events WHERE trace_id GLOB '${prefix}*'").get().n;
    console.log(JSON.stringify({ ok: n === 50000, auto, bytes, inserted: n }));
  `], 120_000);
  let seedJson = null;
  try { seedJson = JSON.parse(seed.stdout.trim().split("\n").pop()); } catch { seedJson = { ok: false, raw: seed.stdout.slice(0, 200), stderr: seed.stderr.slice(0, 200) }; }

  const healthSamples = [];
  let stopHealth = false;
  const healthLoop = (async () => {
    while (!stopHealth) {
      const t0 = Date.now();
      const health = await api("/api/health", { timeoutMs: 2_500 });
      const eventLoop = health.json?.data?.eventLoop ?? null;
      healthSamples.push({
        atMs: t0,
        status: health.status,
        ms: health.ms,
        eventLoopMaxMs: Number.isFinite(eventLoop?.maxMs) ? eventLoop.maxMs : null,
        eventLoopP99Ms: Number.isFinite(eventLoop?.p99Ms) ? eventLoop.p99Ms : null,
      });
      await sleep(200);
    }
  })();

  const probePromise = dockerAsync(["exec", CONTAINER, "node", "-e", `
    const samples = [];
    const until = Date.now() + 18000;
    (async () => {
      while (Date.now() < until) {
        const started = Date.now();
        try {
          const res = await fetch('http://127.0.0.1:5174/api/internal/liveness-progress');
          samples.push({ status: res.status, ms: Date.now() - started });
          await res.arrayBuffer();
        } catch {
          samples.push({ status: 0, ms: Date.now() - started });
        }
        await new Promise((r) => setTimeout(r, 200));
      }
      console.log(JSON.stringify(samples));
    })();
  `], 40_000);

  let purgeCalls = 0;
  let purgeErrors = 0;
  let purgeTriggered = false;
  const purgeDeadline = Date.now() + 12_000;
  while (Date.now() < purgeDeadline) {
    let call = null;
    try {
      call = await mcpCatalogOnce(bearer);
    } catch {
      call = { ok: false };
    }
    purgeCalls += 1;
    if (!call.ok) purgeErrors++;
    if (purgeCalls === 1 || purgeCalls % 5 === 0) {
      const remaining = readRemainingTraces(prefix);
      if (remaining !== null && remaining < 50000) { purgeTriggered = true; break; }
    }
    await sleep(200 + (call.ok ? 0 : 100));
  }

  const probeRes = await probePromise;
  let samples = [];
  try { samples = JSON.parse(String(probeRes.stdout || "").trim().split("\n").pop()); } catch { samples = []; }
  stopHealth = true;
  await healthLoop;

  const finalRemaining = readRemainingTraces(prefix);
  const remainingRows = finalRemaining === null ? null : finalRemaining;
  purgeTriggered = purgeTriggered || (remainingRows !== null && remainingRows < 50000);
  const hostLoadEnd = sampleHostLoad();
  const hostLoadCombined = combineHostLoad(hostLoad, hostLoadEnd);
  const latencies = samples.filter((s) => s.status === 200).map((s) => s.ms);
  const logs = containerLogs(sinceMs);
  const dbstat = /dbstat/i.test(logs);
  // Startup may emit the one allowed warning before R0. This is a fresh,
  // isolated container. Count all its logs and keep the per-case count too.
  const lifetime = docker(["logs", CONTAINER], 30_000);
  const vacuumWarns = lifetime.status === 0
    ? ((lifetime.stdout + lifetime.stderr).match(/purge skips incremental_vacuum/g) || []).length : null;
  const continuity = await win.finish();
  const p99Ms = p99(latencies);
  const clientMaxMs = latencies.length ? Math.max(...latencies) : null;
  const eventLoopMaxes = healthSamples.map((row) => row.eventLoopMaxMs).filter((v) => v !== null);
  const serverEventLoopMaxMs = eventLoopMaxes.length ? Math.max(...eventLoopMaxes) : null;
  const eventLoopP99s = healthSamples.map((row) => row.eventLoopP99Ms).filter((v) => v !== null);
  const serverEventLoopP99Ms = eventLoopP99s.length ? Math.max(...eventLoopP99s) : null;

  const baseDetail = {
    hostLoad,
    hostLoadEnd,
    hostLoadCombined,
    cleanEventLoopWindow: cleanWindow,
    seed: seedJson,
    autoVacuum: seedJson?.auto ?? null,
    purge: { calls: purgeCalls, errors: purgeErrors, triggered: purgeTriggered, remaining: remainingRows },
    p99Ms,
    clientMaxMs,
    probeSampleCount: samples.length,
    probe200Count: latencies.length,
    serverEventLoopMaxMs,
    serverEventLoopP99Ms,
    healthSampleCount: healthSamples.length,
    vacuumWarns,
    cleanup: cleanupSeed(prefix),
    purgeFailed: logs.includes("lazy trace purge failed"),
    purgeWindowWarns: (logs.match(/purge skips incremental_vacuum/g) || []).length,
    dbstat,
    confirmedStall: /confirmed_stall/.test(logs),
    healthFailures: healthSamples.filter(r => r.status !== 200).length,
    samples, healthSamples,
    continuity: continuity.evaluated,
  };

  const result = traceVerdict(baseDetail);
  record("UAT-0316-03", result.verdict, {
    modeVerdict: result.modeVerdict,
    ...(result.verdict === "BLOCKED" ? { blockedReason: seedJson?.auto !== 0 ? "legacy_mode_missing" : "trace_evidence_missing" } : {}),
    summary: `autoVacuum=${seedJson?.auto} purgeTriggered=${purgeTriggered} remaining=${remainingRows} clientP99=${p99Ms} clientMax=${clientMaxMs} serverEventLoopMax=${serverEventLoopMaxMs} vacuumWarns=${vacuumWarns} load1Max=${hostLoadCombined.maxLoad1}/${HOST_CPU_COUNT}`,
    hostLoadPolluted: result.verdict !== "PASS" && hostLoadCombined.overBudget,
    ...baseDetail,
  });
}

function readAccessYamlBackup() {
  return dockerExecScript(`
    const fs = require('fs');
    const crypto = require('crypto');
    const p = '/data/lucy/webui/config/access.yaml';
    const backup = '/data/lucy/.ktx-ui/uat0316-access-backup.yaml';
    const raw = fs.readFileSync(p, 'utf8');
    fs.writeFileSync(backup, raw, { mode: 0o600 });
    console.log(JSON.stringify({
      sha256: crypto.createHash('sha256').update(raw).digest('hex'),
      bytes: Buffer.byteLength(raw),
      hasUat0316: /uat0316_/.test(raw)
    }));
  `, { timeoutMs: 30_000 });
}

function batchWriteBulkRoles(roleRun) {
  return dockerExecScript(`
    const fs = require('fs');
    const crypto = require('crypto');
    const YAML = require('/app/webui/node_modules/yaml');
    const p = '/data/lucy/webui/config/access.yaml';
    const raw = fs.readFileSync(p, 'utf8');
    const cfg = YAML.parse(raw) || {};
    cfg.roles = cfg.roles && typeof cfg.roles === 'object' ? cfg.roles : {};
    const roleIds = [];
    for (let i = 0; i < 500; i += 1) {
      const suffix = String(i).padStart(3, '0');
      const roleId = 'uat0316_${roleRun}_r' + suffix;
      roleIds.push(roleId);
      cfg.roles[roleId] = {
        description: 'REQ-0316 UAT bulk row policy #' + suffix,
        permission_model_version: 2,
        allow: {
          connections: ['sqlite-demo'],
          tableSelectors: [{
            connection: 'sqlite-demo',
            schema: 'main',
            names: ['orders'],
            row_access: 'scoped',
            row_policy: { predicates: [{ field: 'region', op: 'eq', value: 'East' }] }
          }],
          tools: ['data_catalog_list', 'data_query_run']
        }
      };
    }
    cfg.users = Array.isArray(cfg.users) ? cfg.users : [];
    const userId = 'uat0316_batch_agent_${roleRun}';
    cfg.users = cfg.users.filter((user) => user && user.id !== userId);
    cfg.users.push({
      id: userId,
      name: 'REQ-0316 UAT bulk policy agent',
      enabled: true,
      roles: roleIds,
      tokens: []
    });
    const out = YAML.stringify(cfg);
    const tmp = p + '.uat0316-batch.tmp';
    fs.writeFileSync(tmp, out, { mode: 0o600 });
    fs.renameSync(tmp, p);
    const verify = YAML.parse(fs.readFileSync(p, 'utf8'));
    const count = Object.keys(verify.roles || {}).filter((id) => id.startsWith('uat0316_${roleRun}_r')).length;
    const userCount = (verify.users || []).filter((u) => u && u.id === userId).length;
    console.log(JSON.stringify({
      rolesAdded: count,
      userAdded: userCount,
      bytes: Buffer.byteLength(out),
      sha256: crypto.createHash('sha256').update(out).digest('hex')
    }));
  `, { timeoutMs: 60_000 });
}

function restoreAccessYamlBackup() {
  return dockerExecScript(`
    const fs = require('fs');
    const crypto = require('crypto');
    const p = '/data/lucy/webui/config/access.yaml';
    const backup = '/data/lucy/.ktx-ui/uat0316-access-backup.yaml';
    const raw = fs.readFileSync(backup);
    const tmp = p + '.uat0316-restore.tmp';
    fs.writeFileSync(tmp, raw, { mode: 0o600 });
    fs.renameSync(tmp, p);
    try { fs.unlinkSync(backup); } catch {}
    const text = raw.toString('utf8');
    console.log(JSON.stringify({
      sha256: crypto.createHash('sha256').update(raw).digest('hex'),
      bytes: raw.length,
      uat0316RoleLines: (text.match(/^  uat0316_/gm) || []).length,
      hasUat0316: /uat0316_/.test(text)
    }));
  `, { timeoutMs: 30_000 });
}

function countUat0316RolesInAccessYaml() {
  return dockerExecScript(`
    const fs = require('fs');
    const text = fs.readFileSync('/data/lucy/webui/config/access.yaml', 'utf8');
    const YAML = require('/app/webui/node_modules/yaml');
    const cfg = YAML.parse(text) || {};
    const roleIds = Object.keys(cfg.roles || {}).filter((id) => id.startsWith('uat0316_'));
    const userIds = (cfg.users || []).filter((u) => u && typeof u.id === 'string' && u.id.startsWith('uat0316_')).map((u) => u.id);
    console.log(JSON.stringify({ roleCount: roleIds.length, userIds }));
  `, { timeoutMs: 30_000 });
}

async function triggerPolicyCommitAndSampleLivez(cookie) {
  const liveSamples = [];
  let stop = false;
  const liveLoop = (async () => {
    while (!stop) {
      const t0 = Date.now();
      const row = await api("/api/livez", { timeoutMs: 3_000 });
      liveSamples.push({ atMs: t0, status: row.status, ms: row.ms });
      await sleep(40);
    }
  })();
  const compileStartedAt = Date.now();
  const put = await api("/api/connections/sqlite-demo/enabled-tables", {
    method: "PUT",
    cookie,
    body: { enabledTables: ["orders", "people"], dryRun: false },
    timeoutMs: 120_000,
  });
  const compileFinishedAt = Date.now();
  await sleep(800);
  stop = true;
  await liveLoop;
  const during = liveSamples.filter((row) => row.atMs >= compileStartedAt - 100 && row.atMs <= compileFinishedAt + 500);
  const latencies = during.filter((row) => row.status === 200).map((row) => row.ms);
  return {
    put: policyCommit(put),
    compileStartedAt,
    compileFinishedAt,
    sampleCount: during.length,
    okCount: latencies.length,
    p99Ms: p99(latencies),
    maxMs: latencies.length ? Math.max(...latencies) : null,
    samples: during,
  };
}

async function collectLiveCompile(cookie, sample, processRunId, before) {
  const params = new URLSearchParams({ kind: "policy_compile", processRunId,
    sinceMs: String(sample.compileStartedAt), limit: "100" });
  const deadline = Date.now() + 15_000;
  let diagnostic;
  do {
    const state = await readDiagnosticState(cookie);
    const causal = await api("/api/admin/diagnostics/causal?" + params, { cookie, timeoutMs: 5_000 });
    const evidence = compileEvidence(causal.json?.data?.entries, {
      processRunId, sinceMs: sample.compileStartedAt, untilMs: sample.compileFinishedAt,
      policyVersion: state?.policyVersion, previousVersion: before?.policyVersion,
      compileGeneration: state?.compileGeneration,
    });
    diagnostic = { ...evidence, status: causal.status, currentGeneration: state?.compileGeneration ?? null };
    if (diagnostic.complete) break;
    await sleep(500);
  } while (Date.now() < deadline);
  return diagnostic;
}

// v1.1. Measure real pure-MCP guard entries separately from responses and
// from proof hits. Use six workers, below the eight in-flight slots and
// 60-call question budget, without changing admission or retrying refusals.
async function strictLoad(cookie, bearer) {
  const before = await readDiagnosticState(cookie);
  const sinceMs = Date.now();
  const start = performance.now();
  const requests = [];
  await Promise.all(Array.from({ length: 6 }, async (_, worker) => {
    for (let round = 0; round < 8; round++) {
      const sentMs = performance.now() - start;
      const result = await mcpQueryOnce(bearer);
      requests.push({ worker, round, sentMs, ...result });
    }
  }));
  const untilMs = Date.now();
  const after = await readDiagnosticState(cookie);
  return { sinceMs, untilMs, requests, before: before?.guardCatalog, after: after?.guardCatalog,
    policyBefore: before?.policyVersion, policyAfter: after?.policyVersion };
}

// Observe ordinary and post-WAL revalidation with an actual HTTP proxy and
// disposable upstream. A different runtime tree must not attest this image.
function strictHttpCases(version) {
  const gitSha = version?.gitSha;
  if (!/^[0-9a-f]{40}$/.test(gitSha) || version.gitDirty !== false) return null;
  const cwd = path.resolve(here, "../../webui");
  const diff = spawnSync("git", ["diff", "--quiet", gitSha, "--", "server", ":(exclude)server/__tests__"], { cwd });
  if (diff.status !== 0) return { gitSha, treeMatches: false };
  const filename = "server/__tests__/mcp-proxy-execution-stale.test.ts";
  const output = path.resolve(OUT, "proxy-tests.internal.json");
  if (existsSync(output)) throw new Error("fresh Vitest path required");
  const run = spawnSync("node_modules/.bin/vitest", ["run", filename, "--testTimeout", "30000",
    "--reporter=json", "--outputFile=" + output], { cwd, timeout: 150_000,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR } });
  if (!existsSync(output)) return null;
  const result = JSON.parse(readFileSync(output, "utf8"));
  const assertions = result.testResults.flatMap(t => t.assertionResults);
  const direct = assertions.find(r => r.title.startsWith("REQ-0316 exercises the strict file guard"));
  const rows = assertions
    .filter(r => r.title.startsWith("P1-70 real HTTP "))
    .map(r => ({ mode: r.title.match(/\(([a-z_-]+)\)$/)?.[1], status: r.status, ms: r.duration }));
  return { gitSha, treeMatches: true, exitCode: run.status, success: result.success, rows,
    direct: { status: direct?.status, sentMs: direct?.meta?.sentMs, elapsedMs: direct?.meta?.elapsedMs } };
}

async function case04(cookie, bearer) {
  const strict = process.env.LUCY_UAT_SC04 !== "v1.0";
  let load = null;
  const hostLoad = sampleHostLoad();
  const sinceMs = Date.now();
  const win = await continuityWindow(cookie, sinceMs);
  const preHealth = await api("/api/health");
  const preCommit = await readDiagnosticState(cookie);
  const preBatchPolicyVersion = preCommit?.policyVersion ?? preHealth.json?.data?.policy?.policyVersion ?? null;
  const servingGenBefore = readServingGeneration();
  const lpBefore = readLivenessProgress();
  let backup = null;
  let batch = null;
  let compileSample = null;
  let compileDiagnostic = { entries: 0, maxSliceMs: null, origins: [] };
  let guardBefore = null;
  let guardAfter = null;
  let guardProbe = null;
  let cleanup = null;
  let error = null;

  try {
    const backupRes = readAccessYamlBackup();
    backup = lastJsonLine(backupRes.stdout) ?? { error: backupRes.stderr.slice(0, 200) };
    if (!backup || !backup.sha256) throw new Error(`access.yaml backup failed: ${JSON.stringify(backup).slice(0, 160)}`);
    const batchRes = batchWriteBulkRoles(ROLE_RUN);
    batch = lastJsonLine(batchRes.stdout) ?? { error: batchRes.stderr.slice(0, 200) };
    if (!batch || batch.error || batch.rolesAdded !== 500) {
      throw new Error(`batch access.yaml write failed: ${JSON.stringify(batch).slice(0, 200)}`);
    }
    compileSample = await triggerPolicyCommitAndSampleLivez(cookie);
    compileDiagnostic = await collectLiveCompile(cookie, compileSample, win.before.processRunId, preCommit);
    guardBefore = (await readDiagnosticState(cookie))?.guardCatalog ?? null;
    guardProbe = await mcpQueryOnce(bearer);
    guardAfter = (await readDiagnosticState(cookie))?.guardCatalog ?? null;
    if (strict) load = await strictLoad(cookie, bearer);
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  } finally {
    try {
      if (!backup?.sha256) throw new Error("no verified access backup");
      const restoreRes = restoreAccessYamlBackup();
      const restored = lastJsonLine(restoreRes.stdout);
      const commitAttempts = [];
      let postCleanupPut = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        postCleanupPut = await api("/api/connections/sqlite-demo/enabled-tables", {
          method: "PUT",
          cookie,
          body: { enabledTables: ["orders", "people"], dryRun: false },
          timeoutMs: 180_000,
        });
        commitAttempts.push(policyCommit(postCleanupPut));
        if (postCleanupPut.status === 200) break;
        await sleep(1000);
      }
      let postPolicyVersion = null;
      const versionDeadline = Date.now() + 60_000;
      while (Date.now() < versionDeadline) {
        postPolicyVersion = (await readDiagnosticState(cookie))?.policyVersion ?? null;
        if (preBatchPolicyVersion === null || postPolicyVersion === preBatchPolicyVersion) break;
        await sleep(1000);
      }
      const residualRes = countUat0316RolesInAccessYaml();
      const residual = lastJsonLine(residualRes.stdout) ?? { roleCount: null, userIds: null };
      cleanup = {
        restored,
        restoreShaMatchesBackup: Boolean(backup?.sha256 && restored?.sha256 === backup.sha256),
        commitStatus: postCleanupPut?.status ?? 0,
        commitAttempts,
        residualRoles: residual.roleCount,
        residualUsers: residual.userIds,
        postPolicyVersion,
        policyVersionRestored: preBatchPolicyVersion !== null && postPolicyVersion === preBatchPolicyVersion,
      };
    } catch (err) {
      cleanup = { error: err instanceof Error ? err.message : String(err), residualRoles: null };
    }
  }

  const servingGenAfter = readServingGeneration();
  const lpAfter = readLivenessProgress();
  const hostLoadEnd = sampleHostLoad();
  const hostLoadCombined = combineHostLoad(hostLoad, hostLoadEnd);
  const postPolicyVersion = cleanup?.postPolicyVersion ?? null;
  const generationConsistent = Boolean(
    servingGenBefore?.generationId
    && servingGenAfter?.generationId === servingGenBefore.generationId
    && lpBefore?.processGeneration !== undefined
    && lpAfter?.processGeneration === lpBefore.processGeneration
  );
  const continuity = await win.finish();
  const generationObserved = Boolean(servingGenBefore?.generationId && servingGenAfter?.generationId
    && Number.isInteger(lpBefore?.processGeneration) && Number.isInteger(lpAfter?.processGeneration));
  const detail = {
    error, batch, compile: compileSample, compileDiagnostic,
    maxSliceMs: compileDiagnostic.maxSliceMs, guardBefore, guardAfter, guardProbe,
    cacheHitRate: null, generationObserved,
    hostLoad,
    hostLoadEnd,
    hostLoadCombined,
    backup: backup ? { sha256: backup.sha256, bytes: backup.bytes, hasUat0316: backup.hasUat0316 } : null,
    generation: {
      servingBefore: servingGenBefore,
      servingAfter: servingGenAfter,
      processGenerationBefore: lpBefore?.processGeneration ?? null,
      processGenerationAfter: lpAfter?.processGeneration ?? null,
      policyVersionBefore: preBatchPolicyVersion,
      policyVersionAfter: postPolicyVersion,
      consistent: generationConsistent,
    },
    cleanup,
    continuity: continuity.evaluated,
  };
  if (strict) {
    const version = report.cases["UAT-0316-R0"].versionData;
    detail.contract = "v1.1";
    detail.load = load;
    detail.gitSha = version.gitSha;
    detail.httpCases = strictHttpCases(version);
  }
  const result = strict ? strictPolicyVerdict(detail) : policyVerdict(detail);
  record("UAT-0316-04", result.verdict, {
    ...detail, ...result,
    summary: "compile=" + result.compileVerdict + " maxSliceMs=" + detail.maxSliceMs
      + " gaps=" + result.gaps.join(",") + " failures=" + result.failures.join(","),
  });
}

// Select exclusively the current wave's server-issued operation IDs via the
// unique audit index. A refused GET, HTML error or stale stream cannot qualify.
async function readDisconnects(operations, sinceMs) {
  const script = `
    const Database = require('/app/webui/node_modules/better-sqlite3');
    const db = new Database('/data/lucy/.ktx-ui/audit.sqlite', { readonly: true });
    const ids = ${JSON.stringify(operations)};
    const stmt = db.prepare("SELECT count(*) AS n FROM access_log WHERE operation_id IN (" +
      ids.map(() => '?').join(',') + ") AND ingress_kind='stream' AND tool='GET' AND outcome='error' " +
      "AND error_detail='subscription_closed_before_finish' AND ts >= ?");
    console.log(JSON.stringify(stmt.get(...ids, ${JSON.stringify(new Date(sinceMs).toISOString())})));
    db.close();
  `;
  let n = null;
  for (let i = 0; i < 10; i++) {
    const row = dockerExecScript(script, { timeoutMs: 5_000 });
    if (row.status !== 0) return null;
    n = lastJsonLine(row.stdout)?.n ?? null;
    if (n === operations.length) break;
    await sleep(500);
  }
  return n;
}

function caseLogs(sinceMs) {
  const row = docker(["logs", "--timestamps", "--since", new Date(sinceMs).toISOString(), CONTAINER], 30_000);
  return row.status === 0 ? row.stdout + "\n" + row.stderr : null;
}

async function case05(cookie, bearer) {
  const sinceMs = Date.now();
  const win = await continuityWindow(cookie, sinceMs);
  const detail = { sinceMs, hostLoad: sampleHostLoad(), paused: false };
  const original = await readDiagnosticState(cookie);
  async function setBackground(enabled) {
    const res = await api("/api/admin/ops-step-uat/background", {
      method: "POST", cookie, body: { enabled }, timeoutMs: 20_000
    });
    return res.status === 200 && res.json?.ok === true &&
      (await readDiagnosticState(cookie))?.backgroundEnabled === enabled;
  }
  async function trigger(holdMs) {
    return diagnosticReply(await api("/api/admin/ops-step-uat/diagnostic", {
      method: "POST", cookie, timeoutMs: 8_000,
      body: { steps: ["probe_execution"], holdMs, lifecycle: "production" },
    }));
  }
  async function settle(before) {
    return waitForDiagnosticState(cookie, state => state.inFlight === false &&
      state.backgroundEnabled === false && state.lastFinishedAt > before.lastFinishedAt, 20_000);
  }
  try {
    if (typeof original?.backgroundEnabled === "boolean") {
      detail.paused = !original.backgroundEnabled || await setBackground(false);
      if (detail.paused) {
        detail.streams = await exerciseStreams(init => fetch(MCP, {
          ...init, redirect: "error", headers: { ...init.headers, authorization: "Bearer " + bearer }
        }), readDisconnects);
        const ready = await waitForDiagnosticReady(cookie);
        if (ready) {
          const startMs = Date.now();
          const start = performance.now();
          const replies = await Promise.all(Array.from({ length: 5 }, () => trigger(4_000)));
          const elapsedMs = performance.now() - start;
          const opId = replies.find(r => r.opId)?.opId;
          const end = opId ? await settle(ready) : null;
          const logs = caseLogs(startMs);
          detail.burst = { replies, elapsedMs, before: ready.skippedInFlight, after: end?.skippedInFlight,
            evidence: diagnosticWindow(logs, opId, startMs, Date.now()) };
          // No retry: a busy slot is a first-class BLOCKED injection.
          const idle = end && await waitForDiagnosticReady(cookie);
          if (idle) {
            const timeoutStart = Date.now();
            const reply = await trigger(8_000);
            const settled = reply.opId && await settle(idle);
            detail.timeout = { reply, evidence: settled
              ? diagnosticWindow(caseLogs(timeoutStart), reply.opId, timeoutStart, Date.now()) : null };
          }
        }
      }
    }
  } finally {
    if (typeof original?.backgroundEnabled === "boolean") {
      detail.restored = original.backgroundEnabled ? await setBackground(true)
        : (await readDiagnosticState(cookie))?.backgroundEnabled === false;
    }
  }
  detail.continuity = (await win.finish()).evaluated;
  detail.untilMs = Date.now();
  const logs = caseLogs(sinceMs);
  detail.warnings = logs ? (logs.match(/MaxListenersExceededWarning/g) ?? []).length : null;
  const checked = collectorVerdict(detail);
  record("UAT-0316-05", checked.verdict, { ...detail, ...checked,
    summary: "serverClosed=" + detail.streams?.waves.map(r => r.serverClosed).join(",") +
      " warnings=" + detail.warnings + " failures=" + checked.failures.join(",") + " gaps=" + checked.gaps.join(",") });
}

function mipNoRegression(baseline, candidate) {
  if (!baseline || !candidate || !Number.isFinite(baseline.medianMs) || !Number.isFinite(candidate.medianMs)) return null;
  const budgetMs = baseline.medianMs < 500
    ? Math.max(baseline.medianMs * 0.2, 150)
    : baseline.medianMs * 0.2;
  const deltaMs = candidate.medianMs - baseline.medianMs;
  return {
    baselineMedianMs: baseline.medianMs,
    candidateMedianMs: candidate.medianMs,
    deltaMs,
    budgetMs,
    noRegression: deltaMs <= budgetMs,
  };
}

async function case06(cookie, bearer, baseline) {
  const hostLoad = sampleHostLoad();
  const sinceMs = Date.now();
  const win = await continuityWindow(cookie, sinceMs);
  const restoreDataQa = () => {
    if (!CONTAINER) return;
    docker(["exec", CONTAINER, "node", "-e", `
      const fs = require('fs');
      for (const p of ['/data/lucy/webui/config/data-qa-instructions.md', '/app/webui/config/data-qa-instructions.md']) {
        try { if (fs.existsSync(p + '.uat0316bak')) fs.renameSync(p + '.uat0316bak', p); } catch {}
      }
    `]);
  };
  let qa = {};
  let before404 = 0;
  let after404 = 0;
  let businessOk = 0;
  let getStatuses = [];
  let auditBefore = null;
  let auditAfter = null;
  let lint = { status: 1 };
  let mipCandidate = null;
  let continuity = null;
  try {
    // Same-identity, same-query pure-MCP comparison in the normal config state.
    mipCandidate = await sampleMcpCalls(() => mcpCatalogOnce(bearer), 5);
    if (CONTAINER) {
      docker(["exec", CONTAINER, "node", "-e", `
        const fs = require('fs');
        for (const p of ['/data/lucy/webui/config/data-qa-instructions.md', '/app/webui/config/data-qa-instructions.md']) {
          try { fs.renameSync(p, p + '.uat0316bak'); } catch {}
        }
      `]);
    }
    const probeToken = await issueMcpToken(cookie);
    const beforeHealth = await waitForHealth((row) => row.status === 200, 12_000);
    before404 = beforeHealth?.json?.data?.mcp_get_404_total ?? beforeHealth?.json?.data?.mcpGet404Total ?? 0;
    const auditSince = new Date(sinceMs).toISOString();
    auditBefore = await api(`/api/admin/audit?includeSummary=1&limit=5&since=${encodeURIComponent(auditSince)}`, { cookie, timeoutMs: 30_000 });
    for (let i = 0; i < 20; i += 1) {
      const row = await fetch(MCP, {
        method: "GET",
        headers: { authorization: `Bearer ${probeToken}`, accept: "application/json" },
        signal: AbortSignal.timeout(5_000),
      }).catch(() => ({ status: 0 }));
      getStatuses.push(row.status);
    }
    const afterGetHealth = await waitForHealth((row) => {
      const total = row.json?.data?.mcp_get_404_total ?? row.json?.data?.mcpGet404Total ?? 0;
      return row.status === 200 && total >= before404 + 20;
    }, 90_000);
    after404 = afterGetHealth?.json?.data?.mcp_get_404_total ?? afterGetHealth?.json?.data?.mcpGet404Total ?? 0;
    const fallbackToken = await issueMcpToken(cookie);
    await mcpCall(fallbackToken, "initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "uat-0316-fallback", version: "0" },
    }, 90);
    const fallbackHealth = await waitForHealth((row) => {
      const status = row.json?.data?.dataQaInstructions ?? {};
      return row.status === 200 && status.source === "builtin_fallback" && Number(status.length) > 0;
    }, 60_000);
    qa = fallbackHealth?.json?.data?.dataQaInstructions ?? {};
    for (let i = 0; i < 10; i += 1) {
      const row = await mcpCall(fallbackToken, "tools/call", { name: "lucy_catalog", arguments: {} }, 100 + i);
      if (row.status === 200 && row.json?.result && !row.json.error && !row.json.result.isError) businessOk += 1;
    }
    auditAfter = await api(`/api/admin/audit?includeSummary=1&limit=5&since=${encodeURIComponent(auditSince)}`, { cookie, timeoutMs: 30_000 });
    lint = spawnSync("node", [path.resolve(here, "../lint/uat-anti-greenwash-gate.mjs")], { encoding: "utf8" });
    continuity = await win.finish();
  } finally {
    restoreDataQa();
  }
  const hostLoadEnd = sampleHostLoad();
  const hostLoadCombined = combineHostLoad(hostLoad, hostLoadEnd);
  const fallbackOk = qa.source === "builtin_fallback" && Number(qa.length) > 0 && Number(qa.fallbackTotal) > 0;
  const get404Ok = after404 >= before404 + 20 && getStatuses.filter((status) => status === 404).length === 20;
  const beforeBusiness = auditBefore?.json?.data?.summary?.businessCalls ?? auditBefore?.json?.summary?.businessCalls ?? null;
  const afterBusiness = auditAfter?.json?.data?.summary?.businessCalls ?? auditAfter?.json?.summary?.businessCalls ?? null;
  const businessDelta = Number.isFinite(beforeBusiness) && Number.isFinite(afterBusiness) ? afterBusiness - beforeBusiness : null;
  const lintOk = lint.status === 0;
  const mipComparison = mipNoRegression(baseline, mipCandidate);
  const mipOk = Boolean(mipCandidate?.allOk && mipComparison?.noRegression === true);
  const ok = fallbackOk && get404Ok && businessOk === 10 && lintOk && mipOk && continuity?.evaluated?.pass;
  const verdict = !ok ? "FAIL" : businessDelta === null ? "BLOCKED" : businessDelta === 10 ? "PASS" : "FAIL";
  record("UAT-0316-06", verdict, {
    summary: `fallback=${qa.source}/${qa.length} get404=${before404}->${after404} business=${businessOk} businessDelta=${businessDelta} lint=${lint.status} mipN=${mipCandidate?.n ?? 0} mipMedian=${mipCandidate?.medianMs === null ? "null" : mipCandidate?.medianMs?.toFixed(1)} baselineMedian=${baseline?.medianMs === null || baseline?.medianMs === undefined ? "null" : baseline.medianMs.toFixed(1)} load1Max=${hostLoadCombined.maxLoad1}/${HOST_CPU_COUNT}`,
    hostLoadPolluted: !ok && hostLoadCombined.overBudget,
    hostLoad,
    hostLoadEnd,
    hostLoadCombined,
    qa, before404, after404, getStatuses, businessOk, businessDelta, lintStatus: lint.status,
    mipLocal: {
      baseline: baseline ?? null,
      candidate: mipCandidate,
      comparison: mipComparison,
    },
    auditSummary: auditAfter?.json?.data?.summary ?? auditAfter?.json?.summary ?? null,
    continuity: continuity?.evaluated ?? null,
  });
}

async function listRoleDetail(cookie, roleId) {
  return api(`/api/admin/roles/${encodeURIComponent(roleId)}`, { cookie, timeoutMs: 20_000 });
}

function extractRoleAllow(detailJson) {
  const data = detailJson?.data ?? detailJson ?? {};
  const role = data.role ?? data;
  return role?.allow ?? null;
}

async function case07(cookie, bearer) {
  const hostLoad = sampleHostLoad();
  const sinceMs = Date.now();
  const win = await continuityWindow(cookie, sinceMs);
  const roleId = `uat0316_w_${ROLE_RUN}`;
  const cleanedNote = "clean write window: sequential admin writes, no parallel long-running job holding the publish lock";
  let setup = null;
  let preWriteMcp = null;
  let write1 = null;
  let write2 = null;
  let postWriteMcp = null;
  let verified = { tables: null, tools: null, ok: false };
  let logsCheck = { termKill: 0, confirmedStall: 0 };
  let ktxMcpAliveBefore = false;
  let ktxMcpAliveAfter = false;
  let cleanup = { attempted: false, deletedStatus: null, residualInAccessYaml: null, ok: false };
  let error = null;
  try {
    const baseRole = {
      description: "REQ-0316 UAT authorized write subset",
      permission_model_version: 2,
      allow: {
        connections: ["sqlite-demo"],
        tableSelectors: [{ connection: "sqlite-demo", schema: "main", names: ["orders"], row_access: "all" }],
        tools: ["data_catalog_list", "data_query_run"],
      },
    };
    ktxMcpAliveBefore = await isKtxMcpProcessAlive();
    setup = await api("/api/admin/roles", { method: "POST", cookie, body: { dryRun: false, roleId, role: baseRole }, timeoutMs: 60_000 });
    if (setup.status !== 200) {
      throw new Error(`base role create failed status=${setup.status} code=${setup.json?.error?.code ?? "unknown"} message=${(setup.json?.error?.message ?? "").slice(0, 160)}`);
    }
    preWriteMcp = await mcpQueryOnce(bearer);
    const allowAfterTable = {
      connections: ["sqlite-demo"],
      tableSelectors: [{ connection: "sqlite-demo", schema: "main", names: ["orders", "people"], row_access: "all" }],
      tools: ["data_catalog_list", "data_query_run"],
    };
    // Write 1: add a table grant to the role (confirmed save, dryRun=false).
    write1 = await api(`/api/admin/roles/${encodeURIComponent(roleId)}`, {
      method: "PATCH",
      cookie,
      body: { dryRun: false, patch: { allow: allowAfterTable } },
      timeoutMs: 60_000,
    });
    const allowAfterTool = {
      connections: ["sqlite-demo"],
      tableSelectors: [{ connection: "sqlite-demo", schema: "main", names: ["orders", "people"], row_access: "all" }],
      tools: ["data_catalog_list", "data_query_run", "data_schema_get"],
    };
    // Write 2: add an MCP tool grant to the role (confirmed save, dryRun=false).
    write2 = await api(`/api/admin/roles/${encodeURIComponent(roleId)}`, {
      method: "PATCH",
      cookie,
      body: { dryRun: false, patch: { allow: allowAfterTool } },
      timeoutMs: 60_000,
    });
    const detail = await listRoleDetail(cookie, roleId);
    const allow = extractRoleAllow(detail.json);
    const tables = new Set();
    for (const selector of allow?.tableSelectors ?? []) {
      for (const name of selector?.names ?? []) tables.add(String(name));
    }
    const tools = new Set((allow?.tools ?? []).map(String));
    verified = {
      tables: [...tables],
      tools: [...tools],
      ok: tables.has("orders") && tables.has("people") && tools.has("data_catalog_list") && tools.has("data_query_run") && tools.has("data_schema_get"),
    };
    postWriteMcp = await mcpQueryOnce(bearer);
    ktxMcpAliveAfter = await isKtxMcpProcessAlive();
    const logs = containerLogs(sinceMs);
    logsCheck = {
      termKill: (logs.match(/webui-replace: (TERM|KILL) pid=/g) || []).length,
      confirmedStall: (logs.match(/confirmed_stall/g) || []).length,
    };
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  } finally {
    try {
      const deleted = await api(`/api/admin/roles/${encodeURIComponent(roleId)}`, {
        method: "DELETE",
        cookie,
        body: { dryRun: false },
        timeoutMs: 60_000,
      });
      const residualRes = countUat0316RolesInAccessYaml();
      const residual = lastJsonLine(residualRes.stdout) ?? { roleCount: null, userIds: null };
      cleanup = {
        attempted: true,
        deletedStatus: deleted.status,
        residualInAccessYaml: residual.roleCount,
        ok: deleted.status === 200 && residual.roleCount === 0,
      };
    } catch (err) {
      cleanup = { attempted: true, deletedStatus: null, residualInAccessYaml: null, ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
  const continuity = await win.finish();
  const beforeRunId = continuity?.evaluated?.detail?.processRunIdBefore ?? null;
  const afterRunId = continuity?.evaluated?.detail?.processRunIdAfter ?? null;
  const uncleanExitCount = continuity?.evaluated?.detail?.uncleanExitCount ?? null;
  const ok = !error
    && setup?.status === 200
    && write1?.status === 200 && write1?.json?.ok !== false
    && write2?.status === 200 && write2?.json?.ok !== false
    && verified.ok
    && preWriteMcp?.ok === true && postWriteMcp?.ok === true
    && ktxMcpAliveBefore === true && ktxMcpAliveAfter === true
    && beforeRunId !== null && beforeRunId === afterRunId
    && logsCheck.termKill === 0 && logsCheck.confirmedStall === 0
    && continuity?.evaluated?.pass
    && cleanup.ok;
  record("UAT-0316-07", ok ? "PASS" : "FAIL", {
    summary: `setup=${setup?.status} addTable=${write1?.status} addTool=${write2?.status} verified=${verified.ok} preMcp=${preWriteMcp?.ok} postMcp=${postWriteMcp?.ok} ktxMcp=${ktxMcpAliveBefore}->${ktxMcpAliveAfter} runId=${beforeRunId === afterRunId} termKill=${logsCheck.termKill} cleanup=${cleanup.ok}`,
    hostLoad,
    error,
    cleanWriteWindow: true,
    cleanWriteWindowNote: cleanedNote,
    roleId,
    setup: { status: setup?.status ?? null, code: setup?.json?.error?.code ?? null, message: setup?.json?.error?.message ? String(setup.json.error.message).slice(0, 160) : null },
    writeAddTable: { status: write1?.status ?? null, ok: write1?.json?.ok ?? null },
    writeAddTool: { status: write2?.status ?? null, ok: write2?.json?.ok ?? null },
    verified,
    preWriteMcp,
    postWriteMcp,
    ktxMcpAliveBefore,
    ktxMcpAliveAfter,
    logsCheck,
    processRunIdBefore: beforeRunId,
    processRunIdAfter: afterRunId,
    uncleanExitCount,
    cleanup,
    continuity: continuity?.evaluated ?? null,
  });
}

function summarizeDiagnosticCollectorLogs() {
  if (!CONTAINER) return null;
  const logs = caseLogs(Date.parse(report.startedAt));
  if (!logs) return null;
  const closedLines = logs.split(/\r?\n/).filter((line) => line.includes("[diagnostic-collector] closed pid="));
  const parsed = closedLines.map((line) => ({
    aborted: /aborted=true/.test(line),
    signal: /signal=(\S+)/.exec(line)?.[1] ?? null,
  }));
  const aborted = parsed.filter((row) => row.aborted).length;
  const succeeded = parsed.filter((row) => !row.aborted && row.signal === "null").length;
  const sigterm = parsed.filter((row) => row.signal === "SIGTERM").length;
  const sigkillEscalations = (logs.match(/\[diagnostic-collector\] escalate pid=\d+ signal=SIGKILL/g) || []).length;
  return {
    closedTotal: closedLines.length,
    succeeded,
    aborted,
    sigterm,
    sigkillEscalations,
    startStormDetected: aborted >= 5 && aborted > succeeded,
  };
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const only = new Set((process.env.LUCY_UAT_ONLY || "R0,03,01,04,05,06,07").split(",").map((s) => s.trim()).filter(Boolean));
  if (!only.size || [...only].some(id => !["R0","01","03","04","05","06","07"].includes(id))) {
    throw new Error("unknown/empty Day-0 selection, run SC-02 on its own stack");
  }
  if (process.env.LUCY_UAT_SC04 && !["v1.0", "v1.1"].includes(process.env.LUCY_UAT_SC04)) {
    throw new Error("SC-04 expects v1.0 or v1.1");
  }
  if (only.has("04") && process.env.LUCY_UAT_SC04 !== "v1.0") only.add("R0");
  if (existsSync(path.join(OUT, "report.json"))) throw new Error("fresh report path required");
  report.stack = assertIsolatedStack({ container: CONTAINER, web: WEB, mcp: MCP });
  const session = await loginOrBootstrap();
  const bearer = process.env.LUCY_MCP_BEARER || await issueMcpToken(session.cookie);
  let baseline = null;
  if (only.has("R0")) {
    const r0 = await caseR0(session.cookie, bearer);
    baseline = r0.baseline;
    if (!r0.ok) {
      report.verdict = "FAIL";
      await writeFile(path.join(OUT, "report.json"), JSON.stringify(report, null, 2));
      process.exit(1);
    }
  }
  // Run 03 before 01 so the server-side 60s eventLoop window is not polluted by
  // the intentional SIGSTOP stall injected in 01.
  if (only.has("03")) await case03(session.cookie, bearer);
  if (only.has("01")) await case01(session.cookie, bearer);
  if (only.has("04")) await case04(session.cookie, bearer);
  if (only.has("05")) await case05(session.cookie, bearer);
  if (only.has("06")) await case06(session.cookie, bearer, baseline);
  if (only.has("07")) await case07(session.cookie, bearer);
  const diagnosticCollector = summarizeDiagnosticCollectorLogs();
  report.diagnosticCollector = diagnosticCollector;
  report.hostLoadFinal = sampleHostLoad();
  report.finishedAt = new Date().toISOString();
  const verdicts = Object.values(report.cases).map((c) => c.verdict);
  const stormOk = !diagnosticCollector || diagnosticCollector.startStormDetected === false;
  report.globalChecks = { noDiagnosticCollectorStartStorm: stormOk };
  report.verdict = stormOk ? combinedVerdict(verdicts) : "FAIL";
  await writeFile(path.join(OUT, "report.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    verdict: report.verdict,
    cases: Object.fromEntries(Object.entries(report.cases).map(([k, v]) => [k, v.verdict])),
    diagnosticCollector,
  }));
  process.exit(report.verdict === "PASS" ? 0 : report.verdict === "BLOCKED" ? 2 : 1);
}

main().catch((err) => {
  console.error("[req0316] runner error:", err instanceof Error ? err.message : String(err));
  process.exit(2);
});
