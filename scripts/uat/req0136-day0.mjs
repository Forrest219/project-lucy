#!/usr/bin/env node
/**
 * REQ-0136 Day-0 — Docker lean AP-00 / AP-01 最小正反对照脚本。
 *
 * 目标（只读证据 + 受控 1,550 ms 写锁注入）：
 *   AP-00：核对隔离容器、不可变镜像、角色身份、时钟、初始纯 MCP 真值、
 *          双库 WAL/FULL、权限、实际进程/线程/句柄归属与故障开关；
 *          并用合成负控自证判定器能识别错镜像、缺采、伪成功、代理独有错误、
 *          额外进程更替、故障未命中与写未等待。
 *   AP-01：对 security.sqlite 与 audit.sqlite 分别执行「空载对照」与
 *          「独立进程 BEGIN IMMEDIATE 持锁 1,550 ms 后 ROLLBACK」；
 *          每次六路并发真实 MCP 问数 + 容器内并行 200 ms 探活（livez /
 *          liveness-progress，3 s 超时）+ 解除注入后连续三次合法问数。
 *          核对探活均 200、每端点成功样本 nearest-rank P99 < 150 ms、
 *          事件循环最大值 <= 1,000 ms、故障确实命中（另一连接竞争 SQLITE_BUSY、
 *          六路问数覆盖持锁窗、至少一笔请求跨释放点等待、目标库确有新写入）、
 *          锁确已释放、问数真值（orders.row_count=6 / orders.total_amount=600，
 *          冻结 sqlite-demo lean 夹具）且零额外错误。
 *
 * 判定纪律：
 *   - 产品可观察违约 → FAIL；
 *   - 身份/错镜像/缺采/注入真实性/基线不足 → BLOCKED；
 *   - 只有全部必做证据齐备且满足门槛才 PASS；不得伪造通过。
 *
 * 边界：
 *   - 只面向已运行的独立容器（拒绝 lucy-demo* 共享栈）；不执行 compose/down/up/restart；
 *   - 仅 loopback HTTP；禁止线上目标；
 *   - 不读取任何凭据文件或环境文件；身份只从环境变量读取且不入报告；
 *   - 报告默认脱敏、以排他方式写入新目录（拒绝覆盖既有文件）。
 *
 * 执行参数（环境变量；不通过命令行传递凭据）：
 *   LUCY_UAT_CONTAINER          必需，独立容器名（拒绝 lucy-demo*）
 *   LUCY_UAT_WEB                默认 http://127.0.0.1:55181（仅 loopback origin）
 *   LUCY_UAT_MCP                默认 http://127.0.0.1:57883/mcp（仅 loopback）
 *   LUCY_UAT_EXPECTED_IMAGE     必需，不可变摘要（sha256:<64hex> 或 name@sha256:<64hex>）
 *   LUCY_UAT_EXPECTED_GIT_SHA   可选，40 hex，用于核对 /api/version gitSha
 *   LUCY_UAT_ADMIN_COOKIE       必需，管理员会话 Cookie 请求头值（不落盘）
 *   LUCY_UAT_MCP_TOKEN          必需，纯 MCP Bearer token（不落盘）
 *   LUCY_UAT_CONTAINER_WEB_PORT 可选，容器回环 WebUI 端口，默认 5174
 *   LUCY_UAT_OBSERVE_MS         可选，每臂观察窗口，默认 60000（< 60000 判 BLOCKED）
 *   LUCY_UAT_ARM_LABEL          可选，baseline / candidate 等对照标签（仅记录）
 *   LUCY_UAT_OUT 或 --out <dir> 证据目录；目录必须不存在（排他创建 report.json）
 *
 * 关于「先失败后通过」：
 *   同一脚本分别对改前（baseline）与候选（candidate）镜像运行。改前同步写主线程
 *   在 1,550 ms 持锁窗内应表现为探活/事件循环超限 → FAIL；候选异步隔离应保持
 *   探活与事件循环达标的同形证据 → PASS。脚本不预设或伪造某臂结果。
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import {
  captureProcessContinuityContainer,
  captureProcessContinuityHttp,
  evaluateProcessContinuity,
  resolveEffectiveSinceMs,
} from "./lib/process-continuity-gate.mjs";
import {
  SUITE_ID,
  THRESHOLDS,
  buildSecretList,
  computeTargetDelta,
  evaluateAp00,
  evaluateArm,
  evaluateRun,
  round1,
  runDetectorSelfTest,
  safeCode,
  sanitizeReport,
  scanReportForLeaks,
  validateConfig,
} from "./req0136-day0-judge.mjs";
import {
  DB_PATHS,
  HEARTBEAT_PATH,
  buildClockScript,
  buildLockClearScript,
  buildLockHolderScript,
  buildOwnershipScript,
  buildProbeScript,
  buildSnapshotScript,
  lastJsonLine,
} from "./req0136-day0-container.mjs";

const QUERY_CONNECTION = "sqlite-demo";
const QUERY_MEASURES = Object.freeze(["orders.row_count", "orders.total_amount"]);
const MCP_SESSION_POOL_SIZE = 6;
const PROBE_INTERVAL_MS = THRESHOLDS.probeIntervalMs;
const PROBE_TIMEOUT_MS = THRESHOLDS.probeTimeoutMs;
const LOCK_HOLD_MS = THRESHOLDS.lockHoldMs;
const CONTENTION_BUSY_MS = 120;
const QUERY_TIMEOUT_MS = THRESHOLDS.queryTimeoutMs;
const HOST_CPU_COUNT = os.cpus().length || 1;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function fingerprint(value) {
  return createHash("sha256").update(String(value ?? "")).digest("hex").slice(0, 16);
}

function parseArgs(argv) {
  const parsed = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      parsed.help = true;
      continue;
    }
    if (arg === "--out") {
      if (i + 1 >= argv.length) throw Object.assign(new Error("out_arg_missing"), { code: "out_arg_missing" });
      parsed.out = argv[i + 1];
      i += 1;
      continue;
    }
    if (arg.startsWith("--out=")) {
      parsed.out = arg.slice("--out=".length);
      continue;
    }
    throw Object.assign(new Error("unknown_argument"), { code: "unknown_argument" });
  }
  return parsed;
}

function usageText() {
  return [
    "Usage: node scripts/uat/req0136-day0.mjs [--out <new-dir>] [--help]",
    "Env: LUCY_UAT_CONTAINER LUCY_UAT_WEB LUCY_UAT_MCP LUCY_UAT_EXPECTED_IMAGE",
    "     LUCY_UAT_EXPECTED_GIT_SHA LUCY_UAT_ADMIN_COOKIE LUCY_UAT_MCP_TOKEN",
    "     LUCY_UAT_CONTAINER_WEB_PORT LUCY_UAT_OBSERVE_MS LUCY_UAT_ARM_LABEL LUCY_UAT_OUT",
  ].join("\n");
}

function defaultOutDir() {
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);
  return path.resolve("inbox", "uat-req0136-day0", `run-${stamp}-${randomBytes(3).toString("hex")}`);
}

function parseMcpBody(text) {
  if (typeof text !== "string" || !text.trim()) return null;
  try { return JSON.parse(text); } catch { /* 可能是 SSE */ }
  const frames = [...text.matchAll(/^data:\s*(.*)$/gm)].map((match) => match[1]);
  for (let i = frames.length - 1; i >= 0; i -= 1) {
    try { return JSON.parse(frames[i]); } catch { /* 尝试下一帧 */ }
  }
  return null;
}

function extractQueryTruth(result) {
  if (!result || typeof result !== "object") return { observed: null, rowCount: null };
  let payload = null;
  if (result.structuredContent && typeof result.structuredContent === "object") payload = result.structuredContent;
  else if (result.data && typeof result.data === "object") payload = result.data;
  let rows = payload && Array.isArray(payload.rows) ? payload.rows : null;
  let headers = payload ? (payload.headers ?? payload.columns ?? null) : null;
  if (!rows) {
    for (const item of Array.isArray(result.content) ? result.content : []) {
      if (!item || item.type !== "text" || typeof item.text !== "string") continue;
      try {
        const parsed = JSON.parse(item.text);
        if (parsed && Array.isArray(parsed.rows)) {
          rows = parsed.rows;
          headers = parsed.headers ?? parsed.columns ?? headers;
          break;
        }
      } catch { /* 非 JSON 文本块 */ }
    }
  }
  if (!rows) return { observed: null, rowCount: 0 };
  const rowCount = rows.length;
  if (rowCount === 0) return { observed: null, rowCount };
  const first = rows[0];
  let rowCountValue = null;
  let totalAmountValue = null;
  const assign = (key, value) => {
    const rawKey = typeof key === "string" ? key : key && typeof key.name === "string" ? key.name : "";
    if (!rawKey) return;
    const numeric = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(numeric)) return;
    if (/(?:^|[._])row_count$/i.test(rawKey) || rawKey === "order_count") {
      if (rowCountValue === null) rowCountValue = numeric;
    } else if (/(?:^|[._])total_amount$/i.test(rawKey)) {
      if (totalAmountValue === null) totalAmountValue = numeric;
    }
  };
  if (Array.isArray(first)) {
    if (Array.isArray(headers) && headers.length > 0) {
      headers.forEach((header, index) => assign(header, first[index]));
    }
    if (rowCountValue === null && totalAmountValue === null) {
      const numbers = first.map((value) => (typeof value === "number" ? value : Number(value))).filter((value) => Number.isFinite(value));
      if (numbers.length >= 2) {
        rowCountValue = numbers[0];
        totalAmountValue = numbers[1];
      }
    }
  } else if (first && typeof first === "object") {
    for (const [key, value] of Object.entries(first)) assign(key, value);
  }
  return { observed: { rowCount: rowCountValue, totalAmount: totalAmountValue }, rowCount };
}

function extractErrorCode(json, result) {
  const raw = json?.error?.code ?? result?.data?.reason ?? result?.data?.error?.code ?? null;
  return raw === null || raw === undefined ? null : safeCode(raw);
}

async function rawFetchJson(url, { method = "GET", headers = {}, body, timeoutMs = 15000 } = {}) {
  const started = performance.now();
  try {
    const res = await fetch(url, {
      method,
      headers: {
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    return {
      status: res.status,
      headers: res.headers,
      json: parseMcpBody(text),
      ms: round1(performance.now() - started),
      transportError: null,
    };
  } catch (error) {
    const name = error && error.name ? String(error.name) : "fetch_error";
    return {
      status: 0,
      headers: null,
      json: null,
      ms: round1(performance.now() - started),
      transportError: name === "TimeoutError" || /abort/i.test(name) ? "timeout" : safeCode(name),
    };
  }
}

function runContainerNode(container, script, timeoutMs = 30000) {
  const result = spawnSync("docker", ["exec", "-i", container, "node", "-"], {
    input: script,
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
  });
  return {
    status: result.status === null || result.status === undefined ? 1 : result.status,
    stdout: result.stdout || "",
    stderrBytes: (result.stderr || "").length,
    spawnError: result.error ? safeCode(result.error.code || result.error.name) : null,
  };
}

function startContainerNdjson(container, script) {
  const child = spawn("docker", ["exec", "-i", container, "node", "-"], { stdio: ["pipe", "pipe", "pipe"] });
  const events = [];
  const waiters = new Set();
  let buffer = "";
  let closed = false;
  let exitCode = null;
  let spawnError = null;
  let stderrBytes = 0;

  const resolveWaiters = (event) => {
    for (const waiter of [...waiters]) {
      if (waiter.predicate(event)) {
        waiters.delete(waiter);
        clearTimeout(waiter.timer);
        waiter.resolve(event);
      }
    }
  };
  const flushLines = () => {
    let index;
    while ((index = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      if (!line.trim()) continue;
      let event;
      try { event = JSON.parse(line); } catch { continue; }
      events.push(event);
      resolveWaiters(event);
    }
  };
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => { buffer += chunk; flushLines(); });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => { stderrBytes += chunk.length; });
  child.on("error", (error) => {
    spawnError = safeCode(error && (error.code || error.name));
    for (const waiter of [...waiters]) {
      waiters.delete(waiter);
      clearTimeout(waiter.timer);
      waiter.resolve(null);
    }
  });
  child.on("close", (code) => {
    closed = true;
    exitCode = code === null || code === undefined ? null : code;
    if (buffer.trim()) {
      try {
        const event = JSON.parse(buffer.trim());
        events.push(event);
        resolveWaiters(event);
      } catch { /* 忽略残行 */ }
      buffer = "";
    }
    for (const waiter of [...waiters]) {
      waiters.delete(waiter);
      clearTimeout(waiter.timer);
      waiter.resolve(null);
    }
  });
  child.stdin.on("error", () => {});
  child.stdin.end(script);

  return {
    get closed() { return closed; },
    get exitCode() { return exitCode; },
    get spawnError() { return spawnError; },
    get stderrBytes() { return stderrBytes; },
    events,
    waitForEvent(predicate, waitMs = 10000) {
      const existing = events.find(predicate);
      if (existing) return Promise.resolve(existing);
      if (closed) return Promise.resolve(null);
      return new Promise((resolve) => {
        const waiter = { predicate, resolve, timer: null };
        waiter.timer = setTimeout(() => {
          waiters.delete(waiter);
          resolve(null);
        }, waitMs);
        waiters.add(waiter);
      });
    },
    waitClose(waitMs = 10000) {
      if (closed) return Promise.resolve(exitCode);
      return new Promise((resolve) => {
        let settled = false;
        const finish = (code) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(code);
        };
        const timer = setTimeout(() => finish(null), waitMs);
        child.once("close", (code) => finish(code === null || code === undefined ? null : code));
        child.once("error", () => finish(null));
      });
    },
    kill(signal = "SIGTERM") {
      if (!closed) {
        try { child.kill(signal); } catch { /* 已退出 */ }
      }
    },
  };
}

function dockerInspect(container) {
  const result = spawnSync("docker", ["inspect", container], {
    encoding: "utf8",
    timeout: 15000,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.status !== 0) return { ok: false, errorCode: "docker_inspect_failed" };
  try {
    const parsed = JSON.parse(result.stdout);
    const row = Array.isArray(parsed) ? parsed[0] : null;
    if (!row || typeof row !== "object") return { ok: false, errorCode: "inspect_empty" };
    return { ok: true, row };
  } catch {
    return { ok: false, errorCode: "inspect_parse_failed" };
  }
}

function buildStackEvidence(inspectRow, config, containerName) {
  const labels = inspectRow && inspectRow.Config && inspectRow.Config.Labels ? inspectRow.Config.Labels : {};
  const mounts = inspectRow && Array.isArray(inspectRow.Mounts) ? inspectRow.Mounts : [];
  const dataMount = mounts.find((mount) => mount && mount.Destination === "/data/lucy") || null;
  const volumeName = dataMount && dataMount.Type === "volume" ? String(dataMount.Name || "") : "";
  const shortName = String((inspectRow && inspectRow.Name) || containerName || "").replace(/^\//, "");
  const composeProject = labels["com.docker.compose.project"] ? String(labels["com.docker.compose.project"]) : null;
  const composeService = labels["com.docker.compose.service"] ? String(labels["com.docker.compose.service"]) : null;
  const volumeIsSharedDemo = /(?:^|_)lucy-demo-data$/.test(volumeName);
  const sharedDemoContainer = /^lucy-demo(?:$|-)/i.test(shortName)
    || String(composeProject || "").toLowerCase() === "lucy-demo"
    || volumeIsSharedDemo;
  return {
    inspectOk: true,
    running: Boolean(inspectRow && inspectRow.State && inspectRow.State.Running === true),
    containerName: shortName,
    sharedDemoContainer,
    composeProject,
    composeService,
    volumeName: volumeName || null,
    volumeType: dataMount ? dataMount.Type ?? null : null,
    volumeIsSharedDemo,
    imageId: inspectRow && typeof inspectRow.Image === "string" ? inspectRow.Image : null,
    configImage: inspectRow && inspectRow.Config && typeof inspectRow.Config.Image === "string" ? inspectRow.Config.Image : null,
    repoDigests: inspectRow && Array.isArray(inspectRow.RepoDigests)
      ? inspectRow.RepoDigests.filter((item) => typeof item === "string")
      : [],
    expectedImage: config.expectedImage,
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
  };
}

async function readVersion(config) {
  const res = await rawFetchJson(`${config.web}/api/version`, { timeoutMs: 10000 });
  const data = res.json && res.json.data && typeof res.json.data === "object" ? res.json.data : {};
  return {
    status: res.status,
    ok: Boolean(res.json && res.json.ok === true),
    gitSha: typeof data.gitSha === "string" ? data.gitSha : null,
    gitDirty: typeof data.gitDirty === "boolean" ? data.gitDirty : null,
    expectedGitSha: config.expectedGitSha || null,
    transportError: res.transportError,
  };
}

async function readAdminIdentity(config, cookie) {
  const res = await rawFetchJson(`${config.web}/api/auth/me`, {
    headers: cookie ? { cookie } : {},
    timeoutMs: 10000,
  });
  const data = res.json && res.json.data && typeof res.json.data === "object" ? res.json.data : {};
  const me = data.me && typeof data.me === "object" ? data.me : null;
  return {
    status: res.status,
    ok: Boolean(res.json && res.json.ok === true),
    mode: typeof data.mode === "string" ? data.mode : null,
    role: me && typeof me.role === "string" ? me.role : null,
    enabled: Boolean(me && me.enabled === true),
    idPresent: Boolean(me && typeof me.id === "string" && me.id.length > 0),
    transportError: res.transportError,
  };
}

async function readHealth(ctx) {
  const res = await rawFetchJson(`${ctx.config.web}/api/health`, { timeoutMs: 5000 });
  if (res.status !== 200 || !res.json || res.json.ok !== true) {
    return { status: res.status, ok: false, eventLoop: null, transportError: res.transportError };
  }
  const data = res.json.data && typeof res.json.data === "object" ? res.json.data : {};
  const el = data.eventLoop && typeof data.eventLoop === "object" ? data.eventLoop : null;
  return {
    status: res.status,
    ok: true,
    eventLoop: el ? {
      p99Ms: Number.isFinite(Number(el.p99Ms)) ? Number(el.p99Ms) : null,
      maxMs: Number.isFinite(Number(el.maxMs)) ? Number(el.maxMs) : null,
      windowSeconds: Number.isFinite(Number(el.windowSeconds)) ? Number(el.windowSeconds) : null,
    } : null,
  };
}

async function sampleClock(container) {
  const hostBefore = Date.now();
  const result = runContainerNode(container, buildClockScript(), 10000);
  const hostAfter = Date.now();
  const parsed = lastJsonLine(result.stdout);
  const containerMs = parsed && Number.isFinite(Number(parsed.nowMs)) ? Number(parsed.nowMs) : null;
  const hostMs = Math.round((hostBefore + hostAfter) / 2);
  return {
    hostMs,
    containerMs,
    skewMs: containerMs === null ? null : containerMs - hostMs,
    status: result.status,
    spawnError: result.spawnError,
  };
}

async function openMcpSession(ctx, name) {
  const baseHeaders = {
    accept: "application/json, text/event-stream",
    authorization: `Bearer ${ctx.secrets.mcpToken}`,
    "x-mcp-tool-profile": "legacy",
  };
  const init = await rawFetchJson(ctx.config.mcp, {
    method: "POST",
    headers: baseHeaders,
    body: {
      jsonrpc: "2.0",
      id: `req0136-init-${name}`,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "req0136-day0", version: "0.1.0" },
      },
    },
    timeoutMs: 15000,
  });
  const sessionId = init.headers ? init.headers.get("mcp-session-id") : null;
  const initOk = init.status === 200 && !(init.json && init.json.error) && Boolean(init.json && init.json.result);
  let initializedStatus = null;
  if (initOk && sessionId) {
    const notification = await rawFetchJson(ctx.config.mcp, {
      method: "POST",
      headers: { ...baseHeaders, "mcp-session-id": sessionId },
      body: { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
      timeoutMs: 10000,
    });
    initializedStatus = notification.status;
  }
  const initializedOk = initializedStatus !== null && initializedStatus >= 200 && initializedStatus < 300;
  return {
    name,
    status: init.status,
    ok: initOk && Boolean(sessionId) && initializedOk,
    sessionId: sessionId || null,
    sessionIdPresent: Boolean(sessionId),
    initializedStatus,
    transportError: init.transportError,
    initErrorCode: init.json && init.json.error ? safeCode(init.json.error.code ?? "error") : null,
  };
}

async function closeMcpSession(ctx, session) {
  if (!session || !session.sessionId) return null;
  try {
    const res = await fetch(ctx.config.mcp, {
      method: "DELETE",
      headers: {
        authorization: `Bearer ${ctx.secrets.mcpToken}`,
        "mcp-session-id": session.sessionId,
        "x-mcp-tool-profile": "legacy",
      },
      signal: AbortSignal.timeout(5000),
    });
    try { await res.text(); } catch { /* 忽略响应体 */ }
    return res.status >= 200 && res.status < 300;
  } catch {
    return false;
  }
}

async function readToolsList(ctx, session) {
  if (!session || !session.sessionId) {
    return { status: 0, ok: false, count: null, hasLucyQuery: false, transportError: "session_missing" };
  }
  const res = await rawFetchJson(ctx.config.mcp, {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${ctx.secrets.mcpToken}`,
      "mcp-session-id": session.sessionId,
      "x-mcp-tool-profile": "legacy",
    },
    body: { jsonrpc: "2.0", id: "req0136-tools-list", method: "tools/list", params: {} },
    timeoutMs: 15000,
  });
  const tools = res.json && res.json.result && Array.isArray(res.json.result.tools) ? res.json.result.tools : null;
  const names = tools ? tools.map((tool) => (tool && typeof tool.name === "string" ? tool.name : "")).filter(Boolean) : [];
  return {
    status: res.status,
    ok: res.status === 200 && !(res.json && res.json.error) && Array.isArray(tools),
    count: tools ? tools.length : null,
    hasLucyQuery: names.includes("lucy_query") || names.includes("data_query_run"),
    transportError: res.transportError,
  };
}

async function mcpQueryRecord(ctx, session, label, sessionIndex) {
  const startMs = Date.now();
  const started = performance.now();
  if (!session || !session.sessionId) {
    return {
      label,
      sessionIndex,
      startMs,
      endMs: Date.now(),
      durationMs: round1(performance.now() - started),
      status: 0,
      transportError: "session_unavailable",
      jsonRpcError: null,
      isError: null,
      errorCode: "session_unavailable",
      resultPresent: false,
      observed: null,
      resultRowCount: null,
      harnessError: null,
    };
  }
  const res = await rawFetchJson(ctx.config.mcp, {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${ctx.secrets.mcpToken}`,
      "mcp-session-id": session.sessionId,
      "x-mcp-tool-profile": "legacy",
    },
    body: {
      jsonrpc: "2.0",
      id: `req0136-${label}-${sessionIndex}-${Date.now()}`,
      method: "tools/call",
      params: {
        name: "lucy_query",
        arguments: { connectionId: QUERY_CONNECTION, measures: QUERY_MEASURES },
      },
    },
    timeoutMs: QUERY_TIMEOUT_MS,
  });
  const json = res.json;
  const result = json && json.result && typeof json.result === "object" ? json.result : null;
  const truth = extractQueryTruth(result);
  return {
    label,
    sessionIndex,
    startMs,
    endMs: Date.now(),
    durationMs: round1(performance.now() - started),
    status: res.status,
    transportError: res.transportError,
    jsonRpcError: json && json.error ? { code: safeCode(json.error.code ?? "error") } : null,
    isError: result ? result.isError === true : null,
    errorCode: extractErrorCode(json, result),
    resultPresent: Boolean(result),
    observed: truth.observed,
    resultRowCount: truth.rowCount,
    harnessError: null,
  };
}

async function runSixWayQueries(ctx, prefix) {
  const sessions = Array.isArray(ctx.sessions) ? ctx.sessions.slice(0, MCP_SESSION_POOL_SIZE) : [];
  const tasks = Array.from({ length: MCP_SESSION_POOL_SIZE }, (_, index) => {
    const session = sessions[index] || null;
    return mcpQueryRecord(ctx, session, `${prefix}-six-${index}`, index);
  });
  return Promise.all(tasks);
}

async function runSequentialQueries(ctx, prefix) {
  const session = Array.isArray(ctx.sessions) && ctx.sessions.length > 0 ? ctx.sessions[0] : null;
  const out = [];
  for (let index = 0; index < 3; index += 1) {
    out.push(await mcpQueryRecord(ctx, session, `${prefix}-${index}`, 0));
  }
  return out;
}

function overlayWriterPragma(db, live) {
  if (!db || typeof db !== "object") return db;
  const next = { ...db, probeSynchronous: db.synchronous ?? null };
  if (live && typeof live === "object" && Number.isFinite(live.synchronous)) {
    next.synchronous = live.synchronous;
    next.synchronousSource = "writer";
    if (typeof live.journal_mode === "string" && live.journal_mode) next.journalMode = live.journal_mode;
  } else {
    next.synchronous = null;
    next.synchronousSource = "writer_unobserved";
  }
  return next;
}

async function readLiveWriterPragmas(ctx) {
  const res = await rawFetchJson(`${ctx.config.web}/api/admin/audit/status`, {
    headers: ctx.secrets.adminCookie ? { cookie: ctx.secrets.adminCookie } : {},
    timeoutMs: 10000,
  });
  const body = res.json && typeof res.json === "object" ? res.json : {};
  const sqlite = body.sqlite && typeof body.sqlite === "object" ? body.sqlite : {};
  const security = body.security && typeof body.security === "object" ? body.security : {};
  return {
    status: res.status,
    ok: res.status === 200,
    audit: {
      journal_mode: typeof sqlite.journal_mode === "string" ? sqlite.journal_mode : null,
      synchronous: typeof sqlite.synchronous === "number" ? sqlite.synchronous : null,
    },
    security: {
      journal_mode: typeof security.journal_mode === "string" ? security.journal_mode : null,
      synchronous: typeof security.synchronous === "number" ? security.synchronous : null,
    },
    transportError: res.transportError,
  };
}

async function readDbSnapshot(ctx) {
  const result = runContainerNode(
    ctx.config.container,
    buildSnapshotScript({ securityPath: DB_PATHS.security, auditPath: DB_PATHS.audit }),
    30000,
  );
  const parsed = lastJsonLine(result.stdout);
  if (!(parsed && typeof parsed === "object")) {
    return { ok: false, error: "snapshot_failed", security: null, audit: null, recon: null };
  }
  const live = await readLiveWriterPragmas(ctx);
  return {
    ...parsed,
    security: overlayWriterPragma(parsed.security, live.ok ? live.security : null),
    audit: overlayWriterPragma(parsed.audit, live.ok ? live.audit : null),
    writerPragmas: live,
  };
}

async function readOwnership(ctx) {
  const result = runContainerNode(
    ctx.config.container,
    buildOwnershipScript({
      securityPath: DB_PATHS.security,
      auditPath: DB_PATHS.audit,
      heartbeatPath: HEARTBEAT_PATH,
    }),
    20000,
  );
  const parsed = lastJsonLine(result.stdout);
  if (parsed && typeof parsed === "object") return parsed;
  return {
    heartbeat: null,
    threads: null,
    holders: null,
    appHoldsSecurity: false,
    appHoldsAudit: false,
    otherHolderPids: null,
    faultSwitches: { checked: false, enabled: [], observedKeys: [] },
  };
}

async function waitForTargetDelta(ctx, dbKey, before, timeoutMs = 5000) {
  const started = Date.now();
  let snapshot = await readDbSnapshot(ctx);
  let delta = before && snapshot ? computeTargetDelta(dbKey, before, snapshot) : null;
  while (!(delta && delta.changed === true) && Date.now() - started < timeoutMs) {
    await sleep(250);
    snapshot = await readDbSnapshot(ctx);
    delta = before && snapshot ? computeTargetDelta(dbKey, before, snapshot) : null;
  }
  return { snapshot, delta, waitedMs: Date.now() - started };
}

function normalizeContention(contention) {
  if (!contention || typeof contention !== "object") return null;
  return {
    busy: contention.busy === true,
    elapsedMs: Number.isFinite(Number(contention.elapsedMs)) ? Number(contention.elapsedMs) : null,
    code: contention.code ? safeCode(contention.code) : null,
  };
}

function summarizeLockProcess(events, dbKey, exitCode) {
  const acquired = events.find((event) => event && event.event === "lock_acquired");
  const failed = events.find((event) => event && event.event === "lock_failed");
  const rollbackFailed = events.find((event) => event && event.event === "lock_rollback_failed");
  const released = [...events].reverse().find((event) => event && event.event === "lock_released");
  return {
    acquired: Boolean(acquired) && !failed,
    dbKey,
    acquiredAtMs: acquired && Number.isFinite(Number(acquired.acquiredAtMs)) ? Number(acquired.acquiredAtMs) : null,
    contention: acquired ? normalizeContention(acquired.contention) : null,
    releasedAtMs: released && Number.isFinite(Number(released.releasedAtMs)) ? Number(released.releasedAtMs) : null,
    heldMs: released && Number.isFinite(Number(released.heldMs)) ? Number(released.heldMs) : null,
    requestedHoldMs: LOCK_HOLD_MS,
    rolledBack: Boolean(released && released.rolledBack === true) && !rollbackFailed,
    failure: failed
      ? safeCode(failed.reason ?? "lock_failed")
      : rollbackFailed
        ? "rollback_failed"
        : null,
    processExitCode: exitCode === null || exitCode === undefined ? null : exitCode,
    spawnError: null,
  };
}

function summarizeProbeProcess(proc, observeMs) {
  if (!proc) {
    return {
      exitCode: null,
      spawnError: "not_started",
      startSeen: false,
      endSeen: false,
      plannedStartAtMs: null,
      plannedEndAtMs: null,
      endedAtMs: null,
      eventCount: 0,
      stderrBytes: 0,
      samples: { livez: [], livenessProgress: [] },
    };
  }
  const startEvent = proc.events.find((event) => event && event.event === "probe_start");
  const endEvent = [...proc.events].reverse().find((event) => event && event.event === "probe_end");
  const samples = { livez: [], livenessProgress: [] };
  for (const event of proc.events) {
    if (!event || event.event !== "sample") continue;
    const record = {
      tickId: event.tickId,
      endpoint: event.endpoint,
      startMs: event.startMs,
      endMs: event.endMs,
      durationMs: event.durationMs,
      status: event.status,
      ok: event.ok === true,
      error: event.error ? safeCode(event.error) : null,
    };
    if (event.endpoint === "livez") samples.livez.push(record);
    else if (event.endpoint === "liveness-progress") samples.livenessProgress.push(record);
  }
  return {
    exitCode: proc.exitCode,
    spawnError: proc.spawnError,
    startSeen: Boolean(startEvent),
    endSeen: Boolean(endEvent),
    plannedStartAtMs: startEvent && Number.isFinite(Number(startEvent.startedAtMs)) ? Number(startEvent.startedAtMs) : null,
    plannedEndAtMs: startEvent
      ? Number(startEvent.startedAtMs) + Number(startEvent.observeMs ?? observeMs)
      : null,
    endedAtMs: endEvent && Number.isFinite(Number(endEvent.endedAtMs)) ? Number(endEvent.endedAtMs) : null,
    eventCount: proc.events.length,
    stderrBytes: proc.stderrBytes,
    samples,
  };
}

function emptyArm(dbKey, kind) {
  return {
    id: `${dbKey}:${kind}`,
    dbKey,
    kind,
    startedAtMs: null,
    endedAtMs: null,
    observeMs: null,
    harnessError: null,
    probe: null,
    eventLoop: { before: null, after: null },
    sixWay: [],
    followup: kind === "control" ? [] : null,
    lock: null,
    faultWindow: null,
    db: { before: null, afterQueries: null, deltaWaitMs: null, snapshotError: null },
    recovery: kind === "injected" ? { queries: [], lockCleared: null, lockClearError: null } : null,
    process: { continuity: null, processRunIdBefore: null, processRunIdAfter: null },
  };
}

async function runArm(ctx, dbKey, kind) {
  const startedAtMs = Date.now();
  const arm = emptyArm(dbKey, kind);
  arm.startedAtMs = startedAtMs;
  arm.observeMs = ctx.config.observeMs;
  const contBefore = captureProcessContinuityContainer(ctx.config.container, startedAtMs);
  let probeProc = null;
  let lockProc = null;
  try {
    const healthBefore = await readHealth(ctx);
    arm.eventLoop.before = healthBefore.eventLoop;
    arm.db.before = await readDbSnapshot(ctx);

    probeProc = startContainerNdjson(ctx.config.container, buildProbeScript({
      port: ctx.config.containerWebPort,
      observeMs: ctx.config.observeMs,
      intervalMs: PROBE_INTERVAL_MS,
      timeoutMs: PROBE_TIMEOUT_MS,
    }));
    const startEvent = await probeProc.waitForEvent((event) => event && event.event === "probe_start", 10000);
    if (!startEvent) {
      arm.harnessError = "probe_start_missing";
    } else {
      await sleep(300);
      if (kind === "injected") {
        lockProc = startContainerNdjson(ctx.config.container, buildLockHolderScript({
          dbPath: DB_PATHS[dbKey],
          dbKey,
          holdMs: LOCK_HOLD_MS,
          contentionBusyMs: CONTENTION_BUSY_MS,
        }));
        const acquiredEvent = await lockProc.waitForEvent(
          (event) => event && (event.event === "lock_acquired" || event.event === "lock_failed"),
          8000,
        );
        if (!acquiredEvent) {
          arm.lock = {
            acquired: false,
            dbKey,
            failure: "lock_acquire_timeout",
            processExitCode: null,
            spawnError: lockProc.spawnError ? safeCode(lockProc.spawnError) : null,
          };
        } else if (acquiredEvent.event !== "lock_acquired") {
          arm.lock = {
            acquired: false,
            dbKey,
            failure: safeCode(acquiredEvent.reason ?? "lock_failed"),
            processExitCode: null,
            spawnError: lockProc.spawnError ? safeCode(lockProc.spawnError) : null,
          };
        }
        arm.sixWay = await runSixWayQueries(ctx, `${dbKey}-${kind}`);
        if (lockProc) {
          await lockProc.waitForEvent(
            (event) => event && (event.event === "lock_released" || event.event === "lock_failed" || event.event === "lock_rollback_failed"),
            8000,
          );
          const exitCode = await lockProc.waitClose(6000);
          const summary = summarizeLockProcess(lockProc.events, dbKey, exitCode);
          if (lockProc.spawnError) summary.spawnError = safeCode(lockProc.spawnError);
          arm.lock = summary;
          if (summary.acquired && Number.isFinite(summary.acquiredAtMs) && Number.isFinite(summary.releasedAtMs)) {
            const skew = Number.isFinite(ctx.clockSkewMs) ? ctx.clockSkewMs : 0;
            arm.faultWindow = {
              acquiredAtMs: summary.acquiredAtMs - skew,
              releasedAtMs: summary.releasedAtMs - skew,
              clockSkewMs: skew,
              source: "host_adjusted",
            };
          }
        }
      } else {
        await sleep(500);
        arm.sixWay = await runSixWayQueries(ctx, `${dbKey}-${kind}`);
      }

      if (kind === "injected") {
        const waited = await waitForTargetDelta(ctx, dbKey, arm.db.before, 5000);
        arm.db.afterQueries = waited.snapshot;
        arm.db.deltaWaitMs = waited.waitedMs;
        arm.recovery.queries = await runSequentialQueries(ctx, `${dbKey}-recovery`);
        const clearResult = runContainerNode(
          ctx.config.container,
          buildLockClearScript({ dbPath: DB_PATHS[dbKey], busyMs: 1500 }),
          10000,
        );
        const parsedClear = lastJsonLine(clearResult.stdout);
        if (parsedClear && typeof parsedClear === "object") {
          arm.recovery.lockCleared = {
            acquired: parsedClear.acquired === true,
            elapsedMs: Number.isFinite(Number(parsedClear.elapsedMs)) ? Number(parsedClear.elapsedMs) : null,
            code: parsedClear.code ? safeCode(parsedClear.code) : null,
          };
        } else {
          arm.recovery.lockCleared = null;
          arm.recovery.lockClearError = "lock_clear_probe_failed";
        }
      } else {
        arm.db.afterQueries = await readDbSnapshot(ctx);
        arm.db.deltaWaitMs = 0;
        arm.followup = await runSequentialQueries(ctx, `${dbKey}-followup`);
      }

      const closeCode = await probeProc.waitClose(ctx.config.observeMs + 15000);
      if (closeCode === null) {
        probeProc.kill("SIGKILL");
        await probeProc.waitClose(2000);
      }
      arm.probe = summarizeProbeProcess(probeProc, ctx.config.observeMs);
      const healthAfter = await readHealth(ctx);
      arm.eventLoop.after = healthAfter.eventLoop;
    }
  } catch (error) {
    arm.harnessError = safeCode(error && (error.code || error.name || "arm_error"));
  } finally {
    if (!arm.probe && probeProc) {
      if (!probeProc.closed) {
        probeProc.kill("SIGTERM");
        await sleep(100);
        if (!probeProc.closed) probeProc.kill("SIGKILL");
        await probeProc.waitClose(2000);
      }
      arm.probe = summarizeProbeProcess(probeProc, ctx.config.observeMs);
    }
    if (lockProc && !lockProc.closed) {
      lockProc.kill("SIGTERM");
      await sleep(150);
      if (!lockProc.closed) lockProc.kill("SIGKILL");
      await lockProc.waitClose(2000);
    }
    if (!arm.eventLoop.after) {
      const healthAfter = await readHealth(ctx);
      arm.eventLoop.after = healthAfter.eventLoop;
    }
  }
  arm.endedAtMs = Date.now();
  const contAfter = captureProcessContinuityContainer(ctx.config.container, startedAtMs);
  arm.process = {
    continuity: {
      before: contBefore,
      after: contAfter,
      evaluated: evaluateProcessContinuity(contBefore, contAfter, { sinceMs: startedAtMs }),
    },
    processRunIdBefore: contBefore ? contBefore.processRunId ?? null : null,
    processRunIdAfter: contAfter ? contAfter.processRunId ?? null : null,
  };
  return arm;
}

async function runAp00(ctx) {
  const inspect = dockerInspect(ctx.config.container);
  const stack = inspect.ok
    ? buildStackEvidence(inspect.row, ctx.config, ctx.config.container)
    : { inspectOk: false, expectedImage: ctx.config.expectedImage };
  const version = await readVersion(ctx.config);
  const clock = await sampleClock(ctx.config.container);
  const admin = await readAdminIdentity(ctx.config, ctx.secrets.adminCookie);
  const sessions = await Promise.all(
    Array.from({ length: MCP_SESSION_POOL_SIZE }, (_, index) => openMcpSession(ctx, `pool-${index}`)),
  );
  const openSessions = sessions.filter((session) => session.ok && session.sessionId);
  ctx.sessions = openSessions;
  const first = openSessions[0] || sessions[0] || null;
  const toolsList = first
    ? await readToolsList(ctx, first)
    : { status: 0, ok: false, count: null, hasLucyQuery: false, transportError: "session_missing" };
  const truth = first ? await mcpQueryRecord(ctx, first, "ap00-truth", 0) : null;
  const database = await readDbSnapshot(ctx);
  const ownership = await readOwnership(ctx);
  const detectorSelfTest = runDetectorSelfTest();
  const contAfter = captureProcessContinuityContainer(ctx.config.container, ctx.continuitySinceMs);
  const continuity = {
    before: ctx.continuityBefore,
    after: contAfter,
    evaluated: evaluateProcessContinuity(ctx.continuityBefore, contAfter, { sinceMs: ctx.continuitySinceMs }),
  };
  const evidence = {
    stack,
    version,
    clock,
    admin,
    mcp: {
      sessionPoolSize: sessions.length,
      sessionsOk: openSessions.length,
      initStatus: first ? first.status : 0,
      initOk: Boolean(first && first.ok === true),
      sessionIdPresent: Boolean(first && first.sessionIdPresent === true),
      initTransportError: first ? first.transportError : "session_missing",
      toolsList,
    },
    truth,
    database,
    ownership,
    continuity,
    detectorSelfTest,
  };
  const evaluation = evaluateAp00(evidence);
  return { evidence, evaluation };
}

async function writeReportNoOverwrite(outDir, reportObject) {
  if (existsSync(outDir)) {
    throw Object.assign(new Error("out_dir_exists"), { code: "out_dir_exists" });
  }
  const absoluteOut = path.resolve(outDir);
  await mkdir(path.dirname(absoluteOut), { recursive: true });
  await mkdir(absoluteOut);
  const targetPath = path.join(absoluteOut, "report.json");
  const payload = JSON.stringify(reportObject, null, 2) + "\n";
  await writeFile(targetPath, payload, { flag: "wx", mode: 0o600 });
  return targetPath;
}

function extractFirstFailure(ap00, armResults) {
  if (ap00 && Array.isArray(ap00.failures) && ap00.failures.length > 0) {
    return { scope: "AP-00", rule: ap00.failures[0].rule, detail: ap00.failures[0].detail ?? "" };
  }
  if (ap00 && Array.isArray(ap00.missing) && ap00.missing.length > 0) {
    return { scope: "AP-00", rule: ap00.missing[0].rule, detail: ap00.missing[0].detail ?? "" };
  }
  if (armResults) {
    for (const dbKey of ["security", "audit"]) {
      for (const kind of ["control", "injected"]) {
        const result = armResults[dbKey] ? armResults[dbKey][kind] : null;
        if (!result) continue;
        if (Array.isArray(result.failures) && result.failures.length > 0) {
          return { scope: `${dbKey}:${kind}`, rule: result.failures[0].rule, detail: result.failures[0].detail ?? "" };
        }
        if (Array.isArray(result.missing) && result.missing.length > 0) {
          return { scope: `${dbKey}:${kind}`, rule: result.missing[0].rule, detail: result.missing[0].detail ?? "" };
        }
      }
    }
  }
  return null;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(usageText() + "\n");
    return;
  }
  const startedAtMs = Date.now();
  const rawConfig = {
    container: process.env.LUCY_UAT_CONTAINER,
    web: process.env.LUCY_UAT_WEB || "http://127.0.0.1:55181",
    mcp: process.env.LUCY_UAT_MCP || "http://127.0.0.1:57883/mcp",
    expectedImage: process.env.LUCY_UAT_EXPECTED_IMAGE,
    expectedGitSha: process.env.LUCY_UAT_EXPECTED_GIT_SHA,
    adminCookie: process.env.LUCY_UAT_ADMIN_COOKIE,
    mcpToken: process.env.LUCY_UAT_MCP_TOKEN || process.env.LUCY_MCP_BEARER,
    observeMs: process.env.LUCY_UAT_OBSERVE_MS,
    containerWebPort: process.env.LUCY_UAT_CONTAINER_WEB_PORT,
    outDir: args.out || process.env.LUCY_UAT_OUT || defaultOutDir(),
    armLabel: process.env.LUCY_UAT_ARM_LABEL,
  };
  const validation = validateConfig(rawConfig);
  const secrets = {
    adminCookie: String(rawConfig.adminCookie ?? "").trim(),
    mcpToken: String(rawConfig.mcpToken ?? "").trim(),
  };
  const secretsList = buildSecretList(secrets);

  if (!validation.ok) {
    const parameters = {
      container: validation.config.container || null,
      armLabel: validation.config.armLabel,
      web: validation.config.web,
      mcp: validation.config.mcp,
      expectedImage: validation.config.expectedImage,
      expectedGitSha: validation.config.expectedGitSha,
      observeMs: validation.config.observeMs,
      lockHoldMs: LOCK_HOLD_MS,
      probeIntervalMs: PROBE_INTERVAL_MS,
      probeTimeoutMs: PROBE_TIMEOUT_MS,
      containerWebPort: validation.config.containerWebPort,
      outDir: validation.config.outDir || null,
    };
    const summary = {
      verdict: "BLOCKED",
      stage: "config",
      missing: validation.missing,
      invalid: validation.invalid,
    };
    if (validation.config.outDir) {
      try {
        const minimal = {
          suite: SUITE_ID,
          kind: "req0136-day0-ap00-ap01-minimal",
          scriptVersion: "1.0",
          startedAt: new Date(startedAtMs).toISOString(),
          finishedAt: new Date().toISOString(),
          parameters,
          configValidation: { missing: validation.missing, invalid: validation.invalid },
          overall: { verdict: "BLOCKED", failures: [], missing: [], summary },
          verdict: "BLOCKED",
          summary,
        };
        const sanitized = sanitizeReport(minimal, secretsList);
        const leakCheck = scanReportForLeaks(JSON.stringify(sanitized), secretsList);
        if (!leakCheck.clean) throw Object.assign(new Error("redaction_leak"), { code: "redaction_leak" });
        sanitized.redaction = { applied: true, leakCheck };
        await writeReportNoOverwrite(validation.config.outDir, sanitized);
      } catch {
        /* 配置非法时不写出证据；仅返回参数错误摘要 */
      }
    }
    process.stderr.write(JSON.stringify(summary) + "\n");
    process.exitCode = 2;
    return;
  }

  const config = validation.config;
  const ctx = {
    config,
    secrets,
    sessions: [],
    continuitySinceMs: Date.now(),
    continuityBefore: null,
    clockSkewMs: null,
  };
  ctx.continuityBefore = captureProcessContinuityContainer(config.container, ctx.continuitySinceMs);

  const hostLoadInitial = sampleHostLoad();
  const report = {
    suite: SUITE_ID,
    kind: "req0136-day0-ap00-ap01-minimal",
    scriptVersion: "1.0",
    startedAt: new Date(startedAtMs).toISOString(),
    finishedAt: null,
    parameters: {
      container: config.container,
      armLabel: config.armLabel,
      web: config.web,
      mcp: config.mcp,
      expectedImage: config.expectedImage,
      expectedGitSha: config.expectedGitSha,
      observeMs: config.observeMs,
      lockHoldMs: LOCK_HOLD_MS,
      probeIntervalMs: PROBE_INTERVAL_MS,
      probeTimeoutMs: PROBE_TIMEOUT_MS,
      containerWebPort: config.containerWebPort,
      outDir: config.outDir,
      queryConnection: QUERY_CONNECTION,
      queryMeasures: [...QUERY_MEASURES],
      expectedTruth: { ordersRowCount: 6, ordersTotalAmount: 600 },
      hostCpuCount: HOST_CPU_COUNT,
    },
    identityFingerprints: {
      admin: fingerprint(secrets.adminCookie),
      mcp: fingerprint(secrets.mcpToken),
    },
    hostLoadInitial,
    hostLoadFinal: null,
    detectorSelfTest: null,
    ap00: null,
    arms: { security: { control: null, injected: null }, audit: { control: null, injected: null } },
    continuity: { overall: null, http: null },
    db: { initial: null, final: null },
    cleanup: { sessionsOpened: 0, sessionsClosed: 0 },
    overall: null,
    verdict: "BLOCKED",
    firstFailure: null,
    summary: null,
  };

  let armResults = { security: { control: null, injected: null }, audit: { control: null, injected: null } };
  let overallContinuity = null;
  let ap00Evaluation = null;

  try {
    const ap00Run = await runAp00(ctx);
    ap00Evaluation = ap00Run.evaluation;
    ctx.clockSkewMs = ap00Run.evidence.clock.skewMs;
    report.ap00 = {
      verdict: ap00Evaluation.verdict,
      failures: ap00Evaluation.failures,
      missing: ap00Evaluation.missing,
      summary: ap00Evaluation.summary,
      evidence: ap00Run.evidence,
    };
    report.detectorSelfTest = ap00Run.evidence.detectorSelfTest;
    report.db.initial = ap00Run.evidence.database;
    const expectedProcessRunId = ap00Run.evidence.ownership?.heartbeat?.processRunId
      ?? ctx.continuityBefore?.processRunId
      ?? null;

    let httpContinuity = null;
    if (ap00Evaluation.verdict === "PASS") {
      const httpSinceMs = Date.now();
      const httpBefore = await captureProcessContinuityHttp({
        baseUrl: config.web,
        cookie: secrets.adminCookie,
        sinceMs: resolveEffectiveSinceMs(null, httpSinceMs),
        timeoutMs: 8000,
      });
      const order = [
        ["security", "control"],
        ["audit", "control"],
        ["security", "injected"],
        ["audit", "injected"],
      ];
      for (const [dbKey, kind] of order) {
        const arm = await runArm(ctx, dbKey, kind);
        const evaluation = evaluateArm(arm, expectedProcessRunId ? { expectedProcessRunId } : {});
        armResults[dbKey][kind] = evaluation;
        report.arms[dbKey][kind] = {
          verdict: evaluation.verdict,
          failures: evaluation.failures,
          missing: evaluation.missing,
          summary: evaluation.summary,
          evidence: arm,
        };
      }
      const httpAfter = await captureProcessContinuityHttp({
        baseUrl: config.web,
        cookie: secrets.adminCookie,
        sinceMs: resolveEffectiveSinceMs(httpBefore, httpSinceMs),
        timeoutMs: 8000,
      });
      const httpEvaluated = evaluateProcessContinuity(httpBefore, httpAfter, {
        sinceMs: resolveEffectiveSinceMs(httpBefore, httpSinceMs),
      });
      httpContinuity = {
        before: httpBefore,
        after: httpAfter,
        evaluated: httpEvaluated,
      };
    }

    const contOverallAfter = captureProcessContinuityContainer(config.container, ctx.continuitySinceMs);
    overallContinuity = {
      before: ctx.continuityBefore,
      after: contOverallAfter,
      evaluated: evaluateProcessContinuity(ctx.continuityBefore, contOverallAfter, { sinceMs: ctx.continuitySinceMs }),
    };
    report.continuity.overall = overallContinuity;
    report.continuity.http = httpContinuity;
  } finally {
    try { report.db.final = await readDbSnapshot(ctx); } catch { report.db.final = null; }
    const closeResults = await Promise.all((ctx.sessions || []).map((session) => closeMcpSession(ctx, session)));
    report.cleanup = {
      sessionsOpened: ctx.sessions.length,
      sessionsClosed: closeResults.filter((item) => item === true).length,
    };
    report.hostLoadFinal = sampleHostLoad();
  }

  const draft = { ...report };
  const sanitizedDraft = sanitizeReport(draft, secretsList);
  let leakCheck = scanReportForLeaks(JSON.stringify(sanitizedDraft), secretsList);
  if (!leakCheck.clean) {
    // 脱敏失败绝不落盘原始报告。
    process.stderr.write(JSON.stringify({ verdict: "FAIL", rule: "report_redaction_leak", categories: leakCheck.categories }) + "\n");
    process.exitCode = 2;
    return;
  }

  const overall = evaluateRun({
    configValidation: validation,
    ap00: ap00Evaluation,
    armResults,
    overallContinuity,
    redaction: { leakCheck },
  });
  report.overall = overall;
  report.verdict = overall.verdict;
  report.firstFailure = extractFirstFailure(ap00Evaluation, armResults);
  report.summary = {
    verdict: overall.verdict,
    ap00: ap00Evaluation ? ap00Evaluation.verdict : null,
    arms: overall.summary ? overall.summary.arms : null,
    firstFailure: report.firstFailure,
    probeThresholds: {
      p99BelowMs: THRESHOLDS.probeP99MaxMs,
      eventLoopMaxMs: THRESHOLDS.eventLoopMaxMs,
      lockHoldMs: LOCK_HOLD_MS,
      observeMinMs: THRESHOLDS.observeMinMs,
    },
  };
  report.finishedAt = new Date().toISOString();

  const sanitizedFinal = sanitizeReport(report, secretsList);
  const finalLeakCheck = scanReportForLeaks(JSON.stringify(sanitizedFinal), secretsList);
  if (!finalLeakCheck.clean) {
    process.stderr.write(JSON.stringify({ verdict: "FAIL", rule: "report_redaction_leak", categories: finalLeakCheck.categories }) + "\n");
    process.exitCode = 2;
    return;
  }
  sanitizedFinal.redaction = { applied: true, leakCheck: finalLeakCheck };

  let reportPath = null;
  try {
    reportPath = await writeReportNoOverwrite(config.outDir, sanitizedFinal);
  } catch (error) {
    const code = safeCode(error && (error.code || error.name || "report_write_failed"));
    process.stderr.write(JSON.stringify({ verdict: overall.verdict, stage: "report_write", error: code }) + "\n");
    process.exitCode = 2;
    return;
  }

  process.stdout.write(JSON.stringify({
    verdict: overall.verdict,
    ap00: ap00Evaluation ? ap00Evaluation.verdict : null,
    arms: overall.summary ? overall.summary.arms : null,
    firstFailure: report.firstFailure,
    reportPath,
  }) + "\n");
  process.exitCode = overall.verdict === "PASS" ? 0 : overall.verdict === "FAIL" ? 1 : 2;
}

main().catch((error) => {
  const code = safeCode(error && (error.code || error.name || "unexpected_error"));
  process.stderr.write(JSON.stringify({ verdict: "BLOCKED", stage: "runner", error: code }) + "\n");
  process.exitCode = 2;
});
