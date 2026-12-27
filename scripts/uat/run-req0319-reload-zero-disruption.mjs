#!/usr/bin/env node
/**
 * REQ-0319 local Docker lean UAT driver.
 * Expects deploy/compose/docker-compose.sqlite-demo.yml stack to be running
 * from the repository root. Prints and writes sanitized evidence only.
 */
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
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
const BOOTSTRAP_TOKEN_FILE = process.env.UAT_BOOTSTRAP_TOKEN_FILE || "";
const FULL_TOKEN = process.env.UAT_FULL_TOKEN || "lucy-sqlite-demo-full-token";
const CONNECTION_ID = "sqlite-demo";
const COMPOSE = ["compose", "-f", "deploy/compose/docker-compose.sqlite-demo.yml", "-p", PROJECT];
const results = [];
let cookie = "";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function docker(args, options = {}) {
  return execFileSync("docker", args, {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: options.timeout ?? 180_000,
    maxBuffer: 64 * 1024 * 1024
  });
}

function compose(args, options = {}) {
  return docker([...COMPOSE, ...args], options);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function api(pathName, init = {}) {
  const started = performance.now();
  const headers = {
    "content-type": "application/json",
    ...(cookie ? { cookie } : {}),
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
    if (setCookie) cookie = setCookie;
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

async function waitForHealth(deadlineMs = 120_000) {
  const started = Date.now();
  while (Date.now() - started < deadlineMs) {
    const response = await api("/api/health", { timeoutMs: 5_000 });
    if (response.status === 200 && response.body?.ok === true) return response.body;
    await sleep(500);
  }
  throw new Error("health timeout");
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
  const response = await api("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ adminId: OWNER_ID, password: OWNER_PASSWORD })
  });
  assert(response.status === 200, `owner login failed: HTTP ${response.status} ${response.text.slice(0, 200)}`);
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
  return { status: response.status, body, text, sessionId: response.headers.get("mcp-session-id") };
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
  await login();
  const enabledBefore = await ensureSqliteDemo();
  const sessionId = await openSession(FULL_TOKEN);
  const continuityBefore = await captureProcessContinuityHttp({ baseUrl: WEB, cookie, sinceMs: Date.now() });

  await record("UAT-0319-R0", async () => {
    const livez = await fetch(`${WEB}/api/livez`);
    const readyz = await fetch(`${WEB}/api/readyz`);
    assert(livez.status === 200 && readyz.status === 200, `probes failed: livez=${livez.status} readyz=${readyz.status}`);
    assert(health?.ok === true, "health not ok");
    const tools = await mcp(FULL_TOKEN, sessionId, "tools/list", {});
    assert(tools.status === 200 && tools.body?.result, `tools/list failed: HTTP ${tools.status}`);
    assert(continuityBefore.processRunId, "processRunId missing");
    return { livez: livez.status, readyz: readyz.status, processRunId: continuityBefore.processRunId, uncleanExitCount: continuityBefore.uncleanExitCount };
  });

  await record("UAT-0319-01", async () => {
    const sseSinks = Array.from({ length: 20 }, () => ({ status: 0, text: "" }));
    const streams = await Promise.all(sseSinks.map((sink) => openSse(sessionId, sink)));
    await sleep(300);
    const posts = Array.from({ length: 30 }, () => mcp(FULL_TOKEN, sessionId, "tools/list", {}));
    const writes = (async () => {
      await sleep(20);
      return api(`/api/connections/${CONNECTION_ID}/enabled-tables`, {
        method: "PUT",
        body: JSON.stringify({ enabledTables: ["orders"], dryRun: false })
      });
    })();
    const write = await writes;
    const responses = await Promise.all(posts);
    await sleep(500);
    for (const stream of streams) stream.controller.abort();
    await Promise.allSettled(streams.map((stream) => stream.task));
    const continuityAfter = await captureProcessContinuityHttp({ baseUrl: WEB, cookie, sinceMs: continuityBefore.serverNowMs ?? Date.now() });
    const continuity = evaluateProcessContinuity(continuityBefore, continuityAfter);
    const violations = continuity.violations;
    const failures503 = responses.filter((response) => response.status === 503).length;
    const failuresOther = responses.filter((response) => response.status !== 200 && response.status !== 503).length;
    const reloadEvents = sseSinks.filter((sink) => sink.text.includes("event: lucy_runtime_reload")).length;
    assert(write.status === 200, `reload write failed: HTTP ${write.status} ${write.text.slice(0, 200)}`);
    assert(failures503 === 0, `${failures503}/30 POST got 503 during short reload`);
    assert(failuresOther === 0, `${failuresOther}/30 POST got non-200`);
    assert(violations.length === 0, `process continuity violations: ${JSON.stringify(violations)}`);
    await api(`/api/connections/${CONNECTION_ID}/enabled-tables`, {
      method: "PUT",
      body: JSON.stringify({ enabledTables: ["orders", "people"], dryRun: false })
    });
    return { posts: 30, posts503: failures503, sse: 20, reloadEvents, processRunId: continuityAfter.processRunId, violations: violations.length };
  });

  await record("UAT-0319-03", async () => {
    const beforeLogs = compose(["logs", "--no-color", "lucy"]);
    const payloads = Array.from({ length: 12 }, (_, index) => index % 2 === 0 ? ["orders"] : ["orders", "people"]);
    const responses = await Promise.all(payloads.map((enabledTables) => api(`/api/connections/${CONNECTION_ID}/enabled-tables`, {
      method: "PUT",
      body: JSON.stringify({ enabledTables, dryRun: false })
    })));
    const okResponses = responses.filter((response) => response.status === 200);
    const withReceipt = okResponses.filter((response) => response.body?.data?.reloadScheduled === true &&
      Number.isFinite(response.body?.data?.targetGeneration));
    const afterLogs = compose(["logs", "--no-color", "lucy"]);
    const coalesced = afterLogs.split("\n").filter((line) => line.includes("reload_coalesced")).length -
      beforeLogs.split("\n").filter((line) => line.includes("reload_coalesced")).length;
    await api(`/api/connections/${CONNECTION_ID}/enabled-tables`, {
      method: "PUT",
      body: JSON.stringify({ enabledTables: ["orders", "people"], dryRun: false })
    });
    assert(okResponses.length === 12, `only ${okResponses.length}/12 concurrent writes returned 200`);
    assert(withReceipt.length === 12, `only ${withReceipt.length}/12 responses returned reloadScheduled+targetGeneration`);
    assert(coalesced >= 1 && coalesced <= 2, `reload_coalesced=${coalesced} (expected 1..2)`);
    return { writes: 12, ok: okResponses.length, withReceipt: withReceipt.length, reloadCoalesced: coalesced };
  });

  await record("UAT-0319-04", async () => {
    const tasks = ["task-queued-old", "task-running-old", "task-legacy-old"];
    const dir = "/data/lucy/.ktx-ui/semantic-batch-tasks";
    compose(["exec", "-T", "lucy", "sh", "-c", `mkdir -p ${dir}`]);
    for (const [index, taskId] of tasks.entries()) {
      const status = index === 0 ? "queued" : "running";
      const recordJson = JSON.stringify({ taskId, status, runtimeRunId: index < 2 ? "run_old" : undefined });
      compose(["exec", "-T", "lucy", "sh", "-c", `cat > ${dir}/${taskId}.json <<'EOF'\n${recordJson}\nEOF`, "sh"]);
    }
    compose(["restart", "lucy"]);
    await waitForHealth();
    const afterFirst = tasks.map((taskId) => JSON.parse(compose(["exec", "-T", "lucy", "cat", `${dir}/${taskId}.json`])));
    assert(afterFirst.every((item) => item.status === "interrupted_by_restart"), `not all recovered: ${JSON.stringify(afterFirst)}`);
    assert(afterFirst.every((item) => item.recoveryReason === "instance_restarted" && item.finishedAt), "missing recovery metadata");
    compose(["restart", "lucy"]);
    await waitForHealth();
    const afterSecond = tasks.map((taskId) => JSON.parse(compose(["exec", "-T", "lucy", "cat", `${dir}/${taskId}.json`])));
    assert(afterSecond.every((item, index) => item.finishedAt === afterFirst[index].finishedAt && item.status === "interrupted_by_restart"), "second boot rewrote terminal tasks");
    compose(["exec", "-T", "lucy", "rm", "-f", `${dir}/${tasks[0]}.json`, `${dir}/${tasks[1]}.json`, `${dir}/${tasks[2]}.json`]);
    return { recovered: tasks, idempotent: true };
  });

  await record("UAT-0319-05", async () => {
    const freshSession = await openSession(FULL_TOKEN);
    compose(["restart", "lucy"]);
    await waitForHealth();
    const stale = await mcp(FULL_TOKEN, freshSession, "tools/list", {});
    const recovered = stale.status === 200 && stale.body?.result && !stale.body?.error;
    const structured = stale.body?.error?.data?.code === "MCP_SESSION_EXPIRED" &&
      stale.body?.error?.data?.retryable === true &&
      stale.body?.error?.data?.action === "reinitialize";
    assert(recovered || structured, `stale session got neither transparent recovery nor MCP_SESSION_EXPIRED: HTTP ${stale.status} ${stale.text.slice(0, 300)}`);
    return { staleSessionOutcome: recovered ? "transparent_reinit" : "MCP_SESSION_EXPIRED" };
  });

  await record("UAT-0319-02", async () => {
    let stopError = null;
    const stop = (async () => {
      try { compose(["stop", "-t", "10", "lucy"], { timeout: 30_000 }); } catch (error) { stopError = error; }
    })();
    const samples = [];
    for (let index = 0; index < 60; index += 1) {
      const response = await api("/mcp", {
        method: "POST",
        headers: { authorization: `Bearer ${FULL_TOKEN}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: `drain-${index}`, method: "ping", params: {} }),
        timeoutMs: 3_000
      });
      samples.push({ status: response.status, retryAfter: response.headers?.get?.("retry-after") });
      await sleep(50);
    }
    await stop;
    compose(["up", "-d", "--no-build", "lucy"]);
    await waitForHealth();
    const drained = samples.some((sample) => sample.status === 503);
    assert(!stopError, `compose stop failed: ${String(stopError)}`);
    assert(drained, "no 503 observed during SIGTERM drain window");
    return { drained503: samples.filter((sample) => sample.status === 503).length, samples: samples.length };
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
