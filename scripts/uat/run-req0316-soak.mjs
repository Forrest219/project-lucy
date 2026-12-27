#!/usr/bin/env node
/**
 * REQ-0316 第二梯队 2C/4Gi 混部压测 runner（默认 15 分钟）。
 *
 * 并发负载：trace 旧行清理（50,000 行循环重灌 + MCP 触发 purge）
 *          + 500 行级策略编译（enabled-tables 轮换触发 commit）
 *          + 50 路 MCP 并发（lucy_catalog / lucy_query / wiki_search）。
 * 每个工作端独立凭据、独立 MCP 会话，并调用 lucy_begin_question 建立问题边界。
 * 预算耗尽负控单独用一张凭据、不 begin，打满 query 上限。
 * 全程挂接 stability-sentinel --mode=gate 与 process-continuity-gate，
 * 收集 /api/internal/liveness-progress（容器内 loopback 200ms 采样）P99、
 * watchdog budget denied 杀进程次数、MaxListenersExceededWarning 与进程连续性。
 *
 * 失败/缺失一律 fail-closed（exit 1），参数/环境错误 exit 2。
 * 永不打印口令、Cookie、Token 或业务数据明细。
 *
 * Env：LUCY_DEMO_WEBUI、LUCY_MCP_URL、LUCY_DEMO_CONTAINER、LUCY_UAT_OUT、
 *      LUCY_DEMO_ADMIN_ID+PASSWORD 或 LUCY_DEMO_LOGIN_FILE、
 *      LUCY_UAT_SOAK_MS（900000）、LUCY_UAT_MCP_WORKERS（50）、
 *      LUCY_UAT_ROLE_RUN、LUCY_UAT_SEED_INTERVAL_MS（120000）、
 *      LUCY_UAT_COMPILE_INTERVAL_MS（90000）。
 */
import { execFile, spawn, spawnSync } from "node:child_process";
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
  console.error("[req0316-soak] FAIL closed: process-continuity-gate.mjs missing");
  process.exit(2);
}
const {
  captureProcessContinuityHttp,
  evaluateProcessContinuity,
  resolveEffectiveSinceMs,
} = await import(gatePath);

const WEB = (process.env.LUCY_DEMO_WEBUI || "http://127.0.0.1:55323").replace(/\/+$/, "");
const MCP = (process.env.LUCY_MCP_URL || "http://127.0.0.1:57923/mcp").replace(/\/+$/, "");
const CONTAINER = process.env.LUCY_DEMO_CONTAINER || "";
const OUT = process.env.LUCY_UAT_OUT || path.resolve("inbox/uat-req0316-soak");
const SOAK_MS = Number(process.env.LUCY_UAT_SOAK_MS || 900_000);
const WORKERS = Number(process.env.LUCY_UAT_MCP_WORKERS || 50);
const SEED_INTERVAL_MS = Number(process.env.LUCY_UAT_SEED_INTERVAL_MS || 120_000);
const SEED_ROWS = Number(process.env.LUCY_UAT_SEED_ROWS ?? 50_000);
const STREAM_ROWS_PER_TICK = Number(process.env.LUCY_UAT_TRACE_STREAM_ROWS || 0);
const STREAM_TICK_MS = Number(process.env.LUCY_UAT_TRACE_STREAM_TICK_MS || 250);
const SKIP_COMPILE = process.env.LUCY_UAT_SKIP_COMPILE === "1";
const COMPILE_INTERVAL_MS = Number(process.env.LUCY_UAT_COMPILE_INTERVAL_MS || 90_000);
const ROLE_RUN = (process.env.LUCY_UAT_ROLE_RUN || Date.now().toString(36)).replace(/[^A-Za-z0-9]/g, "").slice(0, 8) || "soak";
const LOGIN_FILE = process.env.LUCY_DEMO_LOGIN_FILE || "/Users/forrest/Desktop/lucywebui logi.txt";
const HOST_CPU_COUNT = os.cpus().length || 1;
const SENTINEL = path.join(here, "stability-sentinel.mjs");
const TRACE_PREFIX = "uat0316-";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function parseLoginFile(filePath) {
  const text = readFileSync(filePath, "utf8").replace(/^﻿/, "");
  const namedId = text.match(/(?:登录账户|登录账号|姓名|adminId|账号)[：:]\s*(\S+)/i)?.[1];
  const namedPw = text.match(/(?:密码|登录密码|password)[：:]\s*(\S+)/i)?.[1];
  if (namedId && namedPw) return { adminId: namedId, password: namedPw };
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length >= 2) return { adminId: lines[0], password: lines[1] };
  throw new Error("login file unparseable");
}
function creds() {
  const envId = (process.env.LUCY_DEMO_ADMIN_ID || "").trim();
  const envPw = process.env.LUCY_DEMO_ADMIN_PASSWORD || "";
  if (envId && envPw) return { adminId: envId, password: envPw };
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
    return { status: res.status, json, text, ms: performance.now() - started };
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
  return percentile([...samples].sort((a, b) => a - b), 0.99);
}
function sampleHostLoad() {
  const [load1, load5, load15] = os.loadavg();
  return {
    load1: Number(load1.toFixed(2)),
    load5: Number(load5.toFixed(2)),
    load15: Number(load15.toFixed(2)),
    cpuCount: HOST_CPU_COUNT,
    sampledAt: new Date().toISOString(),
  };
}
function dockerExec(code, timeoutMs = 60_000) {
  return new Promise((resolve) => {
    execFile("docker", ["exec", CONTAINER, "node", "-e", code], {
      encoding: "utf8",
      timeout: timeoutMs,
      maxBuffer: 32 * 1024 * 1024,
    }, (error, stdout, stderr) => {
      resolve({ status: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout: stdout || "", stderr: stderr || "" });
    });
  });
}
function lastJsonLine(stdout) {
  const lines = String(stdout || "").trim().split(/\r?\n/).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try { return JSON.parse(lines[i]); } catch { /* continue */ }
  }
  return null;
}
function containerLogs(sinceMs) {
  const res = spawnSync("docker", ["logs", "--since", new Date(sinceMs).toISOString(), CONTAINER], {
    encoding: "utf8", timeout: 30_000, maxBuffer: 64 * 1024 * 1024,
  });
  return (res.stdout || "") + (res.stderr || "");
}

async function login() {
  const { adminId, password } = creds();
  const res = await fetch(`${WEB}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ adminId, password }),
    signal: AbortSignal.timeout(20_000),
  });
  const loginCookie = cookieFrom(res);
  if (res.status !== 200 || !loginCookie) throw new Error(`login failed status=${res.status}`);
  return { cookie: loginCookie, adminId, password };
}

async function issueMcpToken(cookie, label) {
  const issued = await api("/api/admin/agents/demo_agent/tokens", {
    method: "POST",
    cookie,
    body: { label, expires_in: "30d", device_name: "uat-0316-soak" },
  });
  const token = issued.json?.data?.token || issued.json?.token || issued.json?.data?.secret;
  if (issued.status !== 200 || typeof token !== "string" || !token) {
    throw new Error(`token issue failed status=${issued.status}`);
  }
  return token;
}

let mcpSeq = 1;
function parseMcpBody(text) {
  try { return JSON.parse(text); } catch { /* SSE or mixed */ }
  const dataLines = String(text || "").split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).filter(Boolean);
  for (let i = dataLines.length - 1; i >= 0; i -= 1) {
    try { return JSON.parse(dataLines[i]); } catch { /* continue */ }
  }
  return null;
}
async function mcpCall(bearer, bodyObj, timeoutMs = 30_000, sessionId = null) {
  const started = performance.now();
  try {
    const res = await fetch(MCP, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${bearer}`,
        ...(sessionId ? { "mcp-session-id": sessionId } : {}),
      },
      body: JSON.stringify(bodyObj),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    return {
      status: res.status,
      json: parseMcpBody(text),
      ms: performance.now() - started,
      sessionId: res.headers.get("mcp-session-id") || sessionId || null,
    };
  } catch (err) {
    return { status: 0, json: null, ms: performance.now() - started, sessionId, error: err instanceof Error ? err.message : String(err) };
  }
}

function toolErrorCode(call) {
  const result = call.json?.result;
  const isError = result?.isError === true;
  return call.json?.error?.code
    ?? call.json?.error?.data?.reason
    ?? (isError ? (result?.data?.reason ?? "tool_is_error") : null)
    ?? (call.status === 0 ? "fetch_failed" : null);
}

async function openMcpSession(bearer) {
  const init = await mcpCall(bearer, {
    jsonrpc: "2.0",
    id: mcpSeq++,
    method: "initialize",
    params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "uat-0316-soak", version: "0" } },
  }, 30_000);
  if (init.status !== 200 || !init.sessionId) {
    throw new Error(`mcp initialize failed status=${init.status}`);
  }
  await mcpCall(bearer, { jsonrpc: "2.0", method: "notifications/initialized" }, 15_000, init.sessionId);
  return init.sessionId;
}

async function beginQuestion(bearer, sessionId, worker, round) {
  const call = await mcpCall(bearer, {
    jsonrpc: "2.0",
    id: mcpSeq++,
    method: "tools/call",
    params: {
      name: "lucy_begin_question",
      arguments: {
        question: `soak worker ${worker} round ${round}`,
        intentSummary: `REQ-0316 soak independent question worker ${worker}`,
      },
    },
  }, 30_000, sessionId);
  const ok = call.status === 200 && !call.json?.error && call.json?.result && call.json.result.isError !== true;
  return { ok, call, errorCode: toolErrorCode(call) };
}

async function readAuthBinding(cookie) {
  const [health, diagnostic, permissions] = await Promise.all([
    api("/api/health", { timeoutMs: 5_000 }),
    api("/api/admin/ops-step-uat/diagnostic-state", { cookie, timeoutMs: 5_000 }),
    api("/api/admin/agents/demo_agent/effective-permissions", { cookie, timeoutMs: 8_000 }),
  ]);
  return {
    policyVersion: health.json?.data?.policy?.policyVersion ?? diagnostic.json?.data?.policyVersion ?? null,
    compileGeneration: Number.isFinite(Number(diagnostic.json?.data?.compileGeneration))
      ? Number(diagnostic.json.data.compileGeneration)
      : null,
    snapshotHash: permissions.json?.data?.snapshotHash ?? permissions.json?.snapshotHash ?? null,
    accessConfigDigest: diagnostic.json?.data?.accessConfigDigest ?? null,
  };
}

async function runBudgetExhaustionNegativeControl(cookie) {
  const bearer = await issueMcpToken(cookie, `uat-0316-soak-budget-neg-${Date.now()}`);
  const sessionId = await openMcpSession(bearer);
  let exhaustedAt = null;
  let last = null;
  for (let i = 0; i < 61; i += 1) {
    last = await mcpCall(bearer, {
      jsonrpc: "2.0",
      id: mcpSeq++,
      method: "tools/call",
      params: { name: "lucy_query", arguments: { connectionId: "sqlite-demo", measures: ["orders.row_count"] } },
    }, 60_000, sessionId);
    const code = toolErrorCode(last);
    if (code === "question_budget_exhausted" || last.json?.result?.data?.reason === "question_budget_exhausted") {
      exhaustedAt = i + 1;
      break;
    }
  }
  return {
    tokenIssued: true,
    beganQuestion: false,
    exhaustedAt,
    lastStatus: last?.status ?? null,
    lastReason: last ? (last.json?.result?.data?.reason ?? toolErrorCode(last)) : null,
    pass: exhaustedAt !== null && exhaustedAt <= 61,
  };
}

const BACKUP_YAML_CODE = `
  const fs = require('fs');
  const crypto = require('crypto');
  const p = '/data/lucy/webui/config/access.yaml';
  const backup = '/data/lucy/.ktx-ui/uat0316-soak-access-backup.yaml';
  const raw = fs.readFileSync(p, 'utf8');
  fs.writeFileSync(backup, raw, { mode: 0o600 });
  console.log(JSON.stringify({
    sha256: crypto.createHash('sha256').update(raw).digest('hex'),
    bytes: Buffer.byteLength(raw),
    hasUat0316: /uat0316_/.test(raw)
  }));
`;

const BATCH_ROLES_CODE = `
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
    const roleId = 'uat0316_${ROLE_RUN}_r' + suffix;
    roleIds.push(roleId);
    cfg.roles[roleId] = {
      description: 'REQ-0316 soak bulk row policy #' + suffix,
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
  const userId = 'uat0316_soak_agent_${ROLE_RUN}';
  cfg.users = cfg.users.filter((user) => user && user.id !== userId);
  cfg.users.push({ id: userId, name: 'REQ-0316 soak agent', enabled: true, roles: roleIds, tokens: [] });
  const out = YAML.stringify(cfg);
  const tmp = p + '.uat0316-soak.tmp';
  fs.writeFileSync(tmp, out, { mode: 0o600 });
  fs.renameSync(tmp, p);
  const verify = YAML.parse(fs.readFileSync(p, 'utf8'));
  const count = Object.keys(verify.roles || {}).filter((id) => id.startsWith('uat0316_${ROLE_RUN}_r')).length;
  console.log(JSON.stringify({
    rolesAdded: count,
    bytes: Buffer.byteLength(out),
    sha256: crypto.createHash('sha256').update(out).digest('hex')
  }));
`;

const RESTORE_YAML_CODE = `
  const fs = require('fs');
  const crypto = require('crypto');
  const p = '/data/lucy/webui/config/access.yaml';
  const backup = '/data/lucy/.ktx-ui/uat0316-soak-access-backup.yaml';
  const raw = fs.readFileSync(backup);
  const tmp = p + '.uat0316-soak-restore.tmp';
  fs.writeFileSync(tmp, raw, { mode: 0o600 });
  fs.renameSync(tmp, p);
  try { fs.unlinkSync(backup); } catch {}
  console.log(JSON.stringify({
    sha256: crypto.createHash('sha256').update(raw).digest('hex'),
    bytes: raw.length,
    hasUat0316: /uat0316_/.test(raw.toString('utf8'))
  }));
`;

const RESIDUAL_CODE = `
  const fs = require('fs');
  const YAML = require('/app/webui/node_modules/yaml');
  const cfg = YAML.parse(fs.readFileSync('/data/lucy/webui/config/access.yaml', 'utf8')) || {};
  const roleIds = Object.keys(cfg.roles || {}).filter((id) => id.startsWith('uat0316_'));
  const userIds = (cfg.users || []).filter((u) => u && typeof u.id === 'string' && u.id.startsWith('uat0316_')).map((u) => u.id);
  console.log(JSON.stringify({ roleCount: roleIds.length, userIds }));
`;

const TRACE_ROWS_CODE = `
  const Database = require('/app/webui/node_modules/better-sqlite3');
  const db = new Database('/data/lucy/.ktx-ui/audit.sqlite', { readonly: true });
  db.pragma('busy_timeout = 5000');
  console.log(JSON.stringify({ traceRows: db.prepare("SELECT COUNT(*) AS n FROM trace_events WHERE trace_id LIKE 'uat0316-%'").get().n }));
`;

function seedTraceCode(prefix, rows = 50_000) {
  // Insert a fresh, uniquely-prefixed batch of old trace rows; retention purge
  // (lazy purge on MCP calls) deletes them by started_at. Never DELETE by
  // LIKE/scan here: on a multi-hundred-MB trace_events table that holds the
  // SQLite write lock for seconds and blocks the server's own audit writes.
  return `
    const Database = require('/app/webui/node_modules/better-sqlite3');
    const db = new Database('/data/lucy/.ktx-ui/audit.sqlite');
    db.pragma('busy_timeout = 15000');
    const auto = db.pragma('auto_vacuum', { simple: true });
    const insertTrace = db.prepare("INSERT INTO trace_events (trace_id, span_id, span_type, actor_kind, status, started_at, created_at) VALUES (?, ?, 'query', 'agent', 'ok', ?, ?)");
    const old = new Date(Date.now() - 400 * 86400000).toISOString();
    const tx = db.transaction(() => {
      for (let i = 0; i < ${rows}; i++) insertTrace.run('${prefix}' + i, '${prefix}span-' + i, old, old);
    });
    try { tx(); } catch (err) {
      console.log(JSON.stringify({ ok: false, auto, error: String(err && err.message || err) }));
      process.exit(0);
    }
    console.log(JSON.stringify({ ok: true, auto, inserted: ${rows} }));
  `;
}

function traceStreamCode(prefix, durationMs, rowsPerTick, tickMs) {
  return `
    const Database = require('/app/webui/node_modules/better-sqlite3');
    const db = new Database('/data/lucy/.ktx-ui/audit.sqlite');
    db.pragma('busy_timeout = 5000');
    const old = new Date(Date.now() - 400 * 86400000).toISOString();
    const stmt = db.prepare("INSERT INTO trace_events (trace_id, span_id, span_type, actor_kind, status, started_at, created_at) VALUES (?, ?, 'query', 'agent', 'ok', ?, ?)");
    const prefix = '${prefix}stream-' + Date.now() + '-';
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    (async () => {
      const end = Date.now() + ${durationMs};
      let seq = 0, err = 0;
      while (Date.now() < end) {
        try {
          db.transaction(() => {
            for (let i = 0; i < ${rowsPerTick}; i += 1) {
              const id = prefix + (seq++);
              stmt.run(id, 'sp-' + id, old, old);
            }
          })();
        } catch (e) { err += 1; }
        await sleep(${tickMs});
      }
      console.log(JSON.stringify({ inserted: seq, errors: err }));
    })();
  `;
}

const LIVENESS_PROBE_CODE = `
  const durationMs = Number(process.argv[1] || 900000);
  const samples = [];
  const until = Date.now() + durationMs;
  (async () => {
    while (Date.now() < until) {
      const started = Date.now();
      try {
        const res = await fetch('http://127.0.0.1:5174/api/internal/liveness-progress', { signal: AbortSignal.timeout(3000) });
        await res.arrayBuffer();
        samples.push({ status: res.status, ms: Date.now() - started, at: started });
      } catch {
        samples.push({ status: 0, ms: Date.now() - started, at: started });
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    console.log(JSON.stringify(samples));
  })();
`;

async function main() {
  if (!CONTAINER) {
    console.error("[req0316-soak] LUCY_DEMO_CONTAINER is required");
    process.exit(2);
  }
  await mkdir(OUT, { recursive: true });
  const startedAtMs = Date.now();
  const { cookie, adminId, password } = await login();
  const budgetNegative = await runBudgetExhaustionNegativeControl(cookie);
  const workerTokens = [];
  for (let w = 0; w < WORKERS; w += 1) {
    workerTokens.push(await issueMcpToken(cookie, `uat-0316-soak-${startedAtMs}-w${w}`));
  }
  const report = {
    suite: "REQ-0316-SOAK-2C4G",
    startedAt: new Date(startedAtMs).toISOString(),
    web: WEB,
    container: CONTAINER,
    soakMs: SOAK_MS,
    mcpWorkers: WORKERS,
    questionBoundary: "per-worker-token-session-begin",
    budgetNegative,
    seedIntervalMs: SEED_INTERVAL_MS,
    compileIntervalMs: COMPILE_INTERVAL_MS,
    hostLoadInitial: sampleHostLoad(),
    errors: [],
  };

  // Baseline state
  const preHealth = await api("/api/health");
  const prePolicyVersion = preHealth.json?.data?.policy?.policyVersion ?? null;
  const backup = lastJsonLine((await dockerExec(BACKUP_YAML_CODE)).stdout);
  if (!backup?.sha256) throw new Error("access.yaml backup failed");
  const batch = lastJsonLine((await dockerExec(BATCH_ROLES_CODE)).stdout);
  if (!batch || batch.rolesAdded !== 500) throw new Error(`bulk role write failed: ${JSON.stringify(batch)}`);

  const continuityBefore = await captureProcessContinuityHttp({ baseUrl: WEB, cookie, sinceMs: startedAtMs });

  // Push the 500-role fixture into the committed policy once before the load
  // starts; subsequent toggles in compileLoop run concurrently with the load.
  let initialCompile = { skipped: true };
  if (!SKIP_COMPILE) {
    const initialCompileRes = await api("/api/connections/sqlite-demo/enabled-tables", {
      method: "PUT",
      cookie,
      body: { enabledTables: ["orders", "people"], dryRun: false },
      timeoutMs: 120_000,
    });
    initialCompile = {
      status: initialCompileRes.status,
      ms: Math.round(initialCompileRes.ms * 10) / 10,
      ok: initialCompileRes.status === 200 && initialCompileRes.json?.ok !== false,
    };
  }

  // Attach the stability sentinel for the full soak window (plus margin).
  const sentinelOut = path.join(OUT, "soak-sentinel.json");
  const sentinelLog = path.join(OUT, "soak-sentinel.jsonl");
  const sentinelStderr = path.join(OUT, "soak-sentinel.stderr.log");
  const sentinel = spawn("node", [
    SENTINEL, "--mode=gate", "--base-url", WEB, "--interval-ms=15000",
    `--duration-ms=${SOAK_MS + 60_000}`, "--admin-id", adminId,
    "--continuity-mode=http", "--out", sentinelOut, "--log", sentinelLog, "--quiet",
  ], {
    cwd: path.resolve(here, "../.."),
    env: { ...process.env, LUCY_MCP_URL: "", LUCY_SENTINEL_ADMIN_ID: adminId, LUCY_SENTINEL_ADMIN_PASSWORD: password },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let sentinelStderrText = "";
  sentinel.stderr.on("data", (chunk) => { sentinelStderrText += chunk.toString(); });
  const sentinelDone = new Promise((resolve) => {
    sentinel.on("close", (code, signal) => resolve({ code, signal }));
  });

  // Container-loopback liveness probe (200ms cadence, source of the P99 gate).
  const probeChild = spawn("docker", ["exec", CONTAINER, "node", "-e", LIVENESS_PROBE_CODE, String(SOAK_MS + 2000)], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  let probeStdout = "";
  let probeStderr = "";
  probeChild.stdout.on("data", (chunk) => { probeStdout += chunk.toString(); });
  probeChild.stderr.on("data", (chunk) => { probeStderr += chunk.toString(); });
  const probeDone = new Promise((resolve) => {
    probeChild.on("close", (code, signal) => resolve({ code, signal }));
  });

  // Optional steady trace-write stream (small batches; keeps purge busy
  // continuously without the CPU burst of a 50k-row bulk insert).
  let streamChild = null;
  let streamStdout = "";
  let streamStderr = "";
  let streamDone = null;
  if (STREAM_ROWS_PER_TICK > 0) {
    streamChild = spawn("docker", ["exec", CONTAINER, "node", "-e", traceStreamCode(TRACE_PREFIX, SOAK_MS, STREAM_ROWS_PER_TICK, STREAM_TICK_MS)], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    streamChild.stdout.on("data", (chunk) => { streamStdout += chunk.toString(); });
    streamChild.stderr.on("data", (chunk) => { streamStderr += chunk.toString(); });
    streamDone = new Promise((resolve) => {
      streamChild.on("close", (code, signal) => resolve({ code, signal }));
    });
  }

  // Host-side /api/health sampler (event-loop evidence).
  const healthSamples = [];
  let stopHealth = false;
  const healthLoop = (async () => {
    while (!stopHealth) {
      const r = await api("/api/health", { timeoutMs: 3_000 });
      const el = r.json?.data?.eventLoop ?? null;
      healthSamples.push({
        atMs: Date.now(),
        status: r.status,
        ms: r.ms,
        eventLoopP99Ms: Number.isFinite(Number(el?.p99Ms)) ? Number(el.p99Ms) : null,
        eventLoopMaxMs: Number.isFinite(Number(el?.maxMs)) ? Number(el.maxMs) : null,
        uptimeS: Number.isFinite(Number(r.json?.data?.uptimeS)) ? Number(r.json.data.uptimeS) : null,
      });
      await sleep(2_000);
    }
  })();

  const deadline = startedAtMs + SOAK_MS;

  // Trace purge load: re-seed 50k old trace rows every interval; MCP calls trigger the purge.
  const seedRecords = [];
  let seedLoopRunning = true;
  const seedLoop = (async () => {
    if (SEED_ROWS <= 0 || STREAM_ROWS_PER_TICK > 0) return;
    let round = 0;
    while (seedLoopRunning && Date.now() < deadline) {
      round += 1;
      const seededAt = Date.now();
      const roundPrefix = `${TRACE_PREFIX}s${round}-${seededAt}-`;
      const res = await dockerExec(seedTraceCode(roundPrefix, SEED_ROWS), 120_000);
      const parsed = lastJsonLine(res.stdout) ?? { ok: false, raw: res.stdout.slice(0, 160), stderr: res.stderr.slice(0, 160) };
      seedRecords.push({ round, seededAt, ok: parsed.ok === true, inserted: parsed.inserted ?? 0, auto: parsed.auto ?? null });
      while (seedLoopRunning && Date.now() < deadline && Date.now() < seededAt + SEED_INTERVAL_MS) {
        await sleep(Math.min(2_000, Math.max(0, seededAt + SEED_INTERVAL_MS - Date.now())));
      }
    }
  })();

  // Policy compile load: toggle enabled-tables to force a policy commit/compile each cycle.
  const compileRecords = [];
  let compileLoopRunning = true;
  const compileLoop = (async () => {
    if (SKIP_COMPILE) return;
    let cycle = 0;
    const firstCompileAt = Date.now() + COMPILE_INTERVAL_MS;
    while (compileLoopRunning && Date.now() < deadline && Date.now() < firstCompileAt) await sleep(1_000);
    while (compileLoopRunning && Date.now() < deadline) {
      cycle += 1;
      const tables = cycle % 2 === 1 ? ["orders"] : ["orders", "people"];
      const compileStartedAt = Date.now();
      const r = await api("/api/connections/sqlite-demo/enabled-tables", {
        method: "PUT",
        cookie,
        body: { enabledTables: tables, dryRun: false },
        timeoutMs: 180_000,
      });
      compileRecords.push({ cycle, tables, startedAt: compileStartedAt, finishedAt: Date.now(), status: r.status, ms: Math.round(r.ms * 10) / 10, ok: r.status === 200 && r.json?.ok !== false });
      const next = Date.now() + COMPILE_INTERVAL_MS;
      while (compileLoopRunning && Date.now() < deadline && Date.now() < next) await sleep(1_000);
    }
  })();

  // 50-way MCP concurrency: 50 independent workers, phase-staggered across
  // the worker interval so requests arrive smoothly instead of as a
  // synchronized burst (bursts alone spike the event loop under 2C).
  const WORKER_INTERVAL_MS = Number(process.env.LUCY_UAT_WORKER_INTERVAL_MS || 2_000);
  const mcpCalls = [];
  const staggerMs = WORKERS > 0 ? WORKER_INTERVAL_MS / WORKERS : 0;
  const beginRecords = [];
  const workers = Promise.all(Array.from({ length: WORKERS }, async (_, w) => {
    const kind = w < 5 ? "lucy_query" : (w < 20 ? "lucy_catalog" : "wiki_search");
    const bearer = workerTokens[w];
    let sessionId = null;
    let began = false;
    let callsSinceBegin = 0;
    let lastBeginAt = 0;
    let beginRound = 0;
    const beginCap = kind === "lucy_query" ? 50 : 180;
    try {
      sessionId = await openMcpSession(bearer);
    } catch (err) {
      mcpCalls.push({
        atMs: Date.now(), worker: w, kind: "initialize", status: 0,
        ms: 0, ok: false, errorCode: err instanceof Error ? err.message : String(err),
      });
      return;
    }
    const ensureQuestion = async () => {
      const wallDue = lastBeginAt > 0 && (Date.now() - lastBeginAt) >= 240_000;
      if (began && callsSinceBegin < beginCap && !wallDue) return true;
      beginRound += 1;
      const begun = await beginQuestion(bearer, sessionId, w, beginRound);
      beginRecords.push({
        worker: w, round: beginRound, atMs: Date.now(), ok: begun.ok, errorCode: begun.errorCode,
      });
      if (!begun.ok) return false;
      began = true;
      callsSinceBegin = 0;
      lastBeginAt = Date.now();
      return true;
    };
    let nextAt = Date.now() + Math.round(w * staggerMs);
    while (Date.now() < deadline) {
      while (Date.now() < deadline && Date.now() < nextAt) {
        await sleep(Math.min(50, Math.max(0, nextAt - Date.now())));
      }
      if (Date.now() >= deadline) break;
      nextAt += WORKER_INTERVAL_MS;
      if (!await ensureQuestion()) {
        mcpCalls.push({
          atMs: Date.now(), worker: w, kind: "lucy_begin_question", status: 200,
          ms: 0, ok: false, errorCode: "begin_question_failed",
        });
        continue;
      }
      const call = kind === "lucy_query"
        ? await mcpCall(bearer, { jsonrpc: "2.0", id: mcpSeq++, method: "tools/call", params: { name: "lucy_query", arguments: { connectionId: "sqlite-demo", measures: ["orders.row_count"] } } }, 60_000, sessionId)
        : kind === "lucy_catalog"
          ? await mcpCall(bearer, { jsonrpc: "2.0", id: mcpSeq++, method: "tools/call", params: { name: "lucy_catalog", arguments: {} } }, 30_000, sessionId)
          : await mcpCall(bearer, { jsonrpc: "2.0", id: mcpSeq++, method: "tools/call", params: { name: "wiki_search", arguments: { query: "demo" } } }, 30_000, sessionId);
      callsSinceBegin += 1;
      const result = call.json?.result;
      const isError = result?.isError === true;
      const errorCode = toolErrorCode(call);
      if (errorCode === "question_budget_exhausted" || result?.data?.reason === "question_budget_exhausted") {
        began = false;
      }
      const ok = call.status === 200 && !call.json?.error && Boolean(result) && !isError;
      let authBinding = null;
      if (call.status === 403 || errorCode === -32003 || result?.data?.reason === "authorization_revoked_after_prepare") {
        authBinding = await readAuthBinding(cookie);
      }
      mcpCalls.push({
        atMs: Date.now(), worker: w, kind, status: call.status,
        ms: Math.round(call.ms * 10) / 10, ok, errorCode,
        ...(authBinding ? { authBinding } : {}),
      });
    }
  }));

  await sleep(Math.max(0, deadline - Date.now()));
  seedLoopRunning = false;
  compileLoopRunning = false;
  await Promise.all([workers, seedLoop, compileLoop].flat());
  let traceStream = null;
  if (streamDone) {
    const streamRes = await streamDone;
    traceStream = lastJsonLine(streamStdout) ?? { inserted: 0, errors: null, parseError: streamStdout.slice(0, 160), stderr: streamStderr.slice(0, 160) };
    traceStream.exit = streamRes;
  }
  await sleep(1_000);
  stopHealth = true;
  await healthLoop;
  const probeRes = await probeDone;
  let probeSamples = [];
  try { probeSamples = JSON.parse(String(probeStdout || "").trim().split("\n").pop() || "[]"); } catch { probeSamples = []; }

  // Restore config and verify cleanup.
  let cleanup = null;
  try {
    const restored = lastJsonLine((await dockerExec(RESTORE_YAML_CODE)).stdout);
    let postPut = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      postPut = await api("/api/connections/sqlite-demo/enabled-tables", {
        method: "PUT", cookie,
        body: { enabledTables: ["orders", "people"], dryRun: false },
        timeoutMs: 180_000,
      });
      if (postPut.status === 200) break;
      await sleep(1_000);
    }
    let postPolicyVersion = null;
    const versionDeadline = Date.now() + 15_000;
    while (Date.now() < versionDeadline) {
      const h = await api("/api/health", { timeoutMs: 8_000 });
      postPolicyVersion = h.json?.data?.policy?.policyVersion ?? null;
      if (prePolicyVersion === null || postPolicyVersion === prePolicyVersion) break;
      await sleep(1_000);
    }
    const residual = lastJsonLine((await dockerExec(RESIDUAL_CODE)).stdout);
    const leftoverTraces = lastJsonLine((await dockerExec(TRACE_ROWS_CODE)).stdout);
    cleanup = {
      restored,
      shaMatchesBackup: Boolean(backup?.sha256 && restored?.sha256 === backup.sha256),
      commitStatus: postPut?.status ?? 0,
      residualRoles: residual?.roleCount ?? null,
      residualUsers: residual?.userIds ?? null,
      postPolicyVersion,
      policyVersionRestored: prePolicyVersion === null || postPolicyVersion === prePolicyVersion,
      leftoverTraceRows: leftoverTraces?.traceRows ?? null,
    };
  } catch (err) {
    cleanup = { error: err instanceof Error ? err.message : String(err) };
  }

  // Stop the sentinel (if the soak ended before its own duration) and collect its summary.
  if (sentinel.exitCode === null && sentinel.signalCode === null) {
    sentinel.kill("SIGTERM");
  }
  const sentinelExit = await sentinelDone;
  let sentinelSummary = null;
  try { sentinelSummary = JSON.parse(readFileSync(sentinelOut, "utf8")); } catch { sentinelSummary = null; }
  if (sentinelStderrText.trim()) {
    try { await writeFile(sentinelStderr, sentinelStderrText.slice(0, 16_384)); } catch { /* ignore */ }
  }

  const finishedAtMs = Date.now();
  const continuityAfter = await captureProcessContinuityHttp({
    baseUrl: WEB, cookie, sinceMs: resolveEffectiveSinceMs(continuityBefore, startedAtMs),
  });
  const continuity = evaluateProcessContinuity(continuityBefore, continuityAfter, {
    sinceMs: resolveEffectiveSinceMs(continuityBefore, startedAtMs),
  });

  const logs = containerLogs(startedAtMs);
  const count = (re) => (logs.match(re) || []).length;
  const logCounts = {
    maxListenersWarnings: count(/MaxListenersExceededWarning/g),
    confirmedStall: count(/webui-replace: confirmed_stall|confirmed_stall/g),
    budgetDeniedHold: count(/webui-replace: budget_denied_hold/g),
    recoveredDuringCooldown: count(/webui-replace: recovered_during_cooldown/g),
    watchdogTerm: count(/webui-replace: TERM pid=/g),
    watchdogKill: count(/webui-replace: KILL pid=/g),
    startFailed: count(/webui-replace: start_failed/g),
    circuitOpenExit: count(/webui-replace: circuit_open_exit/g),
  };

  const latencies = probeSamples.filter((s) => s.status === 200).map((s) => s.ms);
  const liveness = {
    samples: probeSamples.length,
    ok200: latencies.length,
    non200: probeSamples.length - latencies.length,
    statuses: probeSamples.reduce((acc, s) => ({ ...acc, [s.status]: (acc[s.status] ?? 0) + 1 }), {}),
    p50Ms: percentile([...latencies].sort((a, b) => a - b), 0.5),
    p95Ms: percentile([...latencies].sort((a, b) => a - b), 0.95),
    p99Ms: p99(latencies),
    maxMs: latencies.length ? Math.max(...latencies) : null,
    probeExit: probeRes.code,
    probeStderr: probeStderr.slice(0, 200),
    slowSamples: probeSamples.filter((s) => s.ms > 60).map((s) => ({ at: s.at, ms: s.ms, status: s.status })),
  };

  const mcpByKind = {};
  for (const c of mcpCalls) {
    const row = mcpByKind[c.kind] ?? { n: 0, ok: 0, non200: 0, error: 0, maxMs: 0 };
    row.n += 1;
    if (c.ok) row.ok += 1;
    if (c.status !== 200) row.non200 += 1;
    if (c.status === 200 && !c.ok) row.error += 1;
    row.maxMs = Math.max(row.maxMs, c.ms);
    mcpByKind[c.kind] = row;
  }
  const RELOAD_REFUSAL = "EXECUTION_RUNTIME_RELOADING";
  const reloadRefusals = mcpCalls.filter((c) => !c.ok && c.errorCode === RELOAD_REFUSAL).length;
  const unexpectedMcpErrors = mcpCalls.filter((c) => !c.ok && c.errorCode !== RELOAD_REFUSAL).length;
  const forbidden403 = mcpCalls.filter((c) => c.status === 403);
  const unbound403 = forbidden403.filter((c) => !c.authBinding?.policyVersion || !c.authBinding?.snapshotHash);
  const beginOkWorkers = new Set(beginRecords.filter((row) => row.ok).map((row) => row.worker));
  const mcpSummary = {
    total: mcpCalls.length,
    ok: mcpCalls.filter((c) => c.ok).length,
    non200: mcpCalls.filter((c) => c.status !== 200).length,
    jsonRpcOrToolErrors: mcpCalls.filter((c) => c.status === 200 && !c.ok).length,
    reloadRefusals,
    unexpectedErrors: unexpectedMcpErrors,
    okRatePct: mcpCalls.length ? Math.round((mcpCalls.filter((c) => c.ok).length / mcpCalls.length) * 10000) / 100 : 0,
    statuses: mcpCalls.reduce((acc, c) => ({ ...acc, [c.status]: (acc[c.status] ?? 0) + 1 }), {}),
    errorCodes: [...new Set(mcpCalls.map((c) => c.errorCode).filter(Boolean))].slice(0, 20),
    byKind: mcpByKind,
    firstSampleFailures: mcpCalls.filter((c) => !c.ok).slice(0, 10),
  };

  const healthOk = healthSamples.filter((s) => s.status === 200);
  const elP99 = healthSamples.map((s) => s.eventLoopP99Ms).filter((v) => v !== null);
  const elMax = healthSamples.map((s) => s.eventLoopMaxMs).filter((v) => v !== null);
  const healthSummary = {
    samples: healthSamples.length,
    non200: healthSamples.length - healthOk.length,
    maxEventLoopP99Ms: elP99.length ? Math.max(...elP99) : null,
    maxEventLoopMaxMs: elMax.length ? Math.max(...elMax) : null,
  };

  const elapsedMs = finishedAtMs - startedAtMs;
  const seedOk = STREAM_ROWS_PER_TICK > 0
    ? (traceStream?.inserted > 0 && traceStream?.errors === 0)
    : (SEED_ROWS <= 0 ? seedRecords.length === 0 : (seedRecords.length > 0 && seedRecords.every((s) => s.ok)));
  const compileOk = compileRecords.length > 0 && compileRecords.every((c) => c.ok);
  const sentinelOk = sentinelExit.code === 0 && sentinelSummary?.verdict === "PASS" && sentinelSummary?.continuityVerified === true;
  const cleanupOk = Boolean(
    cleanup?.restored && cleanup?.shaMatchesBackup === true && cleanup?.commitStatus === 200
    && cleanup?.residualRoles === 0 && (cleanup?.residualUsers?.length ?? 1) === 0
  );
  const checks = [
    { name: "soak wall-clock >= configured", pass: elapsedMs >= SOAK_MS - 5_000, detail: { elapsedMs, soakMs: SOAK_MS } },
    { name: "liveness-progress 100% 200", pass: liveness.samples > 0 && liveness.non200 === 0, detail: { statuses: liveness.statuses, samples: liveness.samples } },
    { name: "liveness-progress P99 < 150ms", pass: liveness.p99Ms !== null && liveness.p99Ms < 150, detail: { p99Ms: liveness.p99Ms } },
    { name: "MCP calls: no unexpected errors (reload refusals tracked separately)", pass: mcpSummary.total > 0 && mcpSummary.unexpectedErrors === 0, detail: { total: mcpSummary.total, ok: mcpSummary.ok, okRatePct: mcpSummary.okRatePct, reloadRefusals: mcpSummary.reloadRefusals, unexpectedErrors: mcpSummary.unexpectedErrors, errorCodes: mcpSummary.errorCodes } },
    { name: "independent question boundaries", pass: beginOkWorkers.size === WORKERS, detail: { workersWithBegin: beginOkWorkers.size, workers: WORKERS, beginRecords: beginRecords.length } },
    { name: "budget exhaustion negative control", pass: budgetNegative.pass === true, detail: budgetNegative },
    { name: "403 calls bound to policyVersion and snapshotHash", pass: unbound403.length === 0, detail: { forbidden: forbidden403.length, unbound: unbound403.length, samples: forbidden403.slice(0, 8) } },
    { name: "trace purge load seeded", pass: seedOk, detail: { rounds: seedRecords.length, records: seedRecords.slice(0, 3) } },
    { name: "policy compile loops OK", pass: compileOk, detail: { cycles: compileRecords.length, failures: compileRecords.filter((c) => !c.ok).slice(0, 5) } },
    { name: "MaxListenersExceededWarning === 0", pass: logCounts.maxListenersWarnings === 0, detail: { count: logCounts.maxListenersWarnings } },
    { name: "watchdog budget-denied kills === 0", pass: logCounts.watchdogTerm === 0 && logCounts.watchdogKill === 0 && logCounts.circuitOpenExit === 0, detail: logCounts },
    { name: "process continuity", pass: continuity.pass === true, detail: continuity },
    { name: "stability-sentinel --mode=gate PASS", pass: sentinelOk, detail: { exit: sentinelExit, verdict: sentinelSummary?.verdict ?? null, continuityVerified: sentinelSummary?.continuityVerified ?? null, violations: (sentinelSummary?.violations ?? []).slice(0, 10), metrics: sentinelSummary?.metrics ?? null } },
    { name: "fixture cleanup", pass: cleanupOk, detail: cleanup },
  ];
  const verdict = checks.every((c) => c.pass) ? "PASS" : "FAIL";
  Object.assign(report, {
    finishedAt: new Date(finishedAtMs).toISOString(),
    elapsedMs,
    hostLoadFinal: sampleHostLoad(),
    prePolicyVersion,
    initialCompile,
    backup: { sha256: backup.sha256, bytes: backup.bytes },
    batch: { rolesAdded: batch.rolesAdded, bytes: batch.bytes, sha256: batch.sha256 },
    liveness,
    mcp: mcpSummary,
    beginRecords,
    health: healthSummary,
    logs: logCounts,
    seedRecords,
    traceStream,
    compileRecords,
    continuity,
    sentinel: {
      exit: sentinelExit,
      verdict: sentinelSummary?.verdict ?? null,
      continuityVerified: sentinelSummary?.continuityVerified ?? null,
      metrics: sentinelSummary?.metrics ?? null,
      violations: sentinelSummary?.violations ?? [],
    },
    cleanup,
    checks,
    verdict,
  });
  await writeFile(path.join(OUT, "soak-report.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    verdict,
    elapsedMs,
    liveness: { samples: liveness.samples, non200: liveness.non200, p99Ms: liveness.p99Ms, maxMs: liveness.maxMs },
    mcp: { total: mcpSummary.total, ok: mcpSummary.ok, okRatePct: mcpSummary.okRatePct, non200: mcpSummary.non200, reloadRefusals: mcpSummary.reloadRefusals, unexpectedErrors: mcpSummary.unexpectedErrors },
    logs: logCounts,
    sentinel: { exit: sentinelExit, verdict: sentinelSummary?.verdict ?? null, continuityVerified: sentinelSummary?.continuityVerified ?? null },
    failedChecks: checks.filter((c) => !c.pass).map((c) => c.name),
  }));
  process.exit(verdict === "PASS" ? 0 : 1);
}

main().catch((err) => {
  console.error("[req0316-soak] fatal:", err instanceof Error ? err.message : String(err));
  process.exit(2);
});
