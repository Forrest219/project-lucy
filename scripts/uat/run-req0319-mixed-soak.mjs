#!/usr/bin/env node
/**
 * REQ-0319 second-tier mixed-load soak (10-15 min):
 * 50 concurrent MCP sessions issuing tools/list while an admin toggles
 * enabled-tables every 25s (triggering reload windows), with
 * stability-sentinel --mode=gate and process-continuity-gate attached.
 */
import { execFile, execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { ensureWebuiBootstrapToken } from "../smoke/ensure-webui-bootstrap-token.mjs";
import { captureProcessContinuityHttp, evaluateProcessContinuity } from "./lib/process-continuity-gate.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../..");
const IMAGE = process.env.UAT_IMAGE || "project-lucy:uat-req0319";
const PROJECT = process.env.UAT_COMPOSE_PROJECT || "lucy-uat-req0319-soak";
const WEB = (process.env.UAT_WEBUI || "http://127.0.0.1:55191").replace(/\/+$/, "");
const MCP = (process.env.UAT_MCP || "http://127.0.0.1:57911/mcp").replace(/\/+$/, "");
const OUT = process.env.UAT_OUT || path.join(repoRoot, "inbox/req0319-soak");
const DURATION_MS = Number(process.env.UAT_SOAK_MS || 600_000);
const OWNER_ID = process.env.UAT_OWNER_ID || "owner";
const OWNER_PASSWORD = process.env.UAT_OWNER_PASSWORD || "req0319-owner-password-1";
const FULL_TOKEN = process.env.UAT_FULL_TOKEN || "lucy-sqlite-demo-full-token";
const CONNECTION_ID = "sqlite-demo";
const SENTINEL = path.join(here, "stability-sentinel.mjs");
const COMPOSE = ["compose", "-f", "deploy/compose/docker-compose.sqlite-demo.yml", "-f", "deploy/compose/docker-compose.customer-stability.yml", "-p", PROJECT];
const execFileAsync = promisify(execFile);
let secretDir = process.env.UAT_SECRET_DIR || "";
let ownsSecretDir = false;
const session = { cookie: "" };

function assert(cond, msg) { if (!cond) throw new Error(msg); }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function composeEnv() {
  return { ...process.env, LUCY_SQLITE_DEMO_IMAGE: IMAGE, LUCY_SQLITE_DEMO_SECRET_DIR: secretDir, LUCY_SQLITE_DEMO_WEBUI_HOST_PORT: new URL(WEB).port, LUCY_SQLITE_DEMO_PROXY_HOST_PORT: new URL(MCP).port };
}
function compose(args, options = {}) {
  return execFileSync("docker", [...COMPOSE, ...args], { cwd: repoRoot, encoding: "utf8", timeout: options.timeout ?? 180_000, maxBuffer: 64 * 1024 * 1024, env: composeEnv() });
}
async function api(pathName, init = {}) {
  const headers = { "content-type": "application/json", ...(session.cookie ? { cookie: session.cookie } : {}), ...(init.headers ?? {}) };
  try {
    const r = await fetch(`${WEB}${pathName}`, { ...init, headers, signal: AbortSignal.timeout(init.timeoutMs ?? 30_000) });
    const text = await r.text();
    let body = null; try { body = JSON.parse(text); } catch {}
    const sc = r.headers.getSetCookie?.().map((v) => v.split(";")[0]).filter(Boolean).join("; ");
    if (sc) session.cookie = sc;
    return { status: r.status, body, text };
  } catch (e) { return { status: 0, body: null, text: String(e) }; }
}
async function waitForHealth(deadlineMs = 120_000) {
  const started = Date.now();
  while (Date.now() - started < deadlineMs) {
    const [ready, health] = await Promise.all([
      fetch(`${WEB}/api/readyz`, { signal: AbortSignal.timeout(5000) }).then((r) => r.status).catch(() => 0),
      api("/api/health", { timeoutMs: 8000 })
    ]);
    if (ready === 200 && health.status === 200 && health.body?.ok === true) return health.body;
    await sleep(1000);
  }
  throw new Error("health timeout");
}
async function login() {
  const token = (await readFile(path.join(secretDir, "webui-bootstrap-token"), "utf8")).trim();
  const boot = await api("/api/auth/bootstrap", { method: "POST", headers: { "x-lucy-bootstrap-token": token }, body: JSON.stringify({ adminId: OWNER_ID, displayName: "REQ0319 Soak", password: OWNER_PASSWORD }) });
  if (boot.status === 200 || boot.status === 201) return;
  const l = await api("/api/auth/login", { method: "POST", body: JSON.stringify({ adminId: OWNER_ID, password: OWNER_PASSWORD }) });
  assert(l.status === 200, `login failed: HTTP ${l.status}`);
}
function parseRpc(text) {
  if (text.startsWith("event:")) {
    const data = text.split("\n").find((line) => line.startsWith("data: "))?.slice(6);
    return data ? JSON.parse(data) : null;
  }
  return JSON.parse(text);
}
async function mcp(token, sessionId, method, params) {
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` };
  if (sessionId) headers["mcp-session-id"] = sessionId;
  const t0 = performance.now();
  try {
    const r = await fetch(MCP, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: `${method}-${Math.random()}`, method, params }), signal: AbortSignal.timeout(20_000) });
    const text = await r.text();
    let body = null; try { body = parseRpc(text); } catch {}
    return { status: r.status, body, ms: Math.round(performance.now() - t0), sessionId: r.headers.get("mcp-session-id"), retryAfter: r.headers.get("retry-after") };
  } catch (e) {
    return { status: 0, body: null, ms: Math.round(performance.now() - t0), error: String(e).slice(0, 100) };
  }
}
async function openSession() {
  const init = await mcp(FULL_TOKEN, "", "initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "req0319-soak", version: "1.0" } });
  assert(init.status === 200 && init.sessionId, `initialize failed: HTTP ${init.status}`);
  await mcp(FULL_TOKEN, init.sessionId, "notifications/initialized", {});
  return init.sessionId;
}
function pct(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)];
}

async function ensureSqliteDemo() {
  const list = await api("/api/connections");
  if (JSON.stringify(list.body ?? {}).includes(`"${CONNECTION_ID}"`)) {
    const enabled = await api(`/api/connections/${CONNECTION_ID}/enabled-tables`, { method: "PUT", body: JSON.stringify({ enabledTables: ["orders", "people"], dryRun: false }) });
    if (enabled.status === 200) return enabled;
  }
  const created = await api("/api/connections", { method: "POST", body: JSON.stringify({ id: CONNECTION_ID, driver: "sqlite", database: "data/sqlite-demo-fixture.sqlite", schemas: ["main"], dryRun: false }) });
  assert(created.status === 200 && created.body?.ok === true, `connection create failed: HTTP ${created.status} ${created.text.slice(0, 300)}`);
  const structure = await api(`/api/connections/${CONNECTION_ID}/schema-structure`, { method: "POST", body: JSON.stringify({ schema: "main", tables: ["orders", "people"] }) });
  assert(structure.status === 200 && structure.body?.ok === true, `schema-structure failed: HTTP ${structure.status}`);
  const yaml = structure.body?.data?.yaml ?? "";
  const validated = await api("/api/catalog/assets/validate", { method: "POST", body: JSON.stringify({ connectionId: CONNECTION_ID, schema: "main", assetKind: "schema_manifest", filename: "main.yaml", content: yaml }) });
  assert(validated.status === 200 && validated.body?.data?.valid === true, `manifest validate failed: ${validated.text.slice(0, 200)}`);
  const uploaded = await api("/api/catalog/assets/upload", { method: "POST", body: JSON.stringify({ connectionId: CONNECTION_ID, schema: "main", assetKind: "schema_manifest", filename: "main.yaml", content: yaml, confirmOverwrite: true }) });
  assert(uploaded.status === 200, `manifest upload failed: HTTP ${uploaded.status}`);
  const enabled = await api(`/api/connections/${CONNECTION_ID}/enabled-tables`, { method: "PUT", body: JSON.stringify({ enabledTables: ["orders", "people"], dryRun: false }) });
  assert(enabled.status === 200 && enabled.body?.ok === true, `enabled-tables failed: HTTP ${enabled.status} ${enabled.text.slice(0, 200)}`);
  return enabled;
}

async function main() {
  await mkdir(OUT, { recursive: true });
  if (!secretDir) { secretDir = await mkdtemp(path.join(os.tmpdir(), `req0319-soak-secrets-${PROJECT}-`)); ownsSecretDir = true; }
  await ensureWebuiBootstrapToken(secretDir);
  compose(["up", "-d", "--no-build"]);
  await waitForHealth();
  await login();
  await ensureSqliteDemo();
  const continuityBefore = await captureProcessContinuityHttp({ baseUrl: WEB, cookie: session.cookie, sinceMs: Date.now() });
  const { spawn } = await import("node:child_process");
  const sentinelOut = path.join(OUT, "sentinel-summary.json");
  const sentinelLog = path.join(OUT, "sentinel.jsonl");
  const sentinel = spawn("node", [SENTINEL, "--mode=gate", "--base-url", WEB, "--interval-ms=5000", "--login-every=600", "--continuity-mode=http", "--out", sentinelOut, "--log", sentinelLog, "--quiet"], {
    cwd: repoRoot,
    env: { ...process.env, LUCY_MCP_URL: MCP, LUCY_SENTINEL_ADMIN_ID: OWNER_ID, LUCY_SENTINEL_ADMIN_PASSWORD: OWNER_PASSWORD }
  });
  const sentinelDone = new Promise((resolve) => sentinel.on("close", (code, signal) => resolve({ code, signal })));

  const sessions = await Promise.all(Array.from({ length: 50 }, () => openSession()));
  const startedAt = Date.now();
  let loadDone = false;
  let writeDone = false;
  const samples = [];
  const writes = [];
  const loadLoop = (async () => {
    let round = 0;
    while (!loadDone) {
      const batch = await Promise.all(sessions.map((sid) => mcp(FULL_TOKEN, sid, "tools/list", {})));
      for (const r of batch) samples.push({ round, status: r.status, ms: r.ms, code: r.body?.error?.data?.code ?? r.body?.error?.code ?? null, retryAfter: r.retryAfter, hasResult: Boolean(r.body?.result) });
      round += 1;
      await sleep(1_500);
    }
  })();
  const writeLoop = (async () => {
    let index = 0;
    while (!writeDone) {
      const enabledTables = index % 2 === 0 ? ["orders"] : ["orders", "people"];
      const r = await api(`/api/connections/${CONNECTION_ID}/enabled-tables`, { method: "PUT", body: JSON.stringify({ enabledTables, dryRun: false }), timeoutMs: 120_000 });
      writes.push({ index, status: r.status, reloadScheduled: r.body?.data?.reloadScheduled ?? null, targetGeneration: r.body?.data?.targetGeneration ?? null });
      index += 1;
      await sleep(25_000);
    }
  })();

  await sleep(DURATION_MS);
  loadDone = true;
  writeDone = true;
  await Promise.all([loadLoop, writeLoop]);

  if (sentinel.exitCode === null && sentinel.signalCode === null) sentinel.kill("SIGTERM");
  const sentinelExit = await sentinelDone;
  let sentinelSummary = null; try { sentinelSummary = JSON.parse(await readFile(sentinelOut, "utf8")); } catch {}
  const continuityAfter = await captureProcessContinuityHttp({ baseUrl: WEB, cookie: session.cookie, sinceMs: continuityBefore.serverNowMs ?? Date.now() });
  const continuity = evaluateProcessContinuity(continuityBefore, continuityAfter);
  const logs = compose(["logs", "--no-color", "lucy"]);
  const coalesced = logs.split("\n").filter((line) => line.includes("reload_coalesced")).length;

  const ok = samples.filter((s) => s.status === 200);
  const busy503 = samples.filter((s) => s.status === 503 && s.code === "AUDIT_QUERY_BUSY");
  const reload503 = samples.filter((s) => s.status === 503 && (s.code === "EXECUTION_RUNTIME_RELOADING" || s.code === "SERVICE_DRAINING"));
  const other = samples.filter((s) => s.status !== 200 && !(s.status === 503 && (s.code === "EXECUTION_RUNTIME_RELOADING" || s.code === "SERVICE_DRAINING")));
  const msOk = ok.map((s) => s.ms);
  const summary = {
    durationMs: Date.now() - startedAt,
    sessions: sessions.length,
    samples: samples.length,
    ok200: ok.length,
    missingResult200: ok.filter((s) => !s.hasResult).length,
    reload503: reload503.length,
    reload503Invalid: reload503.filter((s) => { const ra = Number(s.retryAfter ?? ""); return !Number.isInteger(ra) || ra < 1 || ra > 30; }).length,
    otherFailures: other.length,
    otherSample: other.slice(0, 5).map((s) => `${s.status}:${s.code}`),
    latencyMs: { p50: pct(msOk, 0.5), p95: pct(msOk, 0.95), max: msOk.length ? Math.max(...msOk) : null },
    writes: writes.length,
    writeFailures: writes.filter((w) => w.status !== 200).length,
    coalescedReloads: coalesced,
    sentinel: { exit: sentinelExit.code, verdict: sentinelSummary?.verdict ?? null, samples: sentinelSummary?.sampleCount ?? null, maxP99: sentinelSummary?.metrics?.maxObservedP99Ms ?? null, maxLoop: sentinelSummary?.metrics?.maxObservedEventLoopMs ?? null, violations: (sentinelSummary?.violations ?? []).slice(0, 5) },
    continuity: { violations: continuity.violations.length, processRunId: continuityAfter.processRunId }
  };
  await writeFile(path.join(OUT, "summary.json"), JSON.stringify(summary, null, 2) + "\n", "utf8");
  const lines = [
    "# REQ-0319 mixed-load soak",
    "",
    "| 元数据 | 内容 |",
    "| --- | --- |",
    "| 文档名称 | REQ-0319 第二梯队混部压测报告 |",
    "| 文档类型 | Test Report |",
    "| 版本 | v1.0 |",
    `| 撰写日期 | ${new Date().toISOString().slice(0, 10)} |`,
    "| 撰写人 | Codex |",
    "| 委托人 | 张兴晨 |",
    "| 基于材料 | `run-req0319-mixed-soak.mjs`、`stability-sentinel.mjs`、2C/4Gi sqlite-demo 隔离栈 |",
    "| 适用范围 | REQ-0319 第二梯队混部压测证据；不构成可上线结论 |",
    `| 输出位置 | ${path.join(OUT, "report.md")} |`,
    "",
    "```json",
    JSON.stringify(summary, null, 2),
    "```",
    ""
  ];
  await writeFile(path.join(OUT, "report.md"), lines.join("\n"), "utf8");

  let okAll = other.length === 0 && summary.missingResult200 === 0 && summary.reload503Invalid === 0 && summary.writeFailures === 0 && sentinelExit.code === 0 && sentinelSummary?.verdict === "PASS" && continuity.violations.length === 0;
  try { compose(["down"], { timeout: 120_000 }); } catch { okAll = false; }
  if (ownsSecretDir) await rm(secretDir, { recursive: true, force: true }).catch(() => { okAll = false; });
  console.log(`[req0319-soak] ${okAll ? "PASS" : "FAIL"} evidence=${OUT}; samples=${summary.samples} ok=${summary.ok200} reload503=${summary.reload503} other=${summary.otherFailures} sentinel=${summary.sentinel.verdict}`);
  process.exitCode = okAll ? 0 : 1;
}

main().catch(async (error) => {
  console.error(error instanceof Error ? error.message : String(error));
  try { compose(["down"], { timeout: 120_000 }); } catch { /* ignore */ }
  if (ownsSecretDir) await rm(secretDir, { recursive: true, force: true }).catch(() => {});
  process.exitCode = 2;
});
