#!/usr/bin/env node
/**
 * UAT-RACS scale/stress runner — seed / load / burst / verify / cleanup against live demo Docker.
 *
 * 规模档（默认）：roles=300、agents=110、tokensPerAgent=10 → ≥1000 tokens。
 * 全部走真实 WebUI API（真实 SQLite / access.yaml / 发布窗口），不 mock、不直改文件。
 *
 * 用法：
 *   node scripts/uat/roles-agent-scale-stress.mjs seed [--roles 300] [--agents 110] [--tokens-per-agent 10]
 *   node scripts/uat/roles-agent-scale-stress.mjs load [--rps 10] [--duration-sec 60] [--sessions 5]
 *   node scripts/uat/roles-agent-scale-stress.mjs burst [--concurrency 50]
 *   node scripts/uat/roles-agent-scale-stress.mjs verify
 *   node scripts/uat/roles-agent-scale-stress.mjs cleanup
 *   node scripts/uat/roles-agent-scale-stress.mjs all
 *
 * 环境：LUCY_DEMO_WEBUI（默认 http://127.0.0.1:55176）、
 * LUCY_DEMO_ADMIN_ID + LUCY_DEMO_ADMIN_PASSWORD，或 LUCY_DEMO_LOGIN_FILE（仓库外；
 * 支持 "姓名：/密码：" 或裸行 id/pw）、LUCY_SMOKE_OUT。
 * 不打印 secret。429/5xx 有限指数退避重试（最多 5 次）；写操作不重放已确认提交之外的请求。
 * 进程连续性门禁：verify/load/burst/seed 均校验 processRunId 恒定且 unclean_exit_detected == 0。
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  captureProcessContinuityHttp,
  evaluateProcessContinuity,
  resolveEffectiveSinceMs,
} from "./lib/process-continuity-gate.mjs";

const WEB = process.env.LUCY_DEMO_WEBUI || "http://127.0.0.1:55176";
const LOGIN_FILE =
  process.env.LUCY_DEMO_LOGIN_FILE ||
  "/Users/zhangxingchen/Projects/config_for_agents/lucy-docker-demo-webui.txt";
const OUT_DIR =
  process.env.LUCY_SMOKE_OUT ||
  join(dirname(fileURLToPath(import.meta.url)), "../../inbox/uat-racs-stress-2026-11-20");
// Deleted role ids are retired and cannot be reused — each seed needs a fresh prefix.
const PREFIX =
  process.env.LUCY_RACS_PREFIX ||
  `uat_racs_${new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14)}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function parseCliConfig(argv = process.argv.slice(2)) {
  const cmd = argv[0] || "all";
  const opt = (name, dflt) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : dflt;
  };
  return {
    cmd,
    ROLE_COUNT: Number(opt("roles", 300)),
    AGENT_COUNT: Number(opt("agents", 110)),
    TPA: Number(opt("tokens-per-agent", 10)),
    RPS: Number(opt("rps", 10)),
    DURATION_SEC: Number(opt("duration-sec", 60)),
    SESSIONS: Number(opt("sessions", 5)),
    BURST_N: Number(opt("concurrency", 50)),
  };
}

function resolveCred() {
  const envId = process.env.LUCY_DEMO_ADMIN_ID?.trim();
  const envPw = process.env.LUCY_DEMO_ADMIN_PASSWORD;
  if (envId && envPw) return { adminId: envId, password: envPw };
  if (!existsSync(LOGIN_FILE)) {
    throw new Error("no LUCY_DEMO_ADMIN_ID/PASSWORD and login file missing");
  }
  return parseLogin(readFileSync(LOGIN_FILE, "utf8"));
}

function parseLogin(raw) {
  const text = raw.replace(/^﻿/, "");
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

function cookieJar(res) {
  const raw = res.headers.getSetCookie?.() ?? [];
  return raw.map((c) => c.split(";")[0]).join("; ");
}

async function api(path, { method = "GET", cookie, body, timeoutMs = 30000 } = {}) {
  const t0 = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(`${WEB}${path}`, {
      method,
      signal: controller.signal,
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(body !== undefined ? { "content-type": "application/json" } : {})
      },
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
  } finally {
    clearTimeout(timer);
  }
  const ms = Math.round((performance.now() - t0) * 100) / 100;
  const ct = res.headers.get("content-type") || "";
  let json = null;
  if (ct.includes("application/json")) json = await res.json().catch(() => null);
  else await res.text().catch(() => "");
  return { path, method, status: res.status, ms, serverTiming: res.headers.get("server-timing"), json };
}

export async function apiRetry(path, opts = {}, attempts = 5, deps = {}) {
  const apiFn = deps.apiFn ?? api;
  const sleepFn = deps.sleepFn ?? sleep;
  let last;
  let firstStatus = null;
  let retried5xx = 0;
  let retried429 = 0;
  for (let i = 0; i < attempts; i++) {
    last = await apiFn(path, opts);
    if (firstStatus === null) firstStatus = last.status;
    if (last.status !== 429 && last.status < 500) { // anti-greenwash-allow: broad-lt-500 (apiRetry backoff loop condition, not a pass assertion)
      return { ...last, firstStatus, attemptsUsed: i + 1, retried5xx, retried429 };
    }
    if (last.status === 429) retried429++;
    else retried5xx++;
    await sleepFn(Math.min(2000, 300 * 2 ** i));
  }
  return { ...last, firstStatus, attemptsUsed: attempts, retried5xx, retried429 };
}

export function computeRetryTotals(items = []) {
  let retried5xx = 0;
  let retried429 = 0;
  let firstAttemptNon200 = 0;
  for (const item of items) {
    retried5xx += Number(item?.retried5xx) || 0;
    retried429 += Number(item?.retried429) || 0;
    if (item?.firstStatus !== undefined && item?.firstStatus !== null && Number(item.firstStatus) !== 200) {
      firstAttemptNon200 += 1;
    }
  }
  return { retried5xx, retried429, firstAttemptNon200 };
}

async function login() {
  const cred = resolveCred();
  const res = await fetch(`${WEB}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ adminId: cred.adminId, password: cred.password })
  });
  const cookie = cookieJar(res);
  if (res.status !== 200 || !cookie) throw new Error(`login failed status=${res.status}`);
  return cookie;
}

const ROLE_TABLES = ["superstore_orders", "superstore_returns", "superstore_people"];
const ROLE_TOOLS = ["lucy_catalog", "lucy_query", "lucy_read_source", "connection_list"];

function roleBody(i) {
  const id = `${PREFIX}_r${String(i).padStart(3, "0")}`;
  return {
    roleId: id,
    dryRun: false,
    role: {
      description: `UAT RACS stress role ${id}`,
      permission_model_version: 2,
      allow: {
        connections: ["demo-mysql"],
        tableSelectors: [
          {
            connection: "demo-mysql",
            schema: "dataforai",
            names: [ROLE_TABLES[i % ROLE_TABLES.length]],
            row_access: "all"
          }
        ],
        tools: ROLE_TOOLS.slice(0, 2 + (i % 3))
      }
    }
  };
}

function agentBody(i, roleCount = 300) {
  const id = `${PREFIX}_a${String(i).padStart(3, "0")}`;
  return {
    dryRun: false,
    agent: {
      id,
      name: `UAT RACS A${String(i).padStart(3, "0")}`,
      roles: [`${PREFIX}_r${String((i % roleCount) + 1).padStart(3, "0")}`],
      note: "UAT RACS scale stress fixture; safe to delete."
    }
  };
}

function pct(sorted, p) {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

function summarize(records) {
  const byKey = {};
  for (const r of records) {
    const key = r.key;
    (byKey[key] ??= []).push(r);
  }
  const out = {};
  for (const [key, list] of Object.entries(byKey)) {
    const ms = list.map((r) => r.ms).sort((a, b) => a - b);
    const statuses = {};
    for (const r of list) statuses[r.status] = (statuses[r.status] ?? 0) + 1;
    out[key] = {
      n: list.length,
      statuses,
      okRate: Math.round((list.filter((r) => r.status === 200).length / list.length) * 1000) / 10,
      p50: pct(ms, 0.5),
      p95: pct(ms, 0.95),
      p99: pct(ms, 0.99),
      max: ms[ms.length - 1],
      min: ms[0]
    };
  }
  return out;
}

function writeJson(name, data) {
  const p = join(OUT_DIR, name);
  writeFileSync(p, JSON.stringify(data, null, 2));
  return p;
}

export function runLoadLoop({
  cookies,
  planTotal,
  rps,
  durationSec,
  routesFn,
  apiFn = api,
  safetyMs = durationSec * 1000 + 20_000,
}) {
  const records = [];
  let planned = 0;
  let dropped = 0;
  const t0 = performance.now();
  const interval = 1000 / rps;
  return new Promise((resolve) => {
    let settled = false;
    let timer = null;
    let safetyTimer = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (timer) clearInterval(timer);
      if (safetyTimer) clearTimeout(safetyTimer);
      resolve({ records, planned, dropped, elapsedMs: Math.round(performance.now() - t0) });
    };
    if (planTotal <= 0) {
      finish();
      return;
    }
    timer = setInterval(() => {
      if (planned >= planTotal) {
        // 严禁在此时 resolve()：只停止排程，等待全部在途请求在 .finally() 中收口。
        clearInterval(timer);
        timer = null;
        return;
      }
      const idx = planned++;
      const route = routesFn(idx);
      const cookie = cookies[idx % cookies.length];
      const start = performance.now();
      Promise.resolve()
        .then(() => apiFn(route.path, { cookie, timeoutMs: 15000 }))
        .then((r) => records.push({ seq: idx, key: route.key, status: r.status, ms: Math.round((performance.now() - start) * 100) / 100, serverTiming: r.serverTiming }))
        .catch((e) => records.push({ seq: idx, key: route.key, status: 0, ms: Math.round((performance.now() - start) * 100) / 100, error: String(e?.message || e?.name || e) }))
        .finally(() => {
          if (records.length + dropped >= planTotal) finish();
        });
    }, interval);
    safetyTimer = setTimeout(() => {
      dropped = Math.max(0, planTotal - records.length);
      finish();
    }, safetyMs);
  });
}

export function evaluateLoad({ records, planned, dropped = 0, planTotal, continuity, elapsedMs = 0 }) {
  const completed = records.length;
  const non200Count = records.filter((r) => r.status !== 200).length;
  const status5xxCount = records.filter((r) => r.status >= 500 || r.status === 0).length;
  const summary = summarize(records);
  const verdict = non200Count === 0 && completed === planTotal && continuity?.pass === true ? "PASS" : "FAIL";
  const actual = {
    planned,
    completed,
    dropped,
    non200Count,
    status5xxCount,
    actualRps: elapsedMs > 0 ? Math.round((completed / (elapsedMs / 1000)) * 100) / 100 : 0,
    elapsedMs,
  };
  return { verdict, actual, summary, non200Count, status5xxCount, completed };
}

export function evaluateVerify({ prefix, roles, agents, continuity }) {
  const roleList = roles?.json?.data?.roles ?? roles?.json?.roles ?? null;
  const agentList = agents?.json?.data?.agents ?? agents?.json?.agents ?? null;
  const httpOk =
    roles?.status === 200 &&
    agents?.status === 200 &&
    Array.isArray(roleList) &&
    Array.isArray(agentList);
  const fixtureRoles = Array.isArray(roleList)
    ? roleList.filter((r) => String(r.id ?? r.roleId ?? "").startsWith(`${prefix}_`))
    : [];
  const fixtureAgents = Array.isArray(agentList)
    ? agentList.filter((a) => String(a.id ?? a.userId ?? "").startsWith(`${prefix}_`))
    : [];
  const verdict = httpOk && continuity?.pass === true ? "PASS" : "FAIL";
  return {
    verdict,
    httpOk,
    rolesStatus: roles?.status ?? null,
    agentsStatus: agents?.status ?? null,
    totalRoles: Array.isArray(roleList) ? roleList.length : null,
    totalAgents: Array.isArray(agentList) ? agentList.length : null,
    fixtureRoles: fixtureRoles.length,
    fixtureAgents: fixtureAgents.length,
    baselineRoles: Array.isArray(roleList) ? roleList.length - fixtureRoles.length : null,
    baselineAgents: Array.isArray(agentList) ? agentList.length - fixtureAgents.length : null,
    continuity,
  };
}

export function evaluateBurst({ results, continuity }) {
  const ms = results.map((r) => r.ms).sort((a, b) => a - b);
  const statuses = {};
  for (const r of results) statuses[r.status] = (statuses[r.status] ?? 0) + 1;
  const non200Count = results.filter((r) => r.status !== 200).length;
  const verdict = non200Count === 0 && continuity?.pass === true ? "PASS" : "FAIL";
  return {
    verdict,
    concurrency: results.length,
    statuses,
    non200Count,
    p50: pct(ms, 0.5),
    p95: pct(ms, 0.95),
    p99: pct(ms, 0.99),
    max: ms.length ? ms[ms.length - 1] : null,
    continuity,
  };
}

export async function captureContinuityPair(cookie, sinceMs, deps = {}) {
  const captureHttp = deps.captureHttp ?? captureProcessContinuityHttp;
  const baseUrl = deps.baseUrl ?? WEB;
  const continuityBefore = await captureHttp({ baseUrl, cookie, sinceMs });
  const effectiveSinceMs = resolveEffectiveSinceMs(continuityBefore, sinceMs);
  return {
    continuityBefore,
    sinceMs: effectiveSinceMs ?? sinceMs,
    async after() {
      const continuityAfter = await captureHttp({
        baseUrl,
        cookie,
        sinceMs: effectiveSinceMs ?? sinceMs,
      });
      return {
        continuityBefore,
        continuityAfter,
        // 评估传原始 sinceMs：evaluateProcessContinuity 内部会再次 resolveEffectiveSinceMs，
        // 避免 before.serverNowMs === null 时重复减去 1000ms。
        continuity: evaluateProcessContinuity(continuityBefore, continuityAfter, {
          sinceMs,
        }),
      };
    },
  };
}

async function cmdSeed(cfg = parseCliConfig()) {
  const cookie = await login();
  const report = {
    at: new Date().toISOString(),
    web: WEB,
    prefix: PREFIX,
    plan: { roles: cfg.ROLE_COUNT, agents: cfg.AGENT_COUNT, tokensPerAgent: cfg.TPA },
    roleCreates: [],
    agentCreates: [],
    tokenIssues: [],
    failures: []
  };
  console.log(`seed prefix=${PREFIX}`);
  const tStart = performance.now();
  const sinceMs = Date.now();
  const cont = await captureContinuityPair(cookie, sinceMs);

  // roles
  for (let i = 1; i <= cfg.ROLE_COUNT; i++) {
    const r = await apiRetry("/api/admin/roles", { method: "POST", cookie, body: roleBody(i) });
    report.roleCreates.push({
      i,
      ms: r.ms,
      status: r.status,
      code: r.json?.error?.code ?? null,
      firstStatus: r.firstStatus,
      attemptsUsed: r.attemptsUsed,
      retried5xx: r.retried5xx,
      retried429: r.retried429,
    });
    if (r.status !== 200) report.failures.push({ step: "role", i, status: r.status, code: r.json?.error?.code });
    if (i % 50 === 0) console.log(`roles ${i}/${cfg.ROLE_COUNT} (${Math.round(performance.now() - tStart)}ms elapsed)`);
  }

  // agents
  for (let i = 1; i <= cfg.AGENT_COUNT; i++) {
    const r = await apiRetry("/api/admin/agents", { method: "POST", cookie, body: agentBody(i, cfg.ROLE_COUNT) });
    report.agentCreates.push({
      i,
      ms: r.ms,
      status: r.status,
      code: r.json?.error?.code ?? null,
      firstStatus: r.firstStatus,
      attemptsUsed: r.attemptsUsed,
      retried5xx: r.retried5xx,
      retried429: r.retried429,
    });
    if (r.status !== 200) report.failures.push({ step: "agent", i, status: r.status, code: r.json?.error?.code });
    if (i % 20 === 0) console.log(`agents ${i}/${cfg.AGENT_COUNT}`);
  }

  // tokens
  const totalTokens = cfg.AGENT_COUNT * cfg.TPA;
  let issued = 0;
  for (let a = 1; a <= cfg.AGENT_COUNT; a++) {
    const userId = `${PREFIX}_a${String(a).padStart(3, "0")}`;
    for (let t = 1; t <= cfg.TPA; t++) {
      const r = await apiRetry(
        `/api/admin/agents/${encodeURIComponent(userId)}/tokens`,
        { method: "POST", cookie, body: { label: `stress-${String(t).padStart(2, "0")}`, expires_in: "30d", device_name: "uat-racs-stress" } }
      );
      issued++;
      report.tokenIssues.push({
        a,
        t,
        ms: r.ms,
        status: r.status,
        code: r.json?.error?.code ?? null,
        firstStatus: r.firstStatus,
        attemptsUsed: r.attemptsUsed,
        retried5xx: r.retried5xx,
        retried429: r.retried429,
      });
      if (r.status !== 200) report.failures.push({ step: "token", a, t, status: r.status, code: r.json?.error?.code });
    }
    if (a % 10 === 0) console.log(`tokens agent ${a}/${cfg.AGENT_COUNT} (issued ${issued}/${totalTokens})`);
  }

  const contResult = await cont.after();
  const continuity = contResult.continuity;
  report.elapsedMs = Math.round(performance.now() - tStart);
  report.continuity = continuity;
  report.retryTotals = computeRetryTotals([
    ...report.roleCreates,
    ...report.agentCreates,
    ...report.tokenIssues,
  ]);
  report.summary = {
    roles: summarize(report.roleCreates.map((r) => ({ key: "POST /api/admin/roles", ...r }))),
    agents: summarize(report.agentCreates.map((r) => ({ key: "POST /api/admin/agents", ...r }))),
    tokens: summarize(report.tokenIssues.map((r) => ({ key: "POST /api/admin/agents/:id/tokens", ...r })))
  };
  const p = writeJson(`seed-${Date.now()}.json`, report);
  console.log(JSON.stringify({ out: p, failures: report.failures.length, elapsedMs: report.elapsedMs, continuity: continuity.detail, retryTotals: report.retryTotals, summary: report.summary }, null, 2));
  return report.failures.length === 0 && continuity.pass ? 0 : 1;
}

async function cmdVerify(cfg = parseCliConfig()) {
  const cookie = await login();
  const sinceMs = Date.now();
  const cont = await captureContinuityPair(cookie, sinceMs);
  // 禁止静默重试洗绿 503：首尝必须直接返回 HTTP 200（对齐 interactive-read-resilience 范式）
  const roles = await api("/api/admin/roles", { cookie, timeoutMs: 30000 });
  const agents = await api("/api/admin/agents?view=roster", { cookie, timeoutMs: 30000 });
  const contResult = await cont.after();
  const evaluation = evaluateVerify({
    prefix: PREFIX,
    roles,
    agents,
    continuity: contResult.continuity,
  });
  const result = {
    at: new Date().toISOString(),
    prefix: PREFIX,
    ...evaluation,
  };
  console.log(JSON.stringify(result, null, 2));
  const p = writeJson(`verify-${Date.now()}.json`, result);
  console.log(p);
  if (!evaluation.httpOk) {
    console.error("verify failed:", JSON.stringify({ rolesStatus: roles.status, agentsStatus: agents.status }));
  }
  return evaluation.verdict === "PASS" ? 0 : 1;
}

async function cmdLoad(cfg = parseCliConfig()) {
  const cookies = [];
  for (let s = 0; s < cfg.SESSIONS; s++) {
    cookies.push(await login());
    console.log(`session ${s + 1}/${cfg.SESSIONS} logged in`);
  }
  const sinceMs = Date.now();
  const cont = await captureContinuityPair(cookies[0], sinceMs);
  const planTotal = cfg.RPS * cfg.DURATION_SEC;

  const routes = (i) => {
    // 角色 50%；Agent 相关 50%（full 25 / roster 12.5 / statistics 12.5）
    // range 必须与 bucket 解耦：旧写法 i%8===7 时 i%4 恒为 3，statistics 只会打到 30d。
    const bucket = i % 8;
    const range = ["7d", "7d", "14d", "30d"][Math.floor(i / 8) % 4];
    if (bucket < 4) return { key: "GET /api/admin/roles", path: "/api/admin/roles" };
    if (bucket < 6) return { key: `GET /api/admin/agents?range=${range}`, path: `/api/admin/agents?range=${range}` };
    if (bucket < 7) return { key: "GET /api/admin/agents?view=roster", path: "/api/admin/agents?view=roster" };
    return { key: `GET /api/admin/agents/statistics?range=${range}`, path: `/api/admin/agents/statistics?range=${range}` };
  };

  const loop = await runLoadLoop({
    cookies,
    planTotal,
    rps: cfg.RPS,
    durationSec: cfg.DURATION_SEC,
    routesFn: routes,
    apiFn: api,
  });

  const contResult = await cont.after();
  const continuity = contResult.continuity;
  const evaluation = evaluateLoad({
    records: loop.records,
    planned: loop.planned,
    dropped: loop.dropped,
    planTotal,
    continuity,
    elapsedMs: loop.elapsedMs,
  });
  const report = {
    at: new Date().toISOString(),
    web: WEB,
    verdict: evaluation.verdict,
    load: { rps: cfg.RPS, durationSec: cfg.DURATION_SEC, sessions: cfg.SESSIONS, planTotal },
    actual: evaluation.actual,
    continuity,
    summary: evaluation.summary,
    records: loop.records
  };
  const p = writeJson(`load-rps${cfg.RPS}-${Date.now()}.json`, report);
  console.log(JSON.stringify({ out: p, verdict: evaluation.verdict, actual: evaluation.actual, continuity, summary: evaluation.summary }, null, 2));
  return evaluation.verdict === "PASS" ? 0 : 1;
}

async function cmdBurst(cfg = parseCliConfig()) {
  const cookie = await login();
  const sinceMs = Date.now();
  const cont = await captureContinuityPair(cookie, sinceMs);
  const t0 = performance.now();
  const results = await Promise.all(
    Array.from({ length: cfg.BURST_N }, () => api("/api/admin/roles", { cookie }))
  );
  const contResult = await cont.after();
  const continuity = contResult.continuity;
  const evaluation = evaluateBurst({ results, continuity });
  const report = {
    at: new Date().toISOString(),
    verdict: evaluation.verdict,
    concurrency: cfg.BURST_N,
    statuses: evaluation.statuses,
    non200Count: evaluation.non200Count,
    p50: evaluation.p50,
    p95: evaluation.p95,
    p99: evaluation.p99,
    max: evaluation.max,
    totalMs: Math.round(performance.now() - t0),
    serverTimingSamples: results.slice(0, 3).map((r) => r.serverTiming),
    continuity
  };
  const p = writeJson(`burst-${cfg.BURST_N}x-${Date.now()}.json`, report);
  console.log(JSON.stringify({ out: p, ...report }, null, 2));
  return evaluation.verdict === "PASS" ? 0 : 1;
}

async function cmdCleanup(cfg = parseCliConfig()) {
  const cookie = await login();
  const report = { at: new Date().toISOString(), prefix: PREFIX, agentDeletes: [], roleDeletes: [], failures: [] };
  const tStart = performance.now();

  const agents = await api("/api/admin/agents?view=roster", { cookie });
  // Match any uat_racs* leftover unless PREFIX is an exact run id; default cleans current PREFIX only.
  const matchPrefix = process.env.LUCY_RACS_CLEAN_ALL === "1" ? "uat_racs" : PREFIX;
  const agentList = (agents.json?.data?.agents ?? agents.json?.agents ?? [])
    .map((a) => a.id ?? a.userId)
    .filter((id) => String(id).startsWith(`${matchPrefix}`));
  const roles = await api("/api/admin/roles", { cookie });
  const roleList = (roles.json?.data?.roles ?? roles.json?.roles ?? [])
    .map((r) => r.id ?? r.roleId)
    .filter((id) => String(id).startsWith(`${matchPrefix}`));
  console.log(`cleanup matchPrefix=${matchPrefix} agents=${agentList.length} roles=${roleList.length}`);

  for (const id of agentList) {
    // 与创建一致：DELETE 默认 dryRun=true，必须显式 dryRun:false 才真删
    const r = await apiRetry(`/api/admin/agents/${encodeURIComponent(id)}`, { method: "DELETE", cookie, body: { dryRun: false } });
    report.agentDeletes.push({
      id,
      ms: r.ms,
      status: r.status,
      firstStatus: r.firstStatus,
      attemptsUsed: r.attemptsUsed,
      retried5xx: r.retried5xx,
      retried429: r.retried429,
    });
    if (r.status !== 200 && r.status !== 404) report.failures.push({ step: "agent-delete", id, status: r.status, code: r.json?.error?.code });
  }
  console.log(`deleted ${report.agentDeletes.length} agents`);

  for (const id of roleList) {
    // 与创建一致：DELETE 默认 dryRun=true，必须显式 dryRun:false 才真删
    const r = await apiRetry(`/api/admin/roles/${encodeURIComponent(id)}`, { method: "DELETE", cookie, body: { dryRun: false } });
    report.roleDeletes.push({
      id,
      ms: r.ms,
      status: r.status,
      firstStatus: r.firstStatus,
      attemptsUsed: r.attemptsUsed,
      retried5xx: r.retried5xx,
      retried429: r.retried429,
    });
    if (r.status !== 200 && r.status !== 404) report.failures.push({ step: "role-delete", id, status: r.status, code: r.json?.error?.code });
  }
  console.log(`deleted ${report.roleDeletes.length} roles`);

  // 还原验证
  const roles2 = await api("/api/admin/roles", { cookie });
  const agents2 = await api("/api/admin/agents?view=roster", { cookie });
  const leftoverRoles = (roles2.json?.data?.roles ?? roles2.json?.roles ?? []).filter((r) =>
    String(r.id ?? r.roleId).startsWith(`${matchPrefix}`)
  );
  const leftoverAgents = (agents2.json?.data?.agents ?? agents2.json?.agents ?? []).filter((a) =>
    String(a.id ?? a.userId).startsWith(`${matchPrefix}`)
  );
  report.verify = {
    totalRoles: (roles2.json?.data?.roles ?? roles2.json?.roles ?? []).length,
    totalAgents: (agents2.json?.data?.agents ?? agents2.json?.agents ?? []).length,
    leftoverFixtureRoles: leftoverRoles.length,
    leftoverFixtureAgents: leftoverAgents.length
  };
  report.elapsedMs = Math.round(performance.now() - tStart);
  report.retryTotals = computeRetryTotals([...report.agentDeletes, ...report.roleDeletes]);
  const p = writeJson(`cleanup-${Date.now()}.json`, report);
  console.log(JSON.stringify({ out: p, failures: report.failures.length, verify: report.verify, retryTotals: report.retryTotals }, null, 2));
  return report.failures.length === 0 ? 0 : 1;
}

export async function main(argv = process.argv.slice(2)) {
  mkdirSync(OUT_DIR, { recursive: true });
  const cfg = parseCliConfig(argv);
  const commands = { seed: cmdSeed, load: cmdLoad, burst: cmdBurst, verify: cmdVerify, cleanup: cmdCleanup };
  let code = 0;
  if (cfg.cmd === "all") {
    for (const c of [cmdSeed, cmdLoad, cmdBurst, cmdCleanup]) code = (await c(cfg)) || code;
  } else {
    if (!commands[cfg.cmd]) throw new Error(`unknown command: ${cfg.cmd}`);
    code = await commands[cfg.cmd](cfg);
  }
  return code ?? 0;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main()
    .then((code) => process.exit(code ?? 0))
    .catch((err) => {
      console.error(String(err?.stack || err));
      process.exit(2);
    });
}
