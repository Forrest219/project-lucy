#!/usr/bin/env node
/**
 * REQ-0319 local Docker lean UAT driver.
 * Expects deploy/compose/docker-compose.sqlite-demo.yml stack to be running
 * from the repository root. Prints and writes sanitized evidence only.
 */
import { execFile, execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { promisify } from "node:util";
import {
  captureProcessContinuityHttp,
  evaluateProcessContinuity
} from "./lib/process-continuity-gate.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../..");
const WEB = (process.env.UAT_WEBUI || "http://127.0.0.1:55191").replace(/\/+$/, "");
const MCP = (process.env.UAT_MCP || "http://127.0.0.1:57911/mcp").replace(/\/+$/, "");
const PROJECT = process.env.UAT_COMPOSE_PROJECT || "lucy-uat-req0319";
const OUT = process.env.UAT_OUT || path.join(repoRoot, "inbox/req0319-uat");
const OWNER_ID = process.env.UAT_OWNER_ID || "owner";
const OWNER_PASSWORD = process.env.UAT_OWNER_PASSWORD || "req0319-owner-password-1";
const SECOND_ADMIN_ID = process.env.UAT_SECOND_ADMIN_ID || "lucy_admin";
const SECOND_ADMIN_PASSWORD = process.env.UAT_SECOND_ADMIN_PASSWORD || "req0319-second-password-1";
const BOOTSTRAP_TOKEN_FILE = process.env.UAT_BOOTSTRAP_TOKEN_FILE || "";
const FULL_TOKEN = process.env.UAT_FULL_TOKEN || "lucy-sqlite-demo-full-token";
const CONNECTION_ID = "sqlite-demo";
const COMPOSE = [
  "compose",
  "-f", "deploy/compose/docker-compose.sqlite-demo.yml",
  "-f", "deploy/compose/docker-compose.customer-stability.yml",
  "-p", PROJECT
];
const results = [];
const session = { cookie: "" };
const secondSession = { cookie: "" };
const execFileAsync = promisify(execFile);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function docker(args, options = {}) {
  return execFileSync("docker", args, {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: options.timeout ?? 180_000,
    maxBuffer: 64 * 1024 * 1024,
    env: composeEnv()
  });
}

function dockerAsync(args, options = {}) {
  return execFileAsync("docker", args, {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: options.timeout ?? 180_000,
    maxBuffer: 64 * 1024 * 1024,
    env: composeEnv()
  });
}

function composeEnv() {
  const env = { ...process.env };
  if (process.env.UAT_IMAGE) env.LUCY_SQLITE_DEMO_IMAGE = process.env.UAT_IMAGE;
  if (!env.LUCY_SQLITE_DEMO_SECRET_DIR && BOOTSTRAP_TOKEN_FILE) {
    env.LUCY_SQLITE_DEMO_SECRET_DIR = path.dirname(BOOTSTRAP_TOKEN_FILE);
  }
  const webPort = new URL(WEB).port;
  const mcpPort = new URL(MCP).port;
  if (!env.LUCY_SQLITE_DEMO_WEBUI_HOST_PORT && webPort) env.LUCY_SQLITE_DEMO_WEBUI_HOST_PORT = webPort;
  if (!env.LUCY_SQLITE_DEMO_PROXY_HOST_PORT && mcpPort) env.LUCY_SQLITE_DEMO_PROXY_HOST_PORT = mcpPort;
  return env;
}

function compose(args, options = {}) {
  return docker([...COMPOSE, ...args], options);
}

function composeWithOverride(overrideFile, args, options = {}) {
  return docker([
    "compose",
    "-f", "deploy/compose/docker-compose.sqlite-demo.yml",
    "-f", "deploy/compose/docker-compose.customer-stability.yml",
    "-f", overrideFile,
    "-p", PROJECT, ...args
  ], {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: options.timeout ?? 180_000,
    maxBuffer: 64 * 1024 * 1024,
    env: composeEnv()
  });
}

function composeAsync(args, options = {}) {
  return dockerAsync([...COMPOSE, ...args], options);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function apiWith(sessionRef, pathName, init = {}) {
  const started = performance.now();
  const headers = {
    "content-type": "application/json",
    ...(sessionRef.cookie ? { cookie: sessionRef.cookie } : {}),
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
    if (setCookie) sessionRef.cookie = setCookie;
    return { status: response.status, body, text, headers: response.headers, ms: performance.now() - started };
  } catch (error) {
    return {
      status: 0,
      body: null,
      text: "",
      error: error instanceof Error ? error.message : String(error),
      ms: performance.now() - started
    };
  }
}

async function api(pathName, init = {}) {
  return apiWith(session, pathName, init);
}

async function waitForHealth(deadlineMs = 120_000) {
  const started = Date.now();
  while (Date.now() - started < deadlineMs) {
    const [response, ready] = await Promise.all([
      api("/api/health", { timeoutMs: 5_000 }),
      (async () => {
        try {
          const res = await fetch(`${WEB}/api/readyz`, { signal: AbortSignal.timeout(5_000) });
          await res.text();
          return res.status;
        } catch {
          return 0;
        }
      })()
    ]);
    if (response.status === 200 && response.body?.ok === true && ready === 200) return response.body;
    await sleep(500);
  }
  throw new Error("health timeout");
}

async function waitForMcpHealth(deadlineMs = 60_000) {
  const started = Date.now();
  while (Date.now() - started < deadlineMs) {
    try {
      const response = await fetch(MCP, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: "ready", method: "ping" }),
        signal: AbortSignal.timeout(2_000)
      });
      await response.text();
      if (response.status > 0) return;
    } catch { /* not listening yet */ }
    await sleep(250);
  }
  throw new Error("mcp health timeout");
}

async function login() {
  if (BOOTSTRAP_TOKEN_FILE) {
    const token = (await readFile(BOOTSTRAP_TOKEN_FILE, "utf8")).trim();
    const bootstrap = await api("/api/auth/bootstrap", {
      method: "POST",
      headers: { "x-lucy-bootstrap-token": token },
      body: JSON.stringify({ adminId: OWNER_ID, displayName: "REQ0319 Owner", password: OWNER_PASSWORD })
    });
    if (bootstrap.status === 200 || bootstrap.status === 201) return;
  }
  await loginWith(session, OWNER_ID, OWNER_PASSWORD);
}

async function loginWith(sessionRef, adminId, password) {
  const response = await apiWith(sessionRef, "/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ adminId, password })
  });
  assert(response.status === 200, `${adminId} login failed: HTTP ${response.status} ${response.text.slice(0, 200)}`);
}

async function ensureSecondAdmin() {
  const created = await api("/api/admin/admins", {
    method: "POST",
    body: JSON.stringify({
      adminId: SECOND_ADMIN_ID,
      displayName: "REQ0319 Second Admin",
      password: SECOND_ADMIN_PASSWORD,
      role: "owner"
    })
  });
  assert(
    created.status === 200 || created.status === 201 || created.status === 400 || created.status === 409,
    `second admin create failed: HTTP ${created.status} ${created.text.slice(0, 200)}`
  );
  await loginWith(secondSession, SECOND_ADMIN_ID, SECOND_ADMIN_PASSWORD);
  const me = await apiWith(secondSession, "/api/auth/me");
  assert(me.body?.data?.me?.id === SECOND_ADMIN_ID, `second admin identity mismatch: ${me.text.slice(0, 200)}`);
  return me.body.data.me.id;
}

function parseRpc(text) {
  if (!text.startsWith("event:")) return JSON.parse(text);
  const data = text.split("\n").find((line) => line.startsWith("data: "))?.slice(6);
  return data ? JSON.parse(data) : null;
}

async function mcp(token, sessionId, method, params, timeoutMs = 10_000) {
  const headers = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    authorization: `Bearer ${token}`
  };
  if (sessionId) headers["mcp-session-id"] = sessionId;
  const response = await fetch(MCP, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: `${method}-${Math.random()}`, method, params }),
    signal: AbortSignal.timeout(timeoutMs)
  }).catch((error) => ({ status: 0, text: async () => String(error), headers: new Headers() }));
  const text = await response.text();
  let body = null;
  try { body = parseRpc(text); } catch { body = null; }
  return { status: response.status, body, text, sessionId: response.headers.get("mcp-session-id"), retryAfter: response.headers.get("retry-after"), cacheControl: response.headers.get("cache-control") };
}

async function drainSample(method) {
  const headers = {
    accept: "application/json, text/event-stream",
    authorization: `Bearer ${FULL_TOKEN}`
  };
  const init = { method, headers, signal: AbortSignal.timeout(1_000) };
  if (method === "POST") {
    headers["content-type"] = "application/json";
    init.body = JSON.stringify({ jsonrpc: "2.0", id: `drain-${Math.random()}`, method: "ping", params: {} });
  }
  try {
    const response = await fetch(MCP, init);
    const text = await response.text();
    let body = null;
    try { body = parseRpc(text); } catch { body = null; }
    return {
      method,
      status: response.status,
      code: body?.error?.data?.code ?? body?.error?.code ?? body?.code,
      retryAfter: response.headers.get("retry-after"),
      cacheControl: response.headers.get("cache-control"),
      retryable: body?.error?.data?.retryable ?? body?.error?.retryable ?? body?.retryable,
      retryAfterMs: body?.error?.data?.retryAfterMs ?? body?.error?.retryAfterMs ?? body?.retryAfterMs
    };
  } catch (error) {
    return { method, status: 0, error: error instanceof Error ? error.message : String(error) };
  }
}

function coalescedRecords(logs) {
  return logs
    .split("\n")
    .filter((line) => line.includes("reload_coalesced"))
    .map((line) => {
      const start = line.indexOf('{"event":"reload_coalesced"');
      if (start < 0) return null;
      try { return JSON.parse(line.slice(start)); } catch { return null; }
    })
    .filter(Boolean);
}

async function openSession(token) {
  const init = await mcp(token, "", "initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "req0319-uat", version: "1.0" }
  });
  assert(init.status === 200 && init.body && !init.body.error, `initialize failed: HTTP ${init.status} ${init.text.slice(0, 200)}`);
  assert(init.sessionId, "initialize missing Mcp-Session-Id");
  await mcp(token, init.sessionId, "notifications/initialized", {});
  return init.sessionId;
}

async function ensureSqliteDemo() {
  const list = await api("/api/connections");
  const existing = JSON.stringify(list.body ?? {});
  if (existing.includes(`"${CONNECTION_ID}"`)) {
    const enabled = await api(`/api/connections/${CONNECTION_ID}/enabled-tables`, {
      method: "PUT",
      body: JSON.stringify({ enabledTables: ["orders", "people"], dryRun: false })
    });
    if (enabled.status === 200) return enabled;
  }
  const created = await api("/api/connections", {
    method: "POST",
    body: JSON.stringify({ id: CONNECTION_ID, driver: "sqlite", database: "data/sqlite-demo-fixture.sqlite", schemas: ["main"], dryRun: false })
  });
  assert(created.status === 200 && created.body?.ok === true, `connection create failed: HTTP ${created.status} ${created.text.slice(0, 300)}`);
  const structure = await api(`/api/connections/${CONNECTION_ID}/schema-structure`, {
    method: "POST",
    body: JSON.stringify({ schema: "main", tables: ["orders", "people"] })
  });
  assert(structure.status === 200 && structure.body?.ok === true, `schema-structure failed: HTTP ${structure.status}`);
  const yaml = structure.body?.data?.yaml ?? "";
  const validated = await api("/api/catalog/assets/validate", {
    method: "POST",
    body: JSON.stringify({ connectionId: CONNECTION_ID, schema: "main", assetKind: "schema_manifest", filename: "main.yaml", content: yaml })
  });
  assert(validated.status === 200 && validated.body?.data?.valid === true, `manifest validate failed: ${validated.text.slice(0, 200)}`);
  const uploaded = await api("/api/catalog/assets/upload", {
    method: "POST",
    body: JSON.stringify({
      connectionId: CONNECTION_ID, schema: "main", assetKind: "schema_manifest", filename: "main.yaml",
      content: yaml, confirmOverwrite: true
    })
  });
  assert(uploaded.status === 200, `manifest upload failed: HTTP ${uploaded.status}`);
  const enabled = await api(`/api/connections/${CONNECTION_ID}/enabled-tables`, {
    method: "PUT",
    body: JSON.stringify({ enabledTables: ["orders", "people"], dryRun: false })
  });
  assert(enabled.status === 200 && enabled.body?.ok === true, `enabled-tables failed: HTTP ${enabled.status} ${enabled.text.slice(0, 200)}`);
  return enabled;
}

async function record(caseId, fn) {
  const started = performance.now();
  try {
    const detail = await fn();
    results.push({ caseId, status: "PASS", durationMs: Math.round(performance.now() - started), detail });
    console.log(`[req0319] PASS ${caseId}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    results.push({ caseId, status: "FAIL", durationMs: Math.round(performance.now() - started), detail: message });
    console.error(`[req0319] FAIL ${caseId}: ${message}`);
  }
}

async function openSse(sessionId, sink) {
  const controller = new AbortController();
  const task = (async () => {
    try {
      const response = await fetch(MCP, {
        method: "GET",
        headers: {
          accept: "text/event-stream",
          authorization: `Bearer ${FULL_TOKEN}`,
          "mcp-session-id": sessionId
        },
        signal: controller.signal
      });
      sink.status = response.status;
      if (!response.body) return;
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        sink.text += decoder.decode(value, { stream: true });
      }
    } catch { /* aborted or connection closed */ }
  })();
  return { controller, task };
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const health = await waitForHealth();
  await waitForMcpHealth();
  await login();
  const secondAdminId = await ensureSecondAdmin();
  const enabledBefore = await ensureSqliteDemo();
  let handshakeSessions = [];
  const continuityBefore = await captureProcessContinuityHttp({ baseUrl: WEB, cookie: session.cookie, sinceMs: Date.now() });

  await record("UAT-0319-R0", async () => {
    const livez = await fetch(`${WEB}/api/livez`);
    const readyz = await fetch(`${WEB}/api/readyz`);
    assert(livez.status === 200 && readyz.status === 200, `probes failed: livez=${livez.status} readyz=${readyz.status}`);
    assert(health?.ok === true, "health not ok");
    handshakeSessions = await Promise.all(Array.from({ length: 50 }, () => openSession(FULL_TOKEN)));
    const tools = await mcp(FULL_TOKEN, handshakeSessions[0], "tools/list", {});
    assert(tools.status === 200 && tools.body?.result, `tools/list failed: HTTP ${tools.status}`);
    assert(continuityBefore.processRunId, "processRunId missing");
    assert(continuityBefore.uncleanExitCount === 0, `uncleanExitCount=${continuityBefore.uncleanExitCount}`);
    return {
      livez: livez.status,
      readyz: readyz.status,
      admins: [OWNER_ID, secondAdminId],
      handshakes: handshakeSessions.length,
      processRunId: continuityBefore.processRunId,
      uncleanExitCount: continuityBefore.uncleanExitCount
    };
  });

  await record("UAT-0319-01", async () => {
    const beforeLogs = compose(["logs", "--no-color", "lucy"]);
    const beforeCoalesced = coalescedRecords(beforeLogs);
    const parseSseFrames = (text) => text.split("\n\n").map((block) => {
      const lines = block.split("\n");
      let event = null; let data = null; let retry = null;
      for (const line of lines) {
        if (line.startsWith("event: ")) event = line.slice(7).trim();
        else if (line.startsWith("data: ")) data = line.slice(6);
        else if (line.startsWith("retry: ")) retry = Number(line.slice(7));
      }
      return event ? { event, data, retry } : null;
    }).filter(Boolean);
    const sseSinks = [];
    try {
      for (const sessionId of handshakeSessions.slice(0, 20)) {
        const sink = { status: 0, text: "" };
        sink.stream = await openSse(sessionId, sink);
        sseSinks.push(sink);
      }
      await sleep(300);
      const writePromise = api(`/api/connections/${CONNECTION_ID}/enabled-tables`, {
        method: "PUT",
        body: JSON.stringify({ enabledTables: ["orders"], dryRun: false })
      });
      // Let the 1500ms coalescer debounce open the reload window before the
      // 30 POSTs arrive, so they genuinely exercise reload admission buffering.
      await sleep(1700);
      const posts = Array.from({ length: 30 }, (_, index) => mcp(FULL_TOKEN, handshakeSessions[index % 20], "tools/list", {}));
      const responses = await Promise.all(posts);
      const write = await writePromise;
      await sleep(500);
      for (const sink of sseSinks) sink.stream.controller.abort();
      await Promise.allSettled(sseSinks.map((sink) => sink.stream.task));
      const afterLogs = compose(["logs", "--no-color", "lucy"]);
      const newCoalesced = coalescedRecords(afterLogs).slice(beforeCoalesced.length);
      const continuityAfter = await captureProcessContinuityHttp({ baseUrl: WEB, cookie: session.cookie, sinceMs: continuityBefore.serverNowMs ?? Date.now() });
      const continuity = evaluateProcessContinuity(continuityBefore, continuityAfter);
      const violations = continuity.violations;
      const targetGeneration = write.body?.data?.targetGeneration;
      const generationRecord = newCoalesced.find((record) => record.generation === targetGeneration);
      const failures503 = responses.filter((response) => response.status === 503).length;
      const failuresOther = responses.filter((response) => response.status !== 200 && response.status !== 503).length;
      const failedResult = responses.filter((response) => !response.body?.result).length;
      const sseFrames = sseSinks.map((sink) => parseSseFrames(sink.text).filter((frame) => frame.event === "lucy_runtime_reload"));
      const ssePayloads = sseFrames.map((frames) => {
        if (frames.length !== 1) return null;
        try { return JSON.parse(frames[0].data ?? "{}"); } catch { return null; }
      });
      const reloadEvents = sseFrames.filter((frames) => frames.length === 1).length;
      const acquires = afterLogs.split("\n").filter((line) => line.includes('"event":"acquire"')).map((line) => {
        const start = line.indexOf('{"event":"acquire"');
        try { return JSON.parse(line.slice(start)).generation; } catch { return null; }
      }).filter((value) => Number.isInteger(value));
      const closedBefore = afterLogs.split("\n").filter((line) => line.includes("subscription_closed_before_finish")).length
        - beforeLogs.split("\n").filter((line) => line.includes("subscription_closed_before_finish")).length;
      assert(write.status === 200, `reload write failed: HTTP ${write.status} ${write.text.slice(0, 200)}`);
      assert(write.body?.data?.reloadScheduled === true && Number.isFinite(targetGeneration), `write receipt missing reloadScheduled/targetGeneration: ${write.text.slice(0, 200)}`);
      assert(generationRecord, `no reload_coalesced record bound to targetGeneration=${targetGeneration}`);
      assert(generationRecord.mergedChangeCount >= 1, `mergedChangeCount=${generationRecord.mergedChangeCount}`);
      assert(failures503 === 0, `${failures503}/30 POST got 503 during short reload`);
      assert(failuresOther === 0, `${failuresOther}/30 POST got non-200`);
      assert(failedResult === 0, `${failedResult}/30 POST missing tools/list result`);
      assert(generationRecord.bufferedRequestsReleased >= responses.length, `bufferedRequestsReleased=${generationRecord.bufferedRequestsReleased} < ${responses.length}`);
      assert(sseSinks.every((sink) => sink.status === 200), `SSE statuses: ${JSON.stringify(sseSinks.map((sink) => sink.status))}`);
      assert(reloadEvents === 20, `reloadEvents=${reloadEvents}/20`);
      assert(ssePayloads.every((payload) => payload && typeof payload.retryAfterMs === "number" && payload.retryAfterMs > 0 && typeof payload.reason === "string" && Number.isInteger(payload.generation)), "SSE payload missing retryAfterMs/reason/generation");
      const sseGenerations = [...new Set(ssePayloads.map((payload) => payload.generation))];
      assert(sseGenerations.length === 1, `SSE generations differ: ${JSON.stringify(sseGenerations)}`);
      assert(acquires.includes(sseGenerations[0]), `SSE generation ${sseGenerations[0]} not in acquire log ${JSON.stringify(acquires)}`);
      assert(closedBefore === 0 && violations.length === 0, `SSE/continuity failure: closed=${closedBefore} violations=${JSON.stringify(violations)}`);
      return {
        posts: 30, posts503: failures503, bufferedRequestsReleased: generationRecord.bufferedRequestsReleased,
        targetGeneration, sse: 20, sse200: sseSinks.filter((sink) => sink.status === 200).length,
        reloadEvents, sseGeneration: sseGenerations[0], closedBeforeFinish: closedBefore,
        processRunId: continuityAfter.processRunId, violations: violations.length
      };
    } finally {
      for (const sink of sseSinks) { try { sink.stream?.controller.abort(); } catch { /* ignore */ } }
      await Promise.allSettled(sseSinks.map((sink) => sink.stream?.task));
      await api(`/api/connections/${CONNECTION_ID}/enabled-tables`, {
        method: "PUT",
        body: JSON.stringify({ enabledTables: ["orders", "people"], dryRun: false })
      }).catch(() => null);
    }
  });

  await record("UAT-0319-03", async () => {
    const continuityStart = await captureProcessContinuityHttp({
      baseUrl: WEB,
      cookie: session.cookie,
      sinceMs: Date.now()
    });
    const beforeLogs = compose(["logs", "--no-color", "lucy"]);
    const beforeCoalesced = coalescedRecords(beforeLogs);
    const countAcquires = (logs) => logs.split("\n").filter((line) => line.includes('"event":"acquire"')).length;
    const beforeAcquires = countAcquires(beforeLogs);
    const stamp = Date.now().toString(36);
    const schemas = Array.from({ length: 9 }, (_, index) => `uat_${stamp}_${index}`);
    const pending = [];
    for (let index = 0; index < 3; index += 1) {
      const adminSession = index % 2 === 0 ? session : secondSession;
      pending.push(apiWith(adminSession, `/api/connections/${CONNECTION_ID}/enabled-tables`, {
        method: "PUT",
        body: JSON.stringify({ enabledTables: ["orders"], dryRun: false })
      }));
      await sleep(150);
    }
    for (let index = 0; index < 9; index += 1) {
      const adminSession = index % 2 === 0 ? secondSession : session;
      pending.push(apiWith(adminSession, `/api/connections/${CONNECTION_ID}/schemas`, {
        method: "POST",
        body: JSON.stringify({ schema: schemas[index], dryRun: false })
      }));
      await sleep(100);
    }
    const responses = await Promise.all(pending);
    const okResponses = responses.filter((response) => response.status === 200 && response.body?.ok === true);
    const withReceipt = okResponses.filter((response) => response.body?.data?.reloadScheduled === true &&
      Number.isFinite(response.body?.data?.targetGeneration));
    const afterLogs = compose(["logs", "--no-color", "lucy"]);
    const afterCoalesced = coalescedRecords(afterLogs);
    const newCoalesced = afterCoalesced.slice(beforeCoalesced.length);
    const physicalReloads = countAcquires(afterLogs) - beforeAcquires;
    const mergedChangeCount = newCoalesced.reduce((sum, record) => sum + (record.mergedChangeCount ?? 0), 0);
    const actors = [...new Set(newCoalesced.flatMap((record) => record.actors ?? []))].sort();
    const changeTypes = [...new Set(newCoalesced.flatMap((record) => record.changeTypes ?? []))].sort();
    const snapshot = await api("/api/connections");
    const connection = snapshot.body?.data?.connections?.find((item) => item.id === CONNECTION_ID);
    const snapshotSchemas = connection?.schemas ?? [];
    const snapshotEnabled = connection?.enabledTables ?? [];
    const continuityEnd = await captureProcessContinuityHttp({
      baseUrl: WEB,
      cookie: session.cookie,
      sinceMs: continuityStart.serverNowMs ?? Date.now()
    });
    const continuity = evaluateProcessContinuity(continuityStart, continuityEnd);

    // Cleanup after capturing evidence; keeps the lean fixture reusable.
    await Promise.allSettled(schemas.map((schema) => api(`/api/connections/${CONNECTION_ID}/schemas/remove`, {
      method: "POST",
      body: JSON.stringify({ schema, dryRun: false, deleteManifest: false, deleteOverlays: false })
    })));
    await api(`/api/connections/${CONNECTION_ID}/enabled-tables`, {
      method: "PUT",
      body: JSON.stringify({ enabledTables: ["orders", "people"], dryRun: false })
    });

    const failureSummary = responses
      .filter((response) => response.status !== 200)
      .map((response) => ({ status: response.status, code: response.body?.error?.code }));
    assert(okResponses.length === 12, `only ${okResponses.length}/12 mixed writes returned 200: ${JSON.stringify(failureSummary)}`);
    assert(withReceipt.length === 12, `only ${withReceipt.length}/12 responses returned reloadScheduled+targetGeneration`);
    assert(newCoalesced.length >= 1 && newCoalesced.length <= 2, `reload_coalesced=${newCoalesced.length} (expected 1..2)`);
    assert(physicalReloads >= 1 && physicalReloads <= 2, `physicalReloads=${physicalReloads} (expected 1..2)`);
    assert(mergedChangeCount === 12, `mergedChangeCount=${mergedChangeCount} (expected 12)`);
    assert(actors.includes(OWNER_ID) && actors.includes(SECOND_ADMIN_ID), `actors missing: ${JSON.stringify(actors)}`);
    assert(
      changeTypes.includes("enabled_tables_update") && changeTypes.includes("schema_add"),
      `changeTypes missing: ${JSON.stringify(changeTypes)}`
    );
    assert(
      schemas.every((schema) => snapshotSchemas.includes(schema)),
      `final snapshot missing schemas: ${JSON.stringify({ expected: schemas, actual: snapshotSchemas })}`
    );
    assert(snapshotEnabled.length === 1 && snapshotEnabled[0] === "orders", `final enabledTables=${JSON.stringify(snapshotEnabled)}`);
    assert(continuity.violations.length === 0, `process continuity violations: ${JSON.stringify(continuity.violations)}`);
    return {
      writes: 12,
      ok: okResponses.length,
      withReceipt: withReceipt.length,
      reloadCoalesced: newCoalesced.length,
      physicalReloads,
      mergedChangeCount,
      actors,
      changeTypes,
      schemaCount: schemas.length,
      processRunId: continuityEnd.processRunId,
      violations: continuity.violations.length
    };
  });

  await record("UAT-0319-04", async () => {
    const tasks = ["task-queued-old", "task-running-old", "task-legacy-old"];
    const terminalTasks = [
      { taskId: "task-completed-old", status: "completed", finishedAt: "2026-12-26T00:00:00.000Z" },
      { taskId: "task-cancelled-old", status: "cancelled", finishedAt: "2026-12-26T00:00:01.000Z" },
      { taskId: "task-failed-old", status: "failed", finishedAt: "2026-12-26T00:00:02.000Z" }
    ];
    const dir = "/data/lucy/.ktx-ui/semantic-batch-tasks";
    compose(["exec", "-T", "lucy", "sh", "-c", `mkdir -p ${dir}`]);
    for (const [index, taskId] of tasks.entries()) {
      const status = index === 0 ? "queued" : "running";
      const recordJson = JSON.stringify({ taskId, status, runtimeRunId: index < 2 ? "run_old" : undefined });
      compose(["exec", "-T", "lucy", "sh", "-c", `cat > ${dir}/${taskId}.json <<'EOF'\n${recordJson}\nEOF`, "sh"]);
    }
    for (const terminal of terminalTasks) {
      const recordJson = JSON.stringify({ ...terminal, runtimeRunId: "run_old" });
      compose(["exec", "-T", "lucy", "sh", "-c", `cat > ${dir}/${terminal.taskId}.json <<'EOF'\n${recordJson}\nEOF`, "sh"]);
    }
    compose(["restart", "lucy"]);
    await waitForHealth();
    await waitForMcpHealth();
    const afterFirst = tasks.map((taskId) => JSON.parse(compose(["exec", "-T", "lucy", "cat", `${dir}/${taskId}.json`])));
    assert(afterFirst.every((item) => item.status === "interrupted_by_restart"), `not all recovered: ${JSON.stringify(afterFirst)}`);
    assert(afterFirst.every((item) => item.recoveryReason === "instance_restarted" && item.finishedAt), "missing recovery metadata");
    const terminalAfterFirst = terminalTasks.map((terminal) => JSON.parse(compose(["exec", "-T", "lucy", "cat", `${dir}/${terminal.taskId}.json`])));
    assert(
      terminalAfterFirst.every((item, index) =>
        item.status === terminalTasks[index].status &&
        item.finishedAt === terminalTasks[index].finishedAt &&
        item.recoveryReason === undefined
      ),
      `terminal records were rewritten: ${JSON.stringify(terminalAfterFirst)}`
    );
    compose(["restart", "lucy"]);
    await waitForHealth();
    await waitForMcpHealth();
    const afterSecond = tasks.map((taskId) => JSON.parse(compose(["exec", "-T", "lucy", "cat", `${dir}/${taskId}.json`])));
    assert(afterSecond.every((item, index) => item.finishedAt === afterFirst[index].finishedAt && item.status === "interrupted_by_restart"), "second boot rewrote terminal tasks");
    const terminalAfterSecond = terminalTasks.map((terminal) => JSON.parse(compose(["exec", "-T", "lucy", "cat", `${dir}/${terminal.taskId}.json`])));
    assert(
      terminalAfterSecond.every((item, index) => item.finishedAt === terminalTasks[index].finishedAt && item.status === terminalTasks[index].status),
      "second boot rewrote pre-existing terminal records"
    );
    compose([
      "exec", "-T", "lucy", "rm", "-f",
      ...[...tasks, ...terminalTasks.map((terminal) => terminal.taskId)].map((taskId) => `${dir}/${taskId}.json`)
    ]);
    return { recovered: tasks, terminalPreserved: terminalTasks.map((terminal) => terminal.taskId), idempotent: true };
  });

  await record("UAT-0319-05", async () => {
    const freshSession = await openSession(FULL_TOKEN);
    compose(["restart", "lucy"]);
    await waitForHealth();
    await waitForMcpHealth();
    let stale = { status: 0, body: null, text: "" };
    for (let attempt = 0; attempt < 20; attempt += 1) {
      stale = await mcp(FULL_TOKEN, freshSession, "tools/list", {});
      const warming = stale.status === 0 || (stale.status === 503 && stale.body?.error?.code === "EXECUTION_RUNTIME_RELOADING");
      if (!warming) break;
      await sleep(300);
    }
    const recovered = stale.status === 200 && stale.body?.result && !stale.body?.error;
    const structured = stale.body?.error?.data?.code === "MCP_SESSION_EXPIRED" &&
      stale.body?.error?.data?.retryable === true &&
      stale.body?.error?.data?.action === "reinitialize";
    assert(recovered || structured, `stale session got neither transparent recovery nor MCP_SESSION_EXPIRED: HTTP ${stale.status} ${stale.text.slice(0, 300)}`);
    return { staleSessionOutcome: recovered ? "transparent_reinit" : "MCP_SESSION_EXPIRED" };
  });

  await record("UAT-0319-02", async () => {
    // Hold a real admitted config write in flight so the drain window stays open.
    const inFlightWrite = api(`/api/connections/${CONNECTION_ID}/enabled-tables`, {
      method: "PUT",
      body: JSON.stringify({ enabledTables: ["orders"], dryRun: false }),
      timeoutMs: 30_000
    }).catch(() => null);
    await sleep(150);

    let stopError = null;
    let stopped = false;
    const stop = composeAsync(["stop", "-t", "10", "lucy"], { timeout: 30_000 })
      .catch((error) => { stopError = error; })
      .finally(() => { stopped = true; });

    const samples = [];
    const startedAt = Date.now();
    while (!stopped && Date.now() - startedAt < 12_000) {
      const batch = await Promise.all([drainSample("POST"), drainSample("GET")]);
      samples.push(...batch);
      await sleep(10);
    }
    await stop;
    await inFlightWrite;
    const drain503 = samples.filter((sample) => sample.status === 503 && sample.code === "SERVICE_DRAINING");
    const invalid = drain503.filter((sample) => {
      const retryAfter = Number(sample.retryAfter);
      return !Number.isInteger(retryAfter) || retryAfter < 1 || retryAfter > 30 ||
        !String(sample.cacheControl ?? "").includes("no-store") ||
        sample.retryable !== true ||
        !(Number(sample.retryAfterMs) > 0);
    });
    let drainFailure = null;
    try {
      assert(!stopError, `compose stop failed: ${String(stopError)}`);
      assert(drain503.length > 0, `no SERVICE_DRAINING 503 observed: ${JSON.stringify([...new Set(samples.map((sample) => `${sample.method}:${sample.status}:${sample.code ?? sample.error ?? ""}`))])}`);
      assert(invalid.length === 0, `invalid SERVICE_DRAINING 503 envelope: ${JSON.stringify(invalid.slice(0, 3))}`);
    } catch (error) {
      drainFailure = error;
    }
    compose(["up", "-d", "--no-build", "lucy"]);
    await waitForHealth();
    await waitForMcpHealth();
    await api(`/api/connections/${CONNECTION_ID}/enabled-tables`, {
      method: "PUT",
      body: JSON.stringify({ enabledTables: ["orders", "people"], dryRun: false })
    });
    if (drainFailure) throw drainFailure;
    const methods = [...new Set(drain503.map((sample) => sample.method))].sort();
    return {
      drained503: drain503.length,
      methods,
      samples: samples.length,
      retryAfterRange: [Math.min(...drain503.map((sample) => Number(sample.retryAfter))), Math.max(...drain503.map((sample) => Number(sample.retryAfter)))]
    };
  });

  await record("UAT-0319-06", async () => {
    const overrideFile = path.join(OUT, "long-reload-override.yml");
    await writeFile(overrideFile, "services:\n  lucy:\n    environment:\n      LUCY_RELOAD_HOLD_TIMEOUT_MS: \"1000\"\n", "utf8");
    composeWithOverride(overrideFile, ["up", "-d", "--force-recreate", "--no-deps", "--no-build", "lucy"], { timeout: 180_000 });
    await waitForHealth();
    await waitForMcpHealth();
    const me = await api("/api/auth/me");
    if (me.status !== 200) {
      const relogin = await api("/api/auth/login", { method: "POST", body: JSON.stringify({ adminId: OWNER_ID, password: OWNER_PASSWORD }) });
      assert(relogin.status === 200, `relogin after override recreate failed: HTTP ${relogin.status}`);
    }
    const sessions = await Promise.all(Array.from({ length: 3 }, () => openSession(FULL_TOKEN)));
    const samplePromises = [];
    const reloadPromise = (async () => {
      const started = performance.now();
      const response = await api("/api/admin/mcp-runtime/reload", {
        method: "POST",
        body: JSON.stringify({ reason: "uat-0319-06-long-reload" }),
        timeoutMs: 120_000
      });
      return { ...response, ms: Math.round(performance.now() - started) };
    })();
    await sleep(200);
    for (let i = 0; i < 6; i += 1) {
      const sessionId = sessions[i % sessions.length];
      samplePromises.push(mcp(FULL_TOKEN, sessionId, "tools/list", {}).then((r) => ({ method: "POST", status: r.status, body: r.body, retryAfter: r.retryAfter, cacheControl: r.cacheControl })));
    }
    samplePromises.push((async () => {
      try {
        const response = await fetch(MCP, {
          method: "GET",
          headers: { accept: "text/event-stream", authorization: `Bearer ${FULL_TOKEN}`, "mcp-session-id": sessions[0] },
          signal: AbortSignal.timeout(10_000)
        });
        const text = await response.text();
        let body = null; try { body = parseRpc(text); } catch { body = null; }
        return { method: "GET", status: response.status, body, retryAfter: response.headers.get("retry-after"), cacheControl: response.headers.get("cache-control") };
      } catch (error) {
        return { method: "GET", status: 0, body: null, error: String(error) };
      }
    })());
    const reload = await reloadPromise;
    const responses = await Promise.all(samplePromises);
    assert(reload.status === 200, `long reload HTTP ${reload.status} ${reload.text?.slice(0, 200)}`);
    const unavailable = responses.filter((r) => r.status === 503);
    assert(unavailable.length >= 1, `no 503 admission timeout observed: ${JSON.stringify(responses.map((r) => `${r.method}:${r.status}`))}`);
    assert(responses.every((r) => r.status === 200 || r.status === 503), `unexpected statuses: ${JSON.stringify(responses.map((r) => `${r.method}:${r.status}`))}`);
    const invalid = unavailable.filter((r) => {
      const data = r.body?.error?.data ?? {};
      const code = data.code ?? r.body?.error?.code ?? r.body?.code;
      const retryAfter = Number(r.retryAfter ?? "");
      const retryable = data.retryable ?? r.body?.error?.retryable;
      const retryAfterMs = data.retryAfterMs ?? r.body?.error?.retryAfterMs;
      return !(code === "EXECUTION_RUNTIME_RELOADING" || code === "SERVICE_DRAINING") ||
        !Number.isInteger(retryAfter) || retryAfter < 1 || retryAfter > 30 ||
        !String(r.cacheControl ?? "").includes("no-store") ||
        retryable !== true || !(Number(retryAfterMs) > 0);
    });
    assert(invalid.length === 0, `invalid long-reload 503 envelope: ${JSON.stringify(invalid.slice(0, 2))}`);
    let recovered = null;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const r = await mcp(FULL_TOKEN, sessions[0], "tools/list", {});
      if (r.status === 200 && r.body?.result) { recovered = r; break; }
      await sleep(300);
    }
    assert(recovered, "no recovery after long reload timeout");
    return {
      holdTimeoutMs: 1000,
      reloadMs: reload.ms,
      samples: responses.length,
      unavailable503: unavailable.length,
      methods: [...new Set(unavailable.map((r) => r.method))].sort(),
      codes: [...new Set(unavailable.map((r) => r.body?.error?.data?.code ?? r.body?.error?.code ?? r.body?.code))],
      recovery200: true
    };
  });

  const summary = {
    suite: "UAT-SUITE-REQ0319-RELOAD-ZERO-DISRUPTION",
    generatedAt: new Date().toISOString(),
    webui: WEB,
    image: process.env.UAT_IMAGE || "",
    enabledBefore: enabledBefore.body?.data ? { reloadScheduled: enabledBefore.body.data.reloadScheduled, targetGeneration: enabledBefore.body.data.targetGeneration } : null,
    results
  };
  await writeFile(path.join(OUT, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  const lines = [
    "# REQ-0319 local Docker UAT",
    "",
    `- 时间：${summary.generatedAt}`,
    `- 镜像：${summary.image || "未提供"}`,
    `- 堆栈：${WEB} , ${MCP}`,
    "",
    "| 用例 | 结果 | 耗时 ms | 摘要 |",
    "| --- | --- | ---: | --- |",
    ...results.map((item) => `| ${item.caseId} | ${item.status} | ${item.durationMs} | ${item.detail instanceof Object ? JSON.stringify(item.detail).replace(/\|/g, "\\|") : String(item.detail).replace(/\|/g, "\\|")} |`),
    ""
  ];
  await writeFile(path.join(OUT, "report.md"), lines.join("\n"), "utf8");
  const failed = results.filter((item) => item.status !== "PASS");
  console.log(`[req0319] ${results.length - failed.length}/${results.length} PASS; evidence=${OUT}`);
  process.exitCode = failed.length > 0 ? 1 : 0;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
});
