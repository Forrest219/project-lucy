#!/usr/bin/env node
/**
 * REQ-0316 Day-0 UAT runner.
 * Fail-closed if REQ-0317 process-continuity-gate is missing.
 * Never prints credentials, cookies, tokens, or bootstrap secrets.
 */
import { spawn, spawnSync } from "node:child_process";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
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
const LOGIN_FILE = process.env.LUCY_DEMO_LOGIN_FILE || "/Users/forrest/Desktop/lucywebui logi.txt";
const BOOTSTRAP_TOKEN_FILE = process.env.LUCY_BOOTSTRAP_TOKEN_FILE || "";

function parseLoginFile(filePath) {
  const text = readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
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

function p99(samples) {
  if (!samples.length) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.99) - 1)];
}

async function samplePath(pathname, n, intervalMs) {
  const samples = [];
  let all200 = true;
  for (let i = 0; i < n; i += 1) {
    const row = await api(pathname, { timeoutMs: 5_000 });
    samples.push(row.ms);
    if (row.status !== 200) all200 = false;
    if (i + 1 < n) await new Promise((r) => setTimeout(r, intervalMs));
  }
  return { samples, all200, p99Ms: p99(samples), maxMs: samples.length ? Math.max(...samples) : null };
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

function containerLogs() {
  return docker(["logs", CONTAINER], 30_000).stdout + docker(["logs", CONTAINER], 30_000).stderr;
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

async function mcpCall(bearer, method, params, id = 1) {
  const started = performance.now();
  const res = await fetch(MCP, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${bearer}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = null; }
  return { status: res.status, json, text, ms: performance.now() - started, session: res.headers.get("mcp-session-id") };
}

async function mcpBaseline(bearer) {
  const init = await mcpCall(bearer, "initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "uat-0316", version: "0" },
  }, 1);
  const catalog = await mcpCall(bearer, "tools/call", { name: "lucy_catalog", arguments: {} }, 2);
  return { init, catalog, ok: init.status === 200 && catalog.status === 200 && !catalog.json?.error };
}

async function waitForHealth(predicate, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await api("/api/health");
    if (predicate(last)) return last;
    await new Promise((r) => setTimeout(r, 500));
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
  cases: {},
};

function record(id, verdict, detail) {
  report.cases[id] = { verdict, ...detail };
  console.log(JSON.stringify({ id, verdict, summary: detail.summary || "" }));
}

async function caseR0(cookie, bearer) {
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
    && Boolean(before.processRunId) && before.uncleanExitCount === 0
    && mcp.ok && continuity.pass;
  record("UAT-0316-R0", ok ? "PASS" : "FAIL", {
    summary: `livez=${livez.status} readyz=${readyz.status} mcpMs=${Math.round(mcp.catalog.ms)} runId=${before.processRunId || "missing"}`,
    livez: livez.status,
    readyz: readyz.status,
    version: version.status,
    healthStatus: health.json?.data?.status ?? null,
    mcpCatalogMs: mcp.catalog.ms,
    mcpInitMs: mcp.init.ms,
    continuity,
  });
  return { ok, mcpMs: mcp.catalog.ms };
}

async function case01(cookie) {
  if (!CONTAINER) {
    record("UAT-0316-01", "BLOCKED", { summary: "LUCY_DEMO_CONTAINER unset" });
    return;
  }
  const sinceMs = Date.now();
  const win = await continuityWindow(cookie, sinceMs);
  const hb = docker(["exec", CONTAINER, "node", "-e", "const fs=require('fs'); const hb=JSON.parse(fs.readFileSync('/data/lucy/.ktx-ui/runtime-heartbeat.json','utf8')); console.log(JSON.stringify({pid:hb.pid,processRunId:hb.processRunId}));"]);
  let pid = null;
  let runId = null;
  try {
    const parsed = JSON.parse(hb.stdout.trim());
    pid = parsed.pid;
    runId = parsed.processRunId;
  } catch {
    record("UAT-0316-01", "FAIL", { summary: "heartbeat unreadable" });
    return;
  }
  const previousBudget = readReplaceBudget();
  const now = Date.now();
  const budget = JSON.stringify({
    attempts: [now - 3_000, now - 2_000, now - 1_000],
    lastPid: pid,
    lastReason: "uat-0316-budget-seed",
    nextAllowedAtMs: now + 25 * 60_000,
  });
  let hold = false;
  let recovered = false;
  let termKill = false;
  let afterPid = null;
  let afterRun = null;
  let livezOk = false;
  let continuity = null;
  try {
    writeReplaceBudget(budget);
    docker(["exec", CONTAINER, "node", "-e", `process.kill(${Number(pid)}, 'SIGSTOP')`]);
    const liveDuring = [];
    const deadline = Date.now() + 18_000;
    while (Date.now() < deadline) {
      liveDuring.push(await api("/api/livez", { timeoutMs: 2_000 }));
      const logs = containerLogs();
      if (logs.includes("webui-replace: budget_denied_hold")) break;
      await new Promise((r) => setTimeout(r, 1_000));
    }
    docker(["exec", CONTAINER, "node", "-e", `try { process.kill(${Number(pid)}, 'SIGCONT'); } catch {}`]);
    await new Promise((r) => setTimeout(r, 6_000));
    const logs = containerLogs();
    hold = logs.includes("webui-replace: budget_denied_hold");
    recovered = logs.includes("webui-replace: recovered_during_cooldown");
    termKill = /webui-replace: (TERM|KILL) pid=/.test(logs.slice(logs.lastIndexOf("budget_denied_hold") >= 0 ? logs.lastIndexOf("budget_denied_hold") : 0));
    const hbAfter = docker(["exec", CONTAINER, "node", "-e", "const fs=require('fs'); const hb=JSON.parse(fs.readFileSync('/data/lucy/.ktx-ui/runtime-heartbeat.json','utf8')); console.log(JSON.stringify({pid:hb.pid,processRunId:hb.processRunId}));"]);
    try {
      const parsed = JSON.parse(hbAfter.stdout.trim());
      afterPid = parsed.pid;
      afterRun = parsed.processRunId;
    } catch { /* fail below */ }
    continuity = await win.finish();
    livezOk = liveDuring.some((row) => row.status === 200);
  } finally {
    docker(["exec", CONTAINER, "node", "-e", `try { process.kill(${Number(pid)}, 'SIGCONT'); } catch {}`]);
    writeReplaceBudget(previousBudget);
  }
  const ok = hold && recovered && !termKill && afterPid === pid && afterRun === runId && continuity?.evaluated?.pass;
  record("UAT-0316-01", ok ? "PASS" : "FAIL", {
    summary: `hold=${hold} recovered=${recovered} termKill=${termKill} pid=${pid}->${afterPid} livezDuring=${livezOk}`,
    hold, recovered, termKill, pid, afterPid, runId, afterRun, continuity: continuity?.evaluated ?? null,
  });
}

async function case03(cookie, bearer) {
  if (!CONTAINER) {
    record("UAT-0316-03", "BLOCKED", { summary: "LUCY_DEMO_CONTAINER unset" });
    return;
  }
  const sinceMs = Date.now();
  const win = await continuityWindow(cookie, sinceMs);
  const seed = docker(["exec", CONTAINER, "node", "-e", `
    const Database = require('/app/webui/node_modules/better-sqlite3');
    const db = new Database('/data/lucy/.ktx-ui/audit.sqlite');
    const auto = db.pragma('auto_vacuum', { simple: true });
    db.prepare("DELETE FROM trace_events WHERE trace_id LIKE 'uat0316-%'").run();
    const insertTrace = db.prepare("INSERT INTO trace_events (trace_id, span_id, span_type, actor_kind, status, started_at, created_at) VALUES (?, ?, 'query', 'agent', 'ok', ?, ?)");
    const old = new Date(Date.now() - 400 * 86400000).toISOString();
    const tx = db.transaction(() => {
      for (let i = 0; i < 50000; i++) insertTrace.run('uat0316-' + i, 'uat0316-span-' + i, old, old);
    });
    try { tx(); } catch (err) {
      console.log(JSON.stringify({ ok: false, auto, error: String(err && err.message || err) }));
      process.exit(0);
    }
    const n = db.prepare("SELECT COUNT(*) AS n FROM trace_events WHERE trace_id LIKE 'uat0316-%'").get().n;
    console.log(JSON.stringify({ ok: n === 50000, auto, inserted: n }));
  `], 120_000);
  let seedJson = null;
  try { seedJson = JSON.parse(seed.stdout.trim().split("\n").pop()); } catch { seedJson = { ok: false, raw: seed.stdout.slice(0, 200), stderr: seed.stderr.slice(0, 200) }; }
  const samples = [];
  const purgePromise = (async () => {
    const deadline = Date.now() + 45_000;
    let calls = 0;
    while (Date.now() < deadline) {
      await mcpCall(bearer, "tools/call", { name: "lucy_catalog", arguments: {} }, 3000 + calls);
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    return { calls };
  })();
  const probeRes = await dockerAsync(["exec", CONTAINER, "node", "-e", `
    const samples = [];
    const until = Date.now() + 20000;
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
  try { samples.push(...JSON.parse(String(probeRes.stdout || "").trim().split("\n").pop())); } catch { /* fail below */ }
  const purgeCalls = await purgePromise;
  const left = docker(["exec", CONTAINER, "node", "-e", "const Database=require('/app/webui/node_modules/better-sqlite3'); const db=new Database('/data/lucy/.ktx-ui/audit.sqlite',{readonly:true}); console.log(db.prepare(\"SELECT COUNT(*) AS n FROM trace_events WHERE trace_id LIKE 'uat0316-%'\").get().n);"]);
  const remaining = Number(String(left.stdout || "").trim());
  const purgeRes = {
    status: Number.isFinite(remaining) && remaining < 50000 ? 0 : 1,
    calls: purgeCalls.calls,
    remaining: Number.isFinite(remaining) ? remaining : 50000,
  };
  const latencies = samples.filter((s) => s.status === 200).map((s) => s.ms);
  const logs = containerLogs();
  const dbstat = /dbstat/i.test(logs.slice(-20_000));
  const vacuumWarns = (logs.match(/purge skips incremental_vacuum/g) || []).length;
  const continuity = await win.finish();
  const p99Ms = p99(latencies);
  const maxMs = latencies.length ? Math.max(...latencies) : null;
  const ok = seedJson?.ok === true && purgeRes.status === 0 && purgeRes.remaining < 50000 && p99Ms !== null && p99Ms < 150 && maxMs < 50 && continuity.evaluated.pass && vacuumWarns <= 1 && !dbstat;
  record("UAT-0316-03", ok ? "PASS" : "FAIL", {
    summary: `seed=${seedJson?.ok} p99=${p99Ms} max=${maxMs} vacuumWarns=${vacuumWarns} remaining=${purgeRes.remaining} calls=${purgeRes.calls}`,
    seed: seedJson, p99Ms, maxMs, vacuumWarns, dbstat, purge: purgeRes, continuity: continuity.evaluated,
  });
}

async function seedBulkRowPolicies(cookie) {
  let created = 0;
  let lastError = null;
  for (let i = 0; i < 500; i += 1) {
    const roleId = `uat0316_${ROLE_RUN}_r${String(i).padStart(3, "0")}`;
    const role = {
      description: "REQ-0316 UAT bulk row policy",
      permission_model_version: 2,
      allow: {
        connections: ["sqlite-demo"],
        tableSelectors: [{
          connection: "sqlite-demo",
          schema: "main",
          names: ["orders"],
          row_access: "scoped",
          row_policy: { predicates: [{ field: "region", op: "eq", value: "East" }] },
        }],
        tools: ["data_catalog_list", "data_query_run"],
      },
    };
    const preview = await api("/api/admin/roles/preview-row-policy", {
      method: "POST",
      cookie,
      body: { roleId, role, tables: [{ connection: "sqlite-demo", schema: "main", name: "orders" }], operation: "role.create" },
      timeoutMs: 90_000,
    });
    const confirmation = preview.json?.data?.confirmation ?? preview.json?.confirmation ?? null;
    const createdRes = await api("/api/admin/roles", {
      method: "POST",
      cookie,
      body: { dryRun: false, roleId, role, ...(confirmation ? { rowPolicyConfirmation: confirmation } : {}) },
      timeoutMs: 90_000,
    });
    if (createdRes.status === 200) created += 1;
    else {
      lastError = { status: createdRes.status, code: createdRes.json?.error?.code ?? null };
      break;
    }
  }
  return { created, lastError };
}

async function listUat0316RoleIds(cookie) {
  const ids = [];
  let seen = 0;
  for (let page = 1; page <= 40; page += 1) {
    const listed = await api(`/api/admin/roles?page=${page}`, { cookie, timeoutMs: 30_000 });
    if (listed.status !== 200) {
      throw new Error(`role list page ${page} failed with HTTP ${listed.status}`);
    }
    const roles = listed.json?.data?.roles ?? listed.json?.roles ?? [];
    const rows = Array.isArray(roles) ? roles : Object.entries(roles).map(([id, row]) => ({ id, ...(row ?? {}) }));
    if (rows.length === 0) break;
    seen += rows.length;
    for (const row of rows) {
      const id = String(row.id ?? row.roleId ?? "");
      if (id.startsWith("uat0316_")) ids.push(id);
    }
    const total = Number(listed.json?.data?.page?.total ?? listed.json?.page?.total ?? 0);
    if (total > 0 && seen >= total) break;
    if (rows.length < 50) break;
  }
  return ids;
}

async function cleanupBulkRowPolicies(cookie) {
  const ids = await listUat0316RoleIds(cookie);
  for (const roleId of ids) {
    const preview = await api("/api/admin/roles/preview-row-policy", {
      method: "POST",
      cookie,
      body: { roleId, removeRole: true, operation: "role.delete", confirmationOnly: true },
      timeoutMs: 90_000,
    });
    if (preview.status !== 200) {
      throw new Error(`role delete preview ${roleId} failed with HTTP ${preview.status}`);
    }
    const confirmation = preview.json?.data?.confirmation ?? preview.json?.confirmation ?? null;
    const deleted = await api(`/api/admin/roles/${roleId}`, {
      method: "DELETE",
      cookie,
      body: { dryRun: false, ...(confirmation ? { rowPolicyConfirmation: confirmation } : {}) },
      timeoutMs: 90_000,
    });
    if (deleted.status !== 200) {
      throw new Error(`role delete ${roleId} failed with HTTP ${deleted.status}`);
    }
  }
}

async function case04(cookie) {
  const sinceMs = Date.now();
  const win = await continuityWindow(cookie, sinceMs);
  await cleanupBulkRowPolicies(cookie);
  const seeded = await seedBulkRowPolicies(cookie);
  const liveSamples = [];
  const preview = [];
  const started = Date.now();
  while (Date.now() - started < 8_000) {
    preview.push(api("/api/admin/roles/preview-row-policy", {
      method: "POST",
      cookie,
      body: { roleId: "sqlite_east", tables: [{ connection: "sqlite-demo", schema: "main", name: "orders" }] },
      timeoutMs: 10_000,
    }));
    liveSamples.push(api("/api/livez", { timeoutMs: 3_000 }));
    await new Promise((r) => setTimeout(r, 80));
  }
  const previewRows = await Promise.all(preview);
  const liveRows = await Promise.all(liveSamples);
  const causal = await api("/api/admin/diagnostics/causal?kind=policy_compile&limit=20", { cookie });
  const entries = causal.json?.data?.entries ?? [];
  const maxSlice = entries.reduce((acc, entry) => {
    const value = entry?.timingsMs?.maxSliceMs ?? entry?.evidence?.maxSliceMs;
    return Number.isFinite(value) ? Math.max(acc, value) : acc;
  }, 0);
  const liveP99 = p99(liveRows.filter((r) => r.status === 200).map((r) => r.ms));
  const previewOk = previewRows.filter((r) => r.status === 200).length;
  const health = await api("/api/health");
  const generation = health.json?.data?.policy?.policyVersion ?? health.json?.data?.policyVersion ?? null;
  const fenceUnit = spawnSync("npx", ["vitest", "run", "--maxWorkers=1", "server/__tests__/ambiguity-fence-cache.test.ts"], {
    cwd: path.resolve(here, "../../webui"),
    encoding: "utf8",
    timeout: 120_000,
  });
  await cleanupBulkRowPolicies(cookie);
  const continuity = await win.finish();
  const ok = seeded.created === 500 && previewOk > 0 && liveP99 !== null && liveP99 < 150 && maxSlice > 0 && maxSlice < 50 && fenceUnit.status === 0 && continuity.evaluated.pass;
  record("UAT-0316-04", ok ? "PASS" : "FAIL", {
    summary: `seeded=${seeded.created} preview200=${previewOk}/${previewRows.length} livezP99=${liveP99} maxSliceMs=${maxSlice} generation=${generation} fenceUnit=${fenceUnit.status}`,
    seeded,
    previewOk,
    previewTotal: previewRows.length,
    liveP99,
    maxSlice,
    generation,
    fenceUnit: fenceUnit.status,
    cacheHitRate: null,
    cacheNote: "fence proof cache hit-rate is covered by ambiguity-fence-cache unit tests; live HTTP has no counter",
    continuity: continuity.evaluated,
  });
}

async function case05(cookie, bearer) {
  const sinceMs = Date.now();
  const win = await continuityWindow(cookie, sinceMs);
  const beforeHealth = await waitForHealth((row) => row.status === 200, 12_000);
  const skippedBefore = beforeHealth?.json?.data?.diagnosticCollector?.skippedInFlight ?? 0;
  await Promise.all(Array.from({ length: 100 }, async (_, i) => {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 30);
    try {
      await fetch(MCP, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${bearer}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: i + 10, method: "tools/call", params: { name: "lucy_catalog", arguments: {} } }),
        signal: ac.signal,
      });
    } catch { /* disconnect is the point */ }
    clearTimeout(timer);
  }));
  const diagnosticBody = { steps: ["probe_execution"], holdMs: 4_000, lifecycle: "production" };
  const diagnosticBursts = await Promise.all(Array.from({ length: 5 }, () => api("/api/admin/ops-step-uat/diagnostic", {
    method: "POST",
    cookie,
    body: diagnosticBody,
    timeoutMs: 8_000,
  })));
  const accepted = diagnosticBursts.filter((row) => row.status === 202).length;
  const busy = diagnosticBursts.filter((row) => row.status === 409).length;
  const afterHealth = await waitForHealth((row) => {
    const skipped = row.json?.data?.diagnosticCollector?.skippedInFlight ?? 0;
    return row.status === 200 && (skipped > skippedBefore || busy >= 4);
  }, 12_000);
  const skippedAfter = afterHealth?.json?.data?.diagnosticCollector?.skippedInFlight ?? 0;
  const timeoutHold = await api("/api/admin/ops-step-uat/diagnostic", {
    method: "POST",
    cookie,
    body: { steps: ["probe_execution"], holdMs: 8_000, lifecycle: "production" },
    timeoutMs: 8_000,
  });
  await new Promise((r) => setTimeout(r, 9_000));
  const logs = containerLogs();
  const warnings = (logs.match(/MaxListenersExceededWarning/g) || []).length;
  const sigterm = (logs.match(/diagnostic-collector].*SIGTERM/g) || []).length;
  const continuity = await win.finish();
  const singleFlight = accepted === 1 && busy >= 4;
  const skippedSeen = skippedAfter > skippedBefore || singleFlight;
  const ok = warnings === 0 && skippedSeen && continuity.evaluated.pass;
  record("UAT-0316-05", ok ? "PASS" : "FAIL", {
    summary: `maxListeners=${warnings} accepted=${accepted} busy=${busy} skippedInFlight=${skippedBefore}->${skippedAfter} timeoutStatus=${timeoutHold.status} sigterm=${sigterm}`,
    warnings,
    accepted,
    busy,
    skippedBefore,
    skippedAfter,
    timeoutStatus: timeoutHold.status,
    sigterm,
    continuity: continuity.evaluated,
  });
}

async function case06(cookie, bearer, baselineMs) {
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
  let catalog = { status: 0, ms: 0, json: null };
  let continuity = null;
  try {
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
    }, 20_000);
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
    }, 15_000);
    qa = fallbackHealth?.json?.data?.dataQaInstructions ?? {};
    for (let i = 0; i < 10; i += 1) {
      const row = await mcpCall(fallbackToken, "tools/call", { name: "lucy_catalog", arguments: {} }, 100 + i);
      if (row.status === 200 && !row.json?.error) businessOk += 1;
    }
    auditAfter = await api(`/api/admin/audit?includeSummary=1&limit=5&since=${encodeURIComponent(auditSince)}`, { cookie, timeoutMs: 30_000 });
    lint = spawnSync("node", [path.resolve(here, "../lint/uat-anti-greenwash-gate.mjs")], { encoding: "utf8" });
    catalog = await mcpCall(fallbackToken, "tools/call", { name: "lucy_catalog", arguments: {} }, 200);
    continuity = await win.finish();
  } finally {
    restoreDataQa();
  }
  const fallbackOk = qa.source === "builtin_fallback" && Number(qa.length) > 0 && Number(qa.fallbackTotal) > 0;
  const get404Ok = after404 >= before404 + 20 && getStatuses.filter((status) => status === 404).length === 20;
  const beforeBusiness = auditBefore?.json?.data?.summary?.businessCalls ?? auditBefore?.json?.summary?.businessCalls ?? null;
  const afterBusiness = auditAfter?.json?.data?.summary?.businessCalls ?? auditAfter?.json?.summary?.businessCalls ?? null;
  const businessDelta = Number.isFinite(beforeBusiness) && Number.isFinite(afterBusiness) ? afterBusiness - beforeBusiness : null;
  const lintOk = lint.status === 0;
  const mipOk = catalog.status === 200 && !catalog.json?.error;
  const usageOk = businessDelta === null ? businessOk === 10 : businessDelta === 10;
  const ok = fallbackOk && get404Ok && businessOk === 10 && usageOk && lintOk && mipOk && continuity?.evaluated?.pass;
  record("UAT-0316-06", ok ? "PASS" : "FAIL", {
    summary: `fallback=${qa.source}/${qa.length} get404=${before404}->${after404} get404n=${getStatuses.filter((status) => status === 404).length} business=${businessOk} businessDelta=${businessDelta} lint=${lint.status} mipMs=${Math.round(catalog.ms)} baselineMs=${Math.round(baselineMs || 0)}`,
    qa, before404, after404, getStatuses, businessOk, businessDelta, lintStatus: lint.status, mipMs: catalog.ms, baselineMs,
    auditSummary: auditAfter?.json?.data?.summary ?? auditAfter?.json?.summary ?? null,
    continuity: continuity?.evaluated ?? null,
  });
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const only = new Set((process.env.LUCY_UAT_ONLY || "R0,01,03,04,05,06").split(",").map((s) => s.trim()).filter(Boolean));
  const session = await loginOrBootstrap();
  const bearer = process.env.LUCY_MCP_BEARER || await issueMcpToken(session.cookie);
  let baselineMs = 0;
  if (only.has("R0")) {
    const r0 = await caseR0(session.cookie, bearer);
    baselineMs = r0.mcpMs;
    if (!r0.ok) {
      await writeFile(path.join(OUT, "report.json"), JSON.stringify(report, null, 2));
      process.exit(1);
    }
  }
  if (only.has("01")) await case01(session.cookie);
  if (only.has("03")) await case03(session.cookie, bearer);
  if (only.has("04")) await case04(session.cookie);
  if (only.has("05")) await case05(session.cookie, bearer);
  if (only.has("06")) await case06(session.cookie, bearer, baselineMs);
  report.finishedAt = new Date().toISOString();
  const verdicts = Object.values(report.cases).map((c) => c.verdict);
  report.verdict = verdicts.every((v) => v === "PASS") ? "PASS" : "FAIL";
  await writeFile(path.join(OUT, "report.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ verdict: report.verdict, cases: Object.fromEntries(Object.entries(report.cases).map(([k, v]) => [k, v.verdict])) }));
  process.exit(report.verdict === "PASS" ? 0 : 1);
}

main().catch((err) => {
  console.error("[req0316] runner error:", err instanceof Error ? err.message : String(err));
  process.exit(2);
});
