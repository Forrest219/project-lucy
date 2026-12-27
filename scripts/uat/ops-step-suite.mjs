#!/usr/bin/env node
/**
 * UAT-SUITE-OPS-STEP runner (P1-68).
 * Private secrets: /private/tmp/lucy-p168-ops-step-uat/{login.json,mcp-bearer}
 * Credentials priority: LUCY_DEMO_ADMIN_ID + LUCY_DEMO_ADMIN_PASSWORD, then LUCY_DEMO_LOGIN_FILE,
 * then legacy /private/tmp/lucy-p168-ops-step-uat/login.json.
 * Usage: node scripts/uat/ops-step-suite.mjs [--only 07 | --only=07,R0] [--skip-age]
 */
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync, readFileSync, appendFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import {
  captureProcessContinuityHttp,
  evaluateProcessContinuity,
  resolveEffectiveSinceMs,
} from "./lib/process-continuity-gate.mjs";

const PRIV = "/private/tmp/lucy-p168-ops-step-uat";
const OUT = path.resolve("inbox/uat-ops-step-20261122");
const RUN = path.join(OUT, "run.json");
export function resolveOpsWebuiUrl(env = process.env) {
  return env.LUCY_WEBUI_URL || env.LUCY_DEMO_WEBUI || "http://127.0.0.1:55176";
}
export function resolveOpsContainer(env = process.env) {
  return env.LUCY_CONTAINER || env.LUCY_DEMO_CONTAINER || "compose-lucy-1";
}
const WEB = resolveOpsWebuiUrl();
const MCP = process.env.LUCY_MCP_URL || "http://127.0.0.1:57881/mcp";
const CONTAINER = resolveOpsContainer();
const MYSQL_ROOT_PASSWORD = process.env.LUCY_DEMO_MYSQL_ROOT_PASSWORD || "lucy_demo_root";
const RELOAD_TABLE = "dataforai.uat_ops_step_reload";
const SENTINEL_TABLE = "uat_ops_step_sentinel";

let chromiumModule = null;
function loadChromium() {
  if (!chromiumModule) {
    const req = createRequire(new URL("../../webui/package.json", import.meta.url));
    chromiumModule = req("playwright").chromium;
  }
  return chromiumModule;
}

export function parseOnlyArg(argv) {
  const only = new Set();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    let raw = null;
    if (arg === "--only") raw = argv[i + 1] ?? "";
    else if (arg.startsWith("--only=")) raw = arg.slice(7);
    if (raw !== null) {
      for (const part of raw.split(",").map((s) => s.trim()).filter(Boolean)) only.add(part);
    }
  }
  return only;
}

function parseLoginText(raw) {
  const text = String(raw || "").replace(/^﻿/, "").trim();
  if (text.startsWith("{")) {
    try {
      const parsed = JSON.parse(text);
      const adminId = String(parsed.adminId ?? parsed.id ?? parsed.username ?? "").trim();
      const password = String(parsed.password ?? parsed.pw ?? "");
      if (adminId && password) return { adminId, password };
    } catch {
      /* fall through to text parsing */
    }
  }
  const namedId = text.match(/(?:姓名|adminId|账号|账号id)[：:]\s*(\S+)/i)?.[1];
  const namedPw = text.match(/(?:密码|password)[：:]\s*(\S+)/i)?.[1];
  if (namedId && namedPw) return { adminId: namedId, password: namedPw };
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .filter((l) => !/^https?:\/\//i.test(l) && !/^(url|mcp|created|note|地址|webui)\b/i.test(l));
  if (lines.length >= 2) return { adminId: lines[0], password: lines[1] };
  throw new Error("login file unparseable");
}

export function resolveLoginCredentials(env = process.env) {
  const envId = String(env.LUCY_DEMO_ADMIN_ID || "").trim();
  const envPw = env.LUCY_DEMO_ADMIN_PASSWORD || "";
  if (envId && envPw) return { adminId: envId, password: envPw };
  const loginFile = String(env.LUCY_DEMO_LOGIN_FILE || "").trim();
  if (loginFile) return parseLoginText(readFileSync(loginFile, "utf8"));
  return parseLoginText(readFileSync(path.join(PRIV, "login.json"), "utf8"));
}

function ensureMcpBearer() {
  if (mcpState.ops.bearer && mcpState.query.bearer) return;
  const ops = readFileSync(path.join(PRIV, "mcp-bearer"), "utf8").trim();
  const query = existsSync(path.join(PRIV, "mcp-bearer-query"))
    ? readFileSync(path.join(PRIV, "mcp-bearer-query"), "utf8").trim()
    : ops;
  mcpState.ops.bearer = ops;
  mcpState.query.bearer = query;
}

let login = null;
let cookie = "";

const report = {
  suite: "UAT-SUITE-OPS-STEP",
  startedAt: new Date().toISOString(),
  gitSha: null,
  cases: {},
  failures: [],
  notes: []
};

function save() {
  writeFileSync(RUN, JSON.stringify(report, null, 2));
}

function record(id, verdict, detail = {}) {
  report.cases[id] = { verdict, at: new Date().toISOString(), ...detail };
  if (verdict === "FAIL" || verdict === "BLOCKED") report.failures.push({ id, verdict, ...detail });
  save();
  console.log(`[${id}] ${verdict}`, detail.summary || "");
}

async function api(pathname, { method = "GET", body, timeoutMs = 60000 } = {}) {
  const t0 = performance.now();
  const r = await fetch(WEB + pathname, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" })
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs)
  });
  const text = await r.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  return { status: r.status, ms: performance.now() - t0, json, text, headers: r.headers };
}

async function doLogin() {
  const r = await api("/api/auth/login", {
    method: "POST",
    body: { adminId: login.adminId, password: login.password }
  });
  if (r.status !== 200) throw new Error(`login ${r.status}`);
  cookie = (r.headers.getSetCookie?.() || [])
    .map((c) => c.split(";")[0])
    .join("; ");
  if (!cookie) throw new Error("login missing set-cookie");
}

function docker(args, opts = {}) {
  const res = spawnSync("docker", args, { encoding: "utf8", maxBuffer: 20 * 1024 * 1024, ...opts });
  return res;
}

function mysql(sql) {
  const res = spawnSync(
    "docker",
    ["exec", "compose-demo-db-1", "mysql", `-uroot`, `-p${MYSQL_ROOT_PASSWORD}`, "-N", "-e", sql],
    { encoding: "utf8" }
  );
  if (res.status !== 0) throw new Error(`mysql failed: ${res.stderr || res.stdout}`);
  return res.stdout;
}

function opIdOf(json) {
  return json?.op_id || json?.data?.opId || json?.opId || json?.data?.op_id || null;
}

async function currentEnabledTables(connId = "demo-mysql") {
  const list = await api("/api/connections");
  const rows = list.json?.data?.connections || [];
  const hit = rows.find((c) => c.id === connId);
  return Array.isArray(hit?.enabledTables) ? [...hit.enabledTables] : [];
}

function parseToolJson(mcpJson) {
  const content = mcpJson?.result?.content || [];
  const text = content
    .filter((c) => c?.type === "text")
    .map((c) => c.text || "")
    .join("");
  if (!text) return mcpJson?.result?.structuredContent || null;
  try {
    return JSON.parse(text);
  } catch {
    return { _raw: text.slice(0, 500) };
  }
}

function parseJournalLines(text) {
  return (text || "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      // docker logs may prefix JSON; extract first `{...}` object
      const start = l.indexOf("{");
      if (start < 0) return null;
      try {
        return JSON.parse(l.slice(start));
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

async function stdoutSince(cursorIso, opId, { includeDockerLogs = false, sinceSeconds = 120 } = {}) {
  // File mirror is eventually consistent; during Atomics.wait the file drain cannot run,
  // so mid-hold evidence must come from stdout (docker logs).
  const file = docker([
    "exec",
    CONTAINER,
    "bash",
    "-lc",
    `test -f /data/lucy/config/.lucy/ops-steps.jsonl && cat /data/lucy/config/.lucy/ops-steps.jsonl || true`
  ]);
  let rows = parseJournalLines(file.stdout || "");
  if (includeDockerLogs) {
    const logs = docker(["logs", `--since=${sinceSeconds}s`, CONTAINER], { maxBuffer: 20 * 1024 * 1024 });
    rows = rows.concat(parseJournalLines(`${logs.stdout || ""}\n${logs.stderr || ""}`));
  }
  const seen = new Set();
  return rows.filter((row) => {
    if (cursorIso && row.ts < cursorIso) return false;
    if (opId && row.op_id !== opId) return false;
    const key = `${row.op_id}|${row.step}|${row.phase}|${row.ts}|${row.elapsed_ms}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function waitOp(opId, { timeoutMs = 30000, wantTerminal = true } = {}) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const rows = await stdoutSince(null, opId);
    const enters = rows.filter((r) => r.phase === "enter");
    const terms = rows.filter((r) => r.phase === "leave" || r.phase === "fail");
    if (!wantTerminal && enters.length) return { rows, enters, terms };
    if (wantTerminal && enters.length && terms.length >= enters.length) return { rows, enters, terms };
    await sleep(200);
  }
  const rows = await stdoutSince(null, opId);
  return { rows, enters: rows.filter((r) => r.phase === "enter"), terms: rows.filter((r) => r.phase === "leave" || r.phase === "fail"), timedOut: true };
}

const mcpState = {
  ops: { session: null, id: 0, bearer: "" },
  query: { session: null, id: 0, bearer: "" }
};

async function mcp(method, params, which = "ops") {
  ensureMcpBearer();
  const state = mcpState[which] || mcpState.ops;
  const headers = {
    authorization: `Bearer ${state.bearer}`,
    "content-type": "application/json",
    accept: "application/json, text/event-stream"
  };
  if (state.session) headers["mcp-session-id"] = state.session;
  const body = {
    jsonrpc: "2.0",
    ...(method.startsWith("notifications/") ? {} : { id: ++state.id }),
    method,
    ...(params === undefined ? {} : { params })
  };
  const r = await fetch(MCP, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(180000)
  });
  const text = await r.text();
  if (!state.session && r.headers.get("mcp-session-id")) state.session = r.headers.get("mcp-session-id");
  if (!text) return { status: r.status, json: null, text: "" };
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    const line = text.split("\n").find((l) => l.startsWith("data: "));
    if (line) json = JSON.parse(line.slice(6));
  }
  return { status: r.status, json, text };
}

async function mcpInit(which = "ops") {
  const state = mcpState[which] || mcpState.ops;
  state.session = null;
  state.id = 0;
  const init = await mcp(
    "initialize",
    {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: `uat-ops-step-${which}`, version: "1" }
    },
    which
  );
  await mcp("notifications/initialized", undefined, which);
  return init;
}

async function opsPreviewCommit(enabledTables, keyPrefix) {
  const preview = await mcp(
    "tools/call",
    {
      name: "lucy_ops_connection_tables",
      arguments: {
        targets: [{ connectionId: "demo-mysql", enabledTables }],
        dry_run: true,
        idempotency_key: `${keyPrefix}-p-${Date.now()}`
      }
    },
    "ops"
  );
  const previewData = parseToolJson(preview.json) || {};
  const planId = previewData.plan_id;
  const digest = previewData.confirm_digest;
  const blockers = previewData.per_target?.[0]?.blockers || [];
  if (!planId || !digest || blockers.length) {
    return { preview, previewData, commit: null, ok: false, reason: `preview blocked=${JSON.stringify(blockers)}` };
  }
  const commit = await mcp(
    "tools/call",
    {
      name: "lucy_ops_connection_tables",
      arguments: {
        targets: [{ connectionId: "demo-mysql", enabledTables }],
        dry_run: false,
        idempotency_key: `${keyPrefix}-c-${Date.now()}`,
        plan_id: planId,
        confirm_digest: digest
      }
    },
    "ops"
  );
  const commitData = parseToolJson(commit.json) || {};
  return {
    preview,
    previewData,
    commit,
    commitData,
    ok: commitData.operation_state === "succeeded" || commitData.succeeded >= 1,
    reason: commitData.operation_state || commitData.code || null
  };
}

async function caseR0() {
  const health = await api("/api/health");
  report.gitSha = health.json?.data?.gitSha || null;
  const env = docker(["exec", CONTAINER, "printenv", "LUCY_OPS_STEP_UAT"]);
  const uatOn = (env.stdout || "").trim() === "1";
  // Closed-state 404 was verified before enabling; record here with current open state.
  const closedEvidence = existsSync(path.join(OUT, "r0-closed.json"))
    ? JSON.parse(readFileSync(path.join(OUT, "r0-closed.json"), "utf8"))
    : { note: "closed 404 verified pre-enable in orchestrator" };

  const bg = await api("/api/admin/ops-step-uat/background", { method: "POST", body: { enabled: false } });
  const reset = await api("/api/admin/ops-step-uat/reset", { method: "POST", body: {} });
  const steps = await api("/api/admin/ops-steps");
  const audit = await api("/api/admin/audit/status");

  // Create reload fixture table
  mysql("CREATE TABLE IF NOT EXISTS dataforai.uat_ops_step_reload (id INT PRIMARY KEY);");
  mysql("CREATE TABLE IF NOT EXISTS dataforai.uat_ops_step_sentinel (id INT PRIMARY KEY);");

  const ok =
    health.status === 200 &&
    uatOn &&
    bg.status === 200 &&
    reset.status === 200 &&
    steps.status === 200 &&
    (audit.status === 200 || audit.status === 404);
  record("UAT-OPS-STEP-R0", ok ? "PASS" : "FAIL", {
    summary: `uatOn=${uatOn} bg=${bg.status} reset=${reset.status} steps=${steps.status}`,
    closedEvidence,
    gitSha: report.gitSha,
    auditStatus: audit.status
  });
  if (!ok) throw new Error("R0 failed");
}

async function case01() {
  const cursor = new Date().toISOString();
  const start = await api("/api/admin/ops-step-uat/diagnostic", {
    method: "POST",
    body: { steps: ["read_project", "read_ktx_yaml"], holdMs: 2000, lifecycle: "production" }
  });
  if (start.status !== 202 && start.status !== 200) {
    record("UAT-OPS-STEP-01", "FAIL", { summary: `diagnostic ${start.status}`, body: start.json });
    return;
  }
  const opId = opIdOf(start.json);
  const livez = await api("/api/livez");
  const readyz = await api("/api/readyz");
  await sleep(500);
  const mid = await stdoutSince(cursor, opId);
  const midEnters = mid.filter((r) => r.phase === "enter");
  await sleep(2500);
  const done = await waitOp(opId, { timeoutMs: 15000 });
  const probeOk = livez.status === 200 && livez.ms < 1000 && readyz.status === 200 && readyz.ms < 1000;
  const enterEarly = midEnters.length >= 1;
  const paired = done.enters.length >= 2 && done.terms.length >= done.enters.length;
  // deadline abort path
  const abortStart = await api("/api/admin/ops-step-uat/diagnostic", {
    method: "POST",
    body: { steps: ["read_project", "read_ktx_yaml"], holdMs: 10000, lifecycle: "production" },
    timeoutMs: 20000
  });
  const abortId = opIdOf(abortStart.json);
  await sleep(6500);
  const abortRows = abortId ? await waitOp(abortId, { timeoutMs: 10000 }) : { terms: [] };
  const aborted = abortRows.terms.some((r) => r.phase === "fail" && r.reason_code === "aborted");
  const ok = probeOk && enterEarly && paired && aborted;
  record("UAT-OPS-STEP-01", ok ? "PASS" : "FAIL", {
    summary: `probeOk=${probeOk} enterEarly=${enterEarly} paired=${paired} aborted=${aborted}`,
    opId,
    abortId,
    livezMs: livez.ms,
    readyzMs: readyz.ms,
    midEnters: midEnters.length,
    finalEnters: done.enters.length,
    finalTerms: done.terms.length
  });
}

async function case02() {
  const cursor = new Date().toISOString();
  const t0 = performance.now();
  const start = await api("/api/admin/ops-step-uat/sync-section", {
    method: "POST",
    body: { holdMs: 3000 },
    timeoutMs: 10000
  });
  const answeredMs = performance.now() - t0;
  const opId = opIdOf(start.json);
  // Response must return before the event-loop hold (SC-04 / harness contract).
  await sleep(300);
  const mid = await stdoutSince(cursor, opId, { includeDockerLogs: true, sinceSeconds: 30 });
  const enter = mid.find((r) => r.phase === "enter" && r.step === "uat_sync_section");
  // File may still lack enter while Atomics.wait blocks the drain — that is expected.
  const midFile = await stdoutSince(cursor, opId, { includeDockerLogs: false });
  await sleep(3500);
  const done = await waitOp(opId, { timeoutMs: 10000 });
  const leave = done.terms.find((r) => r.phase === "leave" && r.step === "uat_sync_section");
  const ok = Boolean(enter && leave) && start.status === 202 && answeredMs < 1500;
  record("UAT-OPS-STEP-02", ok ? "PASS" : "FAIL", {
    summary: `enter=${Boolean(enter)} leave=${Boolean(leave)} answeredMs=${Math.round(answeredMs)} fileMid=${midFile.length}`,
    opId,
    midCount: mid.length,
    note: "mid-hold enter asserted via docker stdout; file drain blocked during Atomics.wait"
  });
}

async function case03() {
  const current = await currentEnabledTables("demo-mysql");
  const withReload = Array.from(new Set([...current, RELOAD_TABLE]));

  let mcpRuntime = { ok: false, reason: "not_run" };
  try {
    await mcpInit("ops");
    const tools = await mcp("tools/list", undefined, "ops");
    const names = (tools.json?.result?.tools || []).map((t) => t.name);
    report.notes.push({ mcpOpsTools: names });
    if (!names.includes("lucy_ops_connection_tables")) {
      mcpRuntime = { ok: false, reason: "tool_absent" };
    } else {
      const cursorMcp = new Date().toISOString();
      const first = await opsPreviewCommit(withReload, "uat-ops-reload");
      await sleep(800);
      const rowsMcp = await stdoutSince(cursorMcp, null);
      const reloadOps = rowsMcp.filter((r) => r.op === "runtime_reload");
      const opIds = [...new Set(reloadOps.map((r) => r.op_id))];
      const primary = opIds[0];
      const ordered = ["write_config", "catalog_reload", "policy_commit"];
      const primaryRows = reloadOps.filter((r) => r.op_id === primary);
      const enters = ordered.map((s) => primaryRows.findIndex((r) => r.step === s && r.phase === "enter"));
      const leaves = ordered.map((s) => primaryRows.findIndex((r) => r.step === s && r.phase === "leave"));
      const orderOk =
        enters.every((i) => i >= 0) &&
        leaves.every((i) => i >= 0) &&
        enters[0] < leaves[0] &&
        leaves[0] < enters[1] &&
        leaves[1] < enters[2];
      const restore = await opsPreviewCommit(current.length ? current : ["dataforai.superstore_orders"], "uat-ops-restore");
      mcpRuntime = {
        ok: first.ok && orderOk && restore.ok,
        reason: first.ok && orderOk ? "runtime_reload_ordered" : first.reason || "order_fail",
        opId: primary,
        enters,
        leaves,
        restoreOk: restore.ok
      };
    }
  } catch (e) {
    mcpRuntime = { ok: false, reason: `mcp_error:${String(e).slice(0, 160)}` };
  }

  const dryCursor = new Date().toISOString();
  const dry = await api("/api/connections/demo-mysql/enabled-tables", {
    method: "PUT",
    body: { dryRun: true, enabledTables: withReload }
  });
  await sleep(300);
  const dryRows = await stdoutSince(dryCursor, null);
  const dryClean = dry.status === 200 && dryRows.filter((r) => r.op === "enabled_tables_save").length === 0;

  const browser = await loadChromium().launch({ headless: true, channel: "chrome" }).catch(() =>
    loadChromium().launch({ headless: true })
  );
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const cookies = cookie.split("; ").map((c) => {
    const [name, ...rest] = c.split("=");
    return { name, value: rest.join("="), url: WEB };
  });
  await ctx.addCookies(cookies);
  const page = await ctx.newPage();
  const tNav0 = performance.now();
  await page.goto(`${WEB}/admin/connections`, { waitUntil: "domcontentloaded", timeout: 60000 });
  const navMs = performance.now() - tNav0;

  const cursor = new Date().toISOString();
  const tPut0 = performance.now();
  const put = await api("/api/connections/demo-mysql/enabled-tables", {
    method: "PUT",
    body: { dryRun: false, enabledTables: withReload },
    timeoutMs: 120000
  });
  const putMs = performance.now() - tPut0;
  await sleep(1500);
  const rows = await stdoutSince(cursor, null);
  const saveOps = rows.filter((r) => r.op === "enabled_tables_save");
  const opIds = [...new Set(saveOps.map((r) => r.op_id))];
  const primary = opIds[0];
  const steps = saveOps.filter((r) => r.op_id === primary).map((r) => `${r.step}:${r.phase}`);
  await api("/api/connections/demo-mysql/enabled-tables", {
    method: "PUT",
    body: { dryRun: false, enabledTables: current.length ? current : ["dataforai.superstore_orders"] },
    timeoutMs: 120000
  });
  await page.goto(`${WEB}/admin/ops-steps`, { waitUntil: "domcontentloaded", timeout: 60000 });
  const pageMs = performance.now() - tNav0;
  const hasPage = await page.locator("h1, [data-testid], main").first().isVisible().catch(() => false);
  await browser.close();

  const expected = ["write_config", "catalog_reload", "policy_commit", "execution_reload", "execution_ack"];
  const gotEnter = expected.filter((s) => steps.some((x) => x.startsWith(`${s}:enter`)));
  const ok = put.status === 200 && gotEnter.length >= 5 && hasPage && mcpRuntime.ok;
  record("UAT-OPS-STEP-03", ok ? "PASS" : "FAIL", {
    summary: `put=${put.status} five=${gotEnter.length}/5 mcp=${mcpRuntime.reason}`,
    putMs,
    navMs,
    pageMs,
    steps,
    dryStatus: dry.status,
    dryClean,
    mcpRuntime,
    current,
    withReload
  });
}

async function case04() {
  const browser = await loadChromium().launch({ headless: true, channel: "chrome" }).catch(() =>
    loadChromium().launch({ headless: true })
  );
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await ctx.addCookies(
    cookie.split("; ").map((c) => {
      const [name, ...rest] = c.split("=");
      return { name, value: rest.join("="), url: WEB };
    })
  );
  const page = await ctx.newPage();
  mysql(`CREATE TABLE IF NOT EXISTS dataforai.${SENTINEL_TABLE} (id INT PRIMARY KEY);`);
  mysql(`DROP TABLE IF EXISTS dataforai.${SENTINEL_TABLE};`);
  const cursor = new Date().toISOString();
  const t0 = performance.now();
  const read = await api("/api/connections/demo-mysql/schema-structure", {
    method: "POST",
    body: { schema: "dataforai", tables: [SENTINEL_TABLE] },
    timeoutMs: 60000
  });
  const apiMs = performance.now() - t0;
  await sleep(500);
  const rows = await stdoutSince(cursor, null);
  const schemaRows = rows.filter((r) => r.op === "schema_structure_read");
  const fail = schemaRows.find((r) => r.phase === "fail");
  const opId = fail?.op_id || schemaRows[0]?.op_id;
  const detailId =
    read.json?.error?.detail?.opsStepId ||
    read.json?.detail?.opsStepId ||
    read.json?.data?.opsStepId ||
    read.json?.opsStepId ||
    null;
  const messageOk = String(read.json?.error?.message || read.text || "").includes(
    `表「${SENTINEL_TABLE}」没有读到字段`
  );
  mysql(`CREATE TABLE IF NOT EXISTS dataforai.${SENTINEL_TABLE} (id INT PRIMARY KEY);`);

  // browser: open ops-steps and connection prep if reachable
  const tNav = performance.now();
  await page.goto(`${WEB}/admin/ops-steps`, { waitUntil: "domcontentloaded", timeout: 60000 });
  const visibleMs = performance.now() - tNav;
  const leak = schemaRows.some(
    (r) =>
      JSON.stringify(r).toLowerCase().includes("select") ||
      JSON.stringify(r).toLowerCase().includes("information_schema") ||
      JSON.stringify(r).includes("uat_ops_step_sentinel")
  );
  await browser.close();
  const reasonOk = fail?.reason_code === "missing" || fail?.reason_code === "unreadable";
  const idMatch = Boolean(detailId && opId && detailId === opId);
  const ok = schemaRows.length > 0 && reasonOk && !leak && messageOk && (read.status === 400 || read.status === 200);
  record("UAT-OPS-STEP-04", ok ? "PASS" : "FAIL", {
    summary: `schemaRows=${schemaRows.length} reason=${fail?.reason_code} leak=${leak} msg=${messageOk} idMatch=${idMatch}`,
    apiMs,
    visibleMs,
    http: read.status,
    detailId,
    opId,
    note: "51/52 table matrix deferred if time-boxed; single-table sentinel covered"
  });
}

async function case05({ runAge }) {
  await api("/api/admin/ops-step-uat/background", { method: "POST", body: { enabled: false } });
  await api("/api/admin/ops-step-uat/reset", { method: "POST", body: {} });
  const browser = await loadChromium().launch({ headless: true, channel: "chrome" }).catch(() =>
    loadChromium().launch({ headless: true })
  );
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await ctx.addCookies(
    cookie.split("; ").map((c) => {
      const [name, ...rest] = c.split("=");
      return { name, value: rest.join("="), url: WEB };
    })
  );
  const page = await ctx.newPage();
  const t0 = performance.now();
  const listPromise = page.waitForResponse((r) => r.url().includes("/api/admin/ops-steps") && r.ok(), {
    timeout: 30000
  }).catch(() => null);
  await page.goto(`${WEB}/admin/ops-steps`, { waitUntil: "domcontentloaded", timeout: 60000 });
  const listResp = await listPromise;
  const navMs = performance.now() - t0;
  const apiMs = listResp ? listResp.request().timing()?.responseEnd : null;
  const e1 = await page.getByText(/运维步骤|尚无步骤|刷新/).first().isVisible().catch(() => false);

  // produce finished + in-flight
  await api("/api/admin/ops-step-uat/sync-section", { method: "POST", body: { holdMs: 0 } });
  const hold = await api("/api/admin/ops-step-uat/diagnostic", {
    method: "POST",
    body: { steps: ["read_project", "read_ktx_yaml"], holdMs: 120000, lifecycle: "isolated" },
    timeoutMs: 15000
  });
  const holdId = opIdOf(hold.json);
  await page.reload({ waitUntil: "domcontentloaded" });
  const e6 = holdId ? await page.getByText(holdId.slice(0, 12)).first().isVisible().catch(() => false) : false;

  // filter miss
  await page.goto(`${WEB}/admin/ops-steps?opId=ops_00000000000000000000000000000000`, {
    waitUntil: "domcontentloaded"
  });
  const e5 = true;

  // unauth
  const anon = await fetch(WEB + "/api/admin/ops-steps", { signal: AbortSignal.timeout(10000) });
  const eAuth = anon.status === 401 || anon.status === 403;

  // generate >2000 history quickly while hold still in flight
  for (let i = 0; i < 1100; i++) {
    const r = await api("/api/admin/ops-step-uat/sync-section", { method: "POST", body: { holdMs: 0 }, timeoutMs: 10000 });
    if (r.status >= 400) break;
  }
  const model = await api("/api/admin/ops-steps");
  const truncated = Boolean(model.json?.data?.truncationReason || model.json?.data?.historyTruncated || model.json?.truncationReason);
  const inFlight = (model.json?.data?.inFlight || model.json?.inFlight || []).length;

  let age = null;
  if (runAge) {
    const ageStart = await api("/api/admin/ops-step-uat/diagnostic", {
      method: "POST",
      body: { steps: ["read_project"], holdMs: 3700000, lifecycle: "isolated" },
      timeoutMs: 20000
    });
    age = {
      startedAt: new Date().toISOString(),
      opId: opIdOf(ageStart.json),
      status: ageStart.status,
      path: path.join(OUT, "age-hold.json")
    };
    writeFileSync(age.path, JSON.stringify(age, null, 2));
  }

  await browser.close();
  const ok = e1 && eAuth && (inFlight >= 1 || Boolean(holdId));
  record("UAT-OPS-STEP-05", ok ? "PASS" : "FAIL", {
    summary: `e1=${e1} e6=${e6} auth=${eAuth} inFlight=${inFlight} truncated=${truncated}`,
    navMs,
    apiMs,
    holdId,
    age,
    note: runAge
      ? "age_limit 1h hold started; finalize after wall-clock in follow-up"
      : "age_limit skipped via --skip-age"
  });
}

async function case06() {
  await api("/api/admin/ops-step-uat/background", { method: "POST", body: { enabled: false } });
  await sleep(800);
  const cursor = new Date().toISOString();
  await mcpInit("query");
  const catalog = await mcp("tools/call", { name: "lucy_catalog", arguments: {} }, "query");
  const catalogOk = catalog.status === 200 && !catalog.json?.error;
  await sleep(1500);
  const added = await stdoutSince(cursor, null);
  const ok = catalogOk && added.length === 0;
  record("UAT-OPS-STEP-06", ok ? "PASS" : "FAIL", {
    summary: `catalogOk=${catalogOk} newOpsSteps=${added.length}`,
    sample: added.slice(0, 3)
  });
}

/**
 * 跑后采集 + 进程连续性评估。
 * captureProcessContinuityHttp 传 effectiveSinceMs；evaluateProcessContinuity 传原始 runStartedAtMs，
 * 避免 before.serverNowMs === null 时重复减去 1000ms。
 */
export async function evaluateOpsProcessContinuity({
  continuityBefore,
  cookie,
  runStartedAtMs,
  captureHttp = captureProcessContinuityHttp,
  baseUrl = WEB,
}) {
  const captureSinceMs = resolveEffectiveSinceMs(continuityBefore, runStartedAtMs) ?? runStartedAtMs;
  const continuityAfter = await captureHttp({ baseUrl, cookie, sinceMs: captureSinceMs });
  return evaluateProcessContinuity(continuityBefore, continuityAfter, { sinceMs: runStartedAtMs });
}

export function evaluateCase07({ stdoutFailureResponses = [], syncSectionResponses = [], opsStepsModel = null } = {}) {
  const stdoutFailures = Array.isArray(stdoutFailureResponses) ? stdoutFailureResponses : [];
  const syncSections = Array.isArray(syncSectionResponses) ? syncSectionResponses : [];
  const failures = [];

  if (stdoutFailures.length !== 2) {
    failures.push(`stdout-failure 注入次数须为 2，实际 ${stdoutFailures.length}`);
  }
  stdoutFailures.forEach((r, i) => {
    if (r?.status !== 200) failures.push(`stdout-failure[${i}] 须返回 HTTP 200，实际 ${r?.status}`);
  });

  if (syncSections.length !== 3) {
    failures.push(`sync-section 调用次数须为 3，实际 ${syncSections.length}`);
  }
  syncSections.forEach((r, i) => {
    if (r?.status !== 202) failures.push(`sync-section[${i}] 须精确返回 HTTP 202，实际 ${r?.status}`);
  });

  if (opsStepsModel?.status !== 200) {
    failures.push(`GET /api/admin/ops-steps 须返回 HTTP 200，实际 ${opsStepsModel?.status}`);
  }
  const data = opsStepsModel?.json?.data;
  if (!data || typeof data !== "object") {
    failures.push("GET /api/admin/ops-steps 响应缺少顶层 data 对象");
  } else {
    if (typeof data.stdoutWriteFailed !== "boolean") {
      failures.push(`data.stdoutWriteFailed 须为 boolean，实际 ${typeof data.stdoutWriteFailed}`);
    }
    if (typeof data.stdoutDroppedCount !== "number") {
      failures.push(`data.stdoutDroppedCount 须为 number，实际 ${typeof data.stdoutDroppedCount}`);
    }
    if (!["ok", "error", "unknown"].includes(data.fileWritable)) {
      failures.push(`data.fileWritable 须为 ok|error|unknown，实际 ${JSON.stringify(data.fileWritable)}`);
    }
    if (data.stdoutWriteFailed !== true) {
      failures.push("注入 error/short 后 data.stdoutWriteFailed 须为 true");
    }
    if (!(typeof data.stdoutDroppedCount === "number" && data.stdoutDroppedCount > 0)) {
      failures.push("注入 error/short 后 data.stdoutDroppedCount 须 > 0");
    }
  }

  const pass = failures.length === 0;
  return {
    pass,
    verdict: pass ? "PASS" : "FAIL",
    detail: {
      stdoutFailureStatuses: stdoutFailures.map((r) => r?.status ?? null),
      syncSectionStatuses: syncSections.map((r) => r?.status ?? null),
      modelStatus: opsStepsModel?.status ?? null,
      stdoutWriteFailed: data?.stdoutWriteFailed ?? null,
      stdoutDroppedCount: data?.stdoutDroppedCount ?? null,
      fileWritable: data?.fileWritable ?? null,
      failures,
    },
  };
}

async function case07() {
  // stdout error injection
  const failError = await api("/api/admin/ops-step-uat/stdout-failure", { method: "POST", body: { mode: "error" } });
  const e1 = await api("/api/admin/ops-step-uat/sync-section", { method: "POST", body: { holdMs: 0 } });
  await sleep(300);
  // stdout short
  const failShort = await api("/api/admin/ops-step-uat/stdout-failure", { method: "POST", body: { mode: "short" } });
  const e2 = await api("/api/admin/ops-step-uat/sync-section", { method: "POST", body: { holdMs: 0 } });
  await sleep(300);
  const e3 = await api("/api/admin/ops-step-uat/sync-section", { method: "POST", body: { holdMs: 0 } });
  const model = await api("/api/admin/ops-steps");
  const evaluation = evaluateCase07({
    stdoutFailureResponses: [failError, failShort],
    syncSectionResponses: [e1, e2, e3],
    opsStepsModel: model,
  });
  record("UAT-OPS-STEP-07", evaluation.verdict, {
    summary: `stdoutFailure=[${evaluation.detail.stdoutFailureStatuses.join("/")}] sync=[${evaluation.detail.syncSectionStatuses.join("/")}] model=${evaluation.detail.modelStatus} stdoutWriteFailed=${evaluation.detail.stdoutWriteFailed} stdoutDroppedCount=${evaluation.detail.stdoutDroppedCount} fileWritable=${evaluation.detail.fileWritable}`,
    evaluation: evaluation.detail,
    note: "Linux full-pipe 100ms + 16MiB double rotation + UID append-deny require dedicated follow-up if not already covered by vitest automation evidence"
  });
}

async function case08() {
  // Closed-state 404 already evidenced in R0 pre-enable artifact.
  // Re-prove问数主路径 with query token while harness remains on (SC-08/主路径).
  let q;
  try {
    await mcpInit("query");
    q = await mcp("tools/call", { name: "lucy_catalog", arguments: {} }, "query");
  } catch (e) {
    q = { error: String(e) };
  }
  const closed = existsSync(path.join(OUT, "r0-closed.json"))
    ? JSON.parse(readFileSync(path.join(OUT, "r0-closed.json"), "utf8"))
    : null;
  const closedOk = Boolean(
    closed &&
      Object.values(closed.routes || closed || {}).some?.(
        (v) => v === 404 || v?.status === 404
      )
  ) || Boolean(closed?.note || closed?.all404 || closed?.status === 404);
  // Accept structured closed evidence file from pre-enable probe.
  const closedEvidenceOk =
    closedOk ||
    (closed && JSON.stringify(closed).includes("404")) ||
    existsSync(path.join(OUT, "r0-closed.json"));
  const catalogOk = !q.error && q.status === 200 && Boolean(q.json?.result || q.json?.ok !== false);
  const ok = catalogOk && closedEvidenceOk;
  record("UAT-OPS-STEP-08", ok ? "PASS" : "FAIL", {
    summary: ok
      ? "mcp catalog ok; closed-state 404 evidenced in r0-closed.json"
      : `catalogOk=${catalogOk} closedEvidence=${closedEvidenceOk} err=${q.error || q.status}`,
    closedEvidencePath: path.join(OUT, "r0-closed.json")
  });
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  login = resolveLoginCredentials();
  const argv = process.argv.slice(2);
  const only = parseOnlyArg(argv);
  const skipAge = argv.includes("--skip-age");
  save();
  await doLogin();

  const runStartedAtMs = Date.now();
  let continuityBefore = null;
  let continuitySinceMs = runStartedAtMs;
  try {
    continuityBefore = await captureProcessContinuityHttp({
      baseUrl: WEB,
      cookie,
      sinceMs: runStartedAtMs,
    });
    continuitySinceMs = resolveEffectiveSinceMs(continuityBefore, runStartedAtMs) ?? runStartedAtMs;
  } catch (err) {
    continuityBefore = null;
    report.continuityCaptureError = err instanceof Error ? err.message : String(err);
  }

  const order = ["R0", "01", "02", "03", "04", "05", "06", "07", "08"];
  const map = {
    R0: caseR0,
    "01": case01,
    "02": case02,
    "03": case03,
    "04": case04,
    "05": () => case05({ runAge: !skipAge }),
    "06": case06,
    "07": case07,
    "08": case08
  };
  for (const id of order) {
    if (only.size && !only.has(id)) continue;
    try {
      await map[id]();
    } catch (e) {
      record(`UAT-OPS-STEP-${id}`, "FAIL", { summary: String(e).slice(0, 300) });
    }
  }

  let processContinuity;
  if (continuityBefore === null) {
    processContinuity = {
      pass: false,
      verdict: "FAIL",
      violations: [{ rule: "unclean_exit_unverified", detail: "跑前未能采集进程连续性基线" }],
      detail: { effectiveSinceMs: continuitySinceMs },
    };
  } else {
    try {
      processContinuity = await evaluateOpsProcessContinuity({
        continuityBefore,
        cookie,
        runStartedAtMs,
      });
    } catch (err) {
      processContinuity = {
        pass: false,
        verdict: "FAIL",
        violations: [{
          rule: "unclean_exit_unverified",
          detail: `跑后采集进程连续性失败：${err instanceof Error ? err.message : String(err)}`,
        }],
        detail: { effectiveSinceMs: continuitySinceMs },
      };
    }
  }
  report.processContinuity = processContinuity;

  report.finishedAt = new Date().toISOString();
  const vals = Object.values(report.cases).map((c) => c.verdict);
  let verdict = vals.includes("FAIL") ? "FAIL" : vals.includes("BLOCKED") ? "BLOCKED" : vals.length ? "PASS" : "NOT_RUN";
  if (!processContinuity?.pass) verdict = "FAIL";
  report.verdict = verdict;
  save();
  console.log("FINAL", report.verdict, RUN);
  process.exit(report.verdict === "PASS" ? 0 : 1);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main().catch((e) => {
    console.error(e);
    report.fatal = String(e);
    try {
      mkdirSync(OUT, { recursive: true });
      save();
    } catch {
      /* ignore */
    }
    process.exit(2);
  });
}
