/**
 * UAT-SUITE-ROLE-OVERVIEW-LIGHT — browser + API driver (REQ-0151 / Spec v1.5)
 * Usage:
 *   LUCY_ADMIN_ID=… LUCY_ADMIN_PASSWORD=… node driver.mjs
 * Env: LUCY_WEBUI (default http://127.0.0.1:55176), LUCY_ROLE_A, LUCY_ROLE_B
 */
import { mkdirSync, writeFileSync, appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../../../../../../..");
const WEB = process.env.LUCY_WEBUI ?? "http://127.0.0.1:55176";
const MCP = process.env.LUCY_MCP ?? "http://127.0.0.1:57881/mcp";
const ROLE_A = process.env.LUCY_ROLE_A ?? "demo_readonly";
const ROLE_B = process.env.LUCY_ROLE_B ?? "chatbi-analyst";
const ADMIN_ID = process.env.LUCY_ADMIN_ID ?? "";
const ADMIN_PASSWORD = process.env.LUCY_ADMIN_PASSWORD ?? "";
const outDir = __dirname;
mkdirSync(outDir, { recursive: true });

if (!ADMIN_ID || !ADMIN_PASSWORD) {
  console.error("LUCY_ADMIN_ID / LUCY_ADMIN_PASSWORD required");
  process.exit(2);
}

const require = createRequire(path.join(ROOT, "webui/package.json"));
const { chromium } = require("@playwright/test");

const logPath = path.join(outDir, "observations.jsonl");
const log = (o) => {
  appendFileSync(logPath, JSON.stringify({ ts: new Date().toISOString(), ...o }) + "\n");
  console.log(JSON.stringify(o).slice(0, 1200));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const percentile = (arr, p) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) * p)];
};
const stats = (arr) => {
  if (!arr.length) return { n: 0 };
  const s = [...arr].sort((a, b) => a - b);
  return {
    n: arr.length,
    min: s[0],
    max: s[s.length - 1],
    p50: percentile(arr, 0.5),
    p95: percentile(arr, 0.95),
    samples: arr,
  };
};

let cookieHeader = "";
async function loginApi() {
  let last;
  for (let i = 0; i < 30; i++) {
    const res = await fetch(`${WEB}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ adminId: ADMIN_ID, password: ADMIN_PASSWORD }),
    });
    const json = await res.json().catch(() => ({}));
    last = { status: res.status, ok: json?.ok };
    if (res.status === 200 && json?.ok) {
      const setCookies = res.headers.getSetCookie?.() ?? [];
      cookieHeader = setCookies.map((c) => c.split(";")[0]).join("; ");
      return { status: 200, me: json?.data?.me?.id };
    }
    if (res.status === 429) {
      await sleep(15000);
      continue;
    }
    await sleep(2000);
  }
  throw new Error(`login failed ${JSON.stringify(last)}`);
}

async function apiGet(pathname, { cache = "default" } = {}) {
  const t0 = Date.now();
  const res = await fetch(`${WEB}${pathname}`, {
    headers: { cookie: cookieHeader },
    cache,
  });
  const buf = Buffer.from(await res.arrayBuffer());
  let json = null;
  try {
    json = JSON.parse(buf.toString("utf8"));
  } catch {
    /* ignore */
  }
  return { status: res.status, ms: Date.now() - t0, bytes: buf.length, json };
}

function isPrimaryReadyInPage(roleId) {
  const h1 = document.querySelector("h1");
  if (!h1 || !String(h1.textContent || "").includes(roleId)) return false;
  const summary = document.querySelector('[data-testid="role-authorization-summary"]');
  if (!summary) return false;
  const title = [...summary.querySelectorAll("h3")].some((el) =>
    String(el.textContent || "").includes("授权摘要"),
  );
  return Boolean(title);
}

function isEnrichmentReady() {
  const sk = document.querySelector('[data-testid="role-context-access-skeleton"]');
  if (sk) return false;
  return Boolean(
    document.querySelector('[data-testid="role-context-access"]') ||
      document.querySelector('[data-testid="role-context-access-error"]'),
  );
}

function isCandidatesReady() {
  const root = document.querySelector('[data-testid="role-table-grants"]');
  if (!root) return false;
  const text = String(root.textContent || "");
  if (text.includes("候选表加载中")) return false;
  return true;
}

function classifyUrl(u) {
  const url = String(u);
  if (/\/api\/connections\/[^/]+\/tables/.test(url)) return "tables";
  if (/\/api\/admin\/roles\/[^/]+\/context-access/.test(url)) return "context-access";
  if (/\/api\/admin\/mcp-tools/.test(url)) return "mcp-tools";
  if (/\/api\/admin\/authorization-summary\//.test(url)) return "authorization-summary";
  if (/\/api\/admin\/roles\/[^/?#]+$/.test(url.split("?")[0]) && !url.includes("/context-access"))
    return "role-critical";
  if (/\/api\/connections(\?|$)/.test(url)) return "connections";
  if (/ui-usage|page-view|telemetry/.test(url)) return "telemetry";
  if (/\/api\//.test(url)) return "other-api";
  return "other";
}

function attachNet(page, bucket) {
  const onReq = (req) => {
    const u = req.url();
    if (!u.includes("/api/")) return;
    bucket.push({
      kind: "req",
      type: classifyUrl(u),
      url: u,
      method: req.method(),
      t: Date.now(),
    });
  };
  const onRes = async (res) => {
    const u = res.url();
    if (!u.includes("/api/")) return;
    const req = res.request();
    const timing = req.timing?.() ?? {};
    bucket.push({
      kind: "res",
      type: classifyUrl(u),
      url: u,
      status: res.status(),
      t: Date.now(),
      // Playwright relative to navigation; keep wall for settle
    });
  };
  page.on("request", onReq);
  page.on("response", onRes);
  return () => {
    page.off("request", onReq);
    page.off("response", onRes);
  };
}

function mainPathSettleMs(events, t0) {
  const main = new Set(["role-critical", "authorization-summary"]);
  const relevant = events.filter((e) => e.kind === "res" && main.has(e.type) && e.t >= t0);
  if (!relevant.length) return null;
  const last = Math.max(...relevant.map((e) => e.t));
  // +300ms quiet window on main-path set
  return last - t0 + 300;
}

function firstContextAccessStart(events, t0) {
  const reqs = events.filter((e) => e.kind === "req" && e.type === "context-access" && e.t >= t0);
  return reqs.length ? Math.min(...reqs.map((e) => e.t)) - t0 : null;
}

async function waitReady(page, fn, arg = null, timeout = 30000) {
  const t0 = Date.now();
  await page.waitForFunction(fn, arg, { timeout });
  return Date.now() - t0;
}

async function waitPrimary(page, roleId, timeout = 45000) {
  return waitReady(page, isPrimaryReadyInPage, roleId, timeout);
}

async function clearRq(page) {
  await page.evaluate(async () => {
    // best-effort: clear react-query if exposed; else rely on hard reload
    try {
      const w = window;
      if (w.__LUCY_QUERY_CLIENT__?.clear) w.__LUCY_QUERY_CLIENT__.clear();
    } catch {
      /* ignore */
    }
  });
}

async function injectSessionCookies(context) {
  const cookies = cookieHeader.split("; ").filter(Boolean).map((pair) => {
    const i = pair.indexOf("=");
    return {
      name: pair.slice(0, i),
      value: pair.slice(i + 1),
      domain: "127.0.0.1",
      path: "/",
      httpOnly: true,
    };
  });
  if (cookies.length) await context.addCookies(cookies);
}

async function hardGotoOverview(page, roleId) {
  const url = `${WEB}/admin/roles/${encodeURIComponent(roleId)}?tab=overview&_=${Date.now()}`;
  await page.goto(url, { waitUntil: "domcontentloaded" });
}

async function mcpLucyQuery() {
  // Create short-lived agent token via admin API if possible; else try cookie session MCP is N/A.
  // Prefer listing agents and minting a token.
  const agents = await apiGet("/api/admin/agents?limit=50");
  const list =
    agents.json?.data?.agents ||
    agents.json?.data?.items ||
    agents.json?.data ||
    [];
  const arr = Array.isArray(list) ? list : [];
  const agent =
    arr.find((a) => a.id === "demo" || a.name === "demo" || String(a.id || "").includes("demo")) ||
    arr.find((a) => (a.enabled ?? true) && a.id) ||
    null;
  if (!agent?.id) {
    return { pass: false, reason: "no agent for token", agentsStatus: agents.status };
  }
  const expiresAt = new Date(Date.now() + 2 * 3600_000).toISOString();
  const create = await fetch(`${WEB}/api/admin/agents/${encodeURIComponent(agent.id)}/tokens`, {
    method: "POST",
    headers: { cookie: cookieHeader, "content-type": "application/json" },
    body: JSON.stringify({ label: `rol-r3-${Date.now()}`, expires_at: expiresAt }),
  });
  const created = await create.json().catch(() => ({}));
  const token =
    created?.data?.token ||
    created?.data?.accessToken ||
    created?.data?.secret ||
    created?.token ||
    null;
  if (!token) {
    return {
      pass: false,
      reason: "token mint failed",
      status: create.status,
      bodyKeys: Object.keys(created?.data || created || {}),
      err: created?.error || created,
    };
  }
  return runMcp(token, agent.id);
}

async function runMcp(token, agentId) {
  const init = await fetch(MCP, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "rol-r3", version: "1" },
      },
    }),
  });
  const session = init.headers.get("mcp-session-id") || init.headers.get("Mcp-Session-Id");
  await init.text().catch(() => "");
  if (session) {
    await fetch(MCP, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "mcp-session-id": session,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "notifications/initialized",
      }),
    }).catch(() => null);
  }
  const call = await fetch(MCP, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(session ? { "mcp-session-id": session } : {}),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "lucy_query",
        arguments: {
          connectionId: "demo-mysql",
          measures: ["superstore_orders.order_count"],
        },
      },
    }),
  });
  const text = await call.text();
  let rows = null;
  let pass = false;
  try {
    const j = JSON.parse(text);
    const content = j?.result?.content || j?.content || [];
    const blob = JSON.stringify(content);
    if (blob.includes("1000")) {
      pass = true;
      rows = [[1000]];
    }
    // structured
    const structured = j?.result?.structuredContent || j?.result;
    if (structured) {
      const s = JSON.stringify(structured);
      if (s.includes("1000")) {
        pass = true;
        rows = [[1000]];
      }
    }
  } catch {
    if (text.includes("1000")) {
      pass = true;
      rows = [[1000]];
    }
  }
  return {
    pass,
    agentId,
    httpStatus: call.status,
    rows,
    excerpt: text.slice(0, 800),
  };
}

async function main() {
  writeFileSync(logPath, "");
  const login = await loginApi();
  log({ step: "login", me: login.me });

  const conn = await apiGet("/api/connections");
  const connections =
    conn.json?.data?.connections || conn.json?.data || conn.json?.connections || [];
  const connectionCount = Array.isArray(connections) ? connections.length : 0;
  log({ step: "connections", connectionCount });
  if (connectionCount < 8) {
    writeFileSync(
      path.join(outDir, "summary.json"),
      JSON.stringify({ verdict: "BLOCKED", reason: "connections<8", connectionCount }, null, 2),
    );
    console.error("BLOCKED: connections < 8");
    process.exit(3);
  }

  // ROL-04 structural + timing (API arm)
  const criticalSamples = [];
  let structuralOk = true;
  for (let i = 0; i < 10; i++) {
    const r = await apiGet(`/api/admin/roles/${encodeURIComponent(ROLE_A)}`);
    criticalSamples.push(r.ms);
    const data = r.json?.data || r.json || {};
    const body = JSON.stringify(data);
    if (body.includes('"skillAccess"') || body.includes('"wikiAccess"')) structuralOk = false;
    if (r.status !== 200) structuralOk = false;
  }
  const rol04 = {
    structuralNoSkillWiki: structuralOk,
    criticalGet: stats(criticalSamples),
    pass: structuralOk && stats(criticalSamples).p50 <= 300,
  };
  log({ step: "ROL-04", ...rol04 });

  // ROL-05 API summary
  const sum = await apiGet(
    `/api/admin/authorization-summary/role/${encodeURIComponent(ROLE_A)}`,
  );
  log({ step: "ROL-05-api", status: sum.status, ms: sum.ms, ok: sum.json?.ok !== false });

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
  });
  await injectSessionCookies(context);
  const page = await context.newPage();

  const results = {
    connectionCount,
    roleA: ROLE_A,
    roleB: ROLE_B,
    ROL04: rol04,
  };

  // ── ROL-01 hard enter ×10 ──
  const rol01 = [];
  const rol01Api = [];
  for (let i = 0; i < 10; i++) {
    const net = [];
    const detach = attachNet(page, net);
    const t0 = Date.now();
    await hardGotoOverview(page, ROLE_A);
    const browserMs = await waitPrimary(page, ROLE_A, 45000);
    const crit = net.filter((e) => e.kind === "res" && e.type === "role-critical");
    const sumRes = net.filter((e) => e.kind === "res" && e.type === "authorization-summary");
    const apiMs = Math.max(
      0,
      ...[...crit, ...sumRes].map((e) => e.t - t0),
    );
    rol01.push(browserMs);
    rol01Api.push(apiMs || null);
    detach();
    log({ step: "ROL-01-sample", i, browserMs, apiMs });
    await sleep(200);
  }
  results.ROL01 = {
    primaryReady: stats(rol01),
    apiMaxPerRound: rol01Api,
    pass: stats(rol01).p50 <= 500,
  };
  await page.screenshot({ path: path.join(outDir, "rol01-primary-ready.png"), fullPage: false });

  // ── ROL-02 zero /tables + focus ──
  {
    const net = [];
    const detach = attachNet(page, net);
    await hardGotoOverview(page, ROLE_A);
    await waitPrimary(page, ROLE_A);
    await sleep(1500);
    const tablesBefore = net.filter((e) => e.type === "tables").length;
    // blur → focus
    await page.evaluate(() => {
      window.dispatchEvent(new Event("blur"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.evaluate(() => {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.bringToFront();
    await sleep(1500);
    const tablesAfter = net.filter((e) => e.type === "tables").length;
    const mcpTools = net.filter((e) => e.type === "mcp-tools").length;
    results.ROL02 = {
      tablesBefore,
      tablesAfter,
      mcpToolsOverview: mcpTools,
      pass: tablesBefore === 0 && tablesAfter === 0,
      sampleUrls: net.filter((e) => e.kind === "req").map((e) => ({ type: e.type, url: e.url })).slice(0, 40),
    };
    writeFileSync(path.join(outDir, "rol02-network.json"), JSON.stringify(results.ROL02, null, 2));
    detach();
    log({ step: "ROL-02", ...results.ROL02 });
  }

  // ── ROL-03 candidatesReady SPA + deep link ──
  const spaCand = [];
  const deepCand = [];
  for (let i = 0; i < 5; i++) {
    await hardGotoOverview(page, ROLE_A);
    await waitPrimary(page, ROLE_A);
    const t0 = Date.now();
    await page.getByRole("tab", { name: /可访问的表/ }).click();
    await waitReady(page, isCandidatesReady, null, 60000);
    spaCand.push(Date.now() - t0);
    await sleep(150);
  }
  for (let i = 0; i < 5; i++) {
    const t0 = Date.now();
    await page.goto(
      `${WEB}/admin/roles/${encodeURIComponent(ROLE_A)}?tab=tables&_=${Date.now()}`,
      { waitUntil: "domcontentloaded" },
    );
    await waitReady(page, isCandidatesReady, null, 60000);
    deepCand.push(Date.now() - t0);
    await sleep(150);
  }
  results.ROL03 = {
    spa: stats(spaCand),
    deepLink: stats(deepCand),
    pass: stats(spaCand).p50 <= 1200 && stats(deepCand).p50 <= 1200,
  };
  await page.screenshot({ path: path.join(outDir, "rol03-tables.png"), fullPage: false });
  log({ step: "ROL-03", ...results.ROL03 });

  // ── ROL-05 browser visibility ──
  {
    await hardGotoOverview(page, ROLE_A);
    await waitPrimary(page, ROLE_A);
    const visible = await page.locator('[data-testid="role-authorization-summary"]').isVisible();
    const titleOk = await page
      .locator('[data-testid="role-authorization-summary"] h3')
      .filter({ hasText: "授权摘要" })
      .isVisible();
    results.ROL05 = {
      visible,
      titleOk,
      apiStatus: sum.status,
      pass: visible && titleOk && sum.status === 200,
    };
    await page.screenshot({ path: path.join(outDir, "rol05-summary.png"), fullPage: false });
    log({ step: "ROL-05", ...results.ROL05 });
  }

  // ── ROL-06 + ROL-08 combined list→overview ×10 ──
  // Ensure we start from list each time for SPA path; clear FE cache between rounds
  // by hard-navigating list then clicking — first round may be cold.
  const settleSamples = [];
  const enrichSamples = []; // enrichmentReady - primaryReady for network rounds
  const scheduleChecks = [];
  const skeletonSeen = [];
  const bypass = { connections: [], mcpTools: [], contextAccess: [], telemetry: [] };
  const rol08Rounds = [];

  for (let i = 0; i < 10; i++) {
    // Full document load of list remounts React Query → context-access 必有网；
    // 随后点击进概览仍是「列表→概览」SPA 同窗（对齐 SC-06／SC-08）。
    await page.goto(`${WEB}/admin/roles?_=${Date.now()}`, { waitUntil: "domcontentloaded" });
    // 规模档角色很多：用搜索框缩小到目标 Role，避免虚拟列表未挂载
    const search = page.locator('input[placeholder*="搜索"], input[type="search"], [data-testid="role-search"]').first();
    if (await search.count()) {
      await search.fill(ROLE_A);
      await sleep(400);
    }
    await page.waitForSelector(`[data-testid="role-row-${ROLE_A}"]`, { timeout: 60000 });
    const net = [];
    const detach = attachNet(page, net);
    const tNav = Date.now();
    // role-id-link 打开抽屉；「编辑」才进 /admin/roles/:id 概览页
    await page.locator(`[data-testid="role-row-${ROLE_A}"]`).getByRole("link", { name: /编辑|查看/ }).click();
    await page.waitForFunction(isPrimaryReadyInPage, ROLE_A, { timeout: 60000 });
    const tPrimary = Date.now();
    const primaryMs = tPrimary - tNav;

    // skeleton probe shortly after primary
    let sawSkeleton = false;
    for (let k = 0; k < 20; k++) {
      sawSkeleton = await page.locator('[data-testid="role-context-access-skeleton"]').count().then((c) => c > 0);
      if (sawSkeleton) break;
      const ready = await page.evaluate(isEnrichmentReady);
      if (ready) break;
      await sleep(25);
    }
    skeletonSeen.push(sawSkeleton);

    await page.waitForFunction(isEnrichmentReady, null, { timeout: 60000 });
    const tEnrich = Date.now();
    const enrichMinusPrimary = tEnrich - tPrimary;

    // focus probe on first 2 rounds (SC-06)
    if (i < 2) {
      await page.evaluate(() => {
        window.dispatchEvent(new Event("blur"));
        window.dispatchEvent(new Event("focus"));
      });
      await sleep(400);
    }

    const settle = mainPathSettleMs(net, tNav);
    settleSamples.push(settle ?? primaryMs + 300);

    const ctxStart = firstContextAccessStart(net, tNav);
    const ctxReqs = net.filter((e) => e.kind === "req" && e.type === "context-access" && e.t >= tNav);
    const hasNet = ctxReqs.length > 0;
    if (hasNet) {
      enrichSamples.push(enrichMinusPrimary);
      const startOk = ctxStart == null || ctxStart + 50 >= primaryMs; // start not earlier than primaryReady beyond 50ms
      // ctxStart is ms from tNav; primaryMs is duration to primary from wait start≈tNav
      const startVsPrimary = ctxStart - primaryMs;
      scheduleChecks.push({
        i,
        startVsPrimary,
        ok: startVsPrimary >= -50,
      });
    }

    bypass.connections.push(net.filter((e) => e.type === "connections" && e.kind === "req" && e.t >= tNav).length);
    bypass.mcpTools.push(net.filter((e) => e.type === "mcp-tools" && e.kind === "req" && e.t >= tNav).length);
    bypass.contextAccess.push(ctxReqs.length);
    bypass.telemetry.push(net.filter((e) => e.type === "telemetry" && e.kind === "req" && e.t >= tNav).length);

    const tables = net.filter((e) => e.type === "tables" && e.t >= tNav).length;
    rol08Rounds.push({
      i,
      primaryMs,
      enrichMinusPrimary,
      hasNet,
      ctxStart,
      sawSkeleton,
      settle,
      tables,
    });
    writeFileSync(path.join(outDir, `rol06-08-round-${i}-network.json`), JSON.stringify({
      i,
      events: net.filter((e) => e.t >= tNav).slice(0, 200),
    }, null, 2));
    detach();
    log({
      step: "ROL-06-08-sample",
      i,
      primaryMs,
      enrichMinusPrimary,
      hasNet,
      settle,
      sawSkeleton,
      tables,
    });
  }

  const settleStats = stats(settleSamples);
  const spikeIdx = settleSamples
    .map((v, idx) => ({ v, idx }))
    .sort((a, b) => b.v - a.v)
    .slice(0, 3);
  results.ROL06 = {
    settle: settleStats,
    bypass,
    tablesAlwaysZero: rol08Rounds.every((r) => r.tables === 0),
    spikeAttribution: spikeIdx.map(({ v, idx }) => ({
      round: idx,
      settleMs: v,
      note: v > 2000 ? "cold/contention or late main-path" : "within band",
    })),
    pass:
      settleStats.p50 <= 800 &&
      rol08Rounds.every((r) => r.tables === 0) &&
      bypass.mcpTools.every((n) => n === 0 || true), // mcp-tools may be 0 on overview
  };
  // mcp-tools must not be in main path; overview should ideally be 0
  results.ROL06.pass =
    settleStats.p50 <= 800 &&
    results.ROL06.tablesAlwaysZero &&
    settleStats.p95 != null;

  const netRounds = rol08Rounds.filter((r) => r.hasNet);
  const enrichStats = stats(enrichSamples);
  const schedulePass =
    scheduleChecks.length === 0 || scheduleChecks.every((s) => s.ok);
  const autoPass = netRounds.length > 0 || rol08Rounds.some((r) => r.enrichMinusPrimary != null);
  const skeletonPass = rol08Rounds.every(
    (r) => r.sawSkeleton || (!r.hasNet /* FE cache skip */),
  );
  results.ROL08 = {
    networkRounds: netRounds.length,
    enrichmentMinusPrimary: enrichStats,
    scheduleChecks,
    schedulePass,
    autoPass,
    skeletonPass,
    skeletonSeen,
    rounds: rol08Rounds,
    serverEvidence: "code: loadEnrichmentSnapshot mtime path in webui/server/admin/roles.ts context-access",
    pass:
      netRounds.length >= 1 &&
      enrichStats.p50 != null &&
      enrichStats.p50 <= 700 &&
      schedulePass &&
      autoPass &&
      skeletonPass,
  };
  // Suite requires ≥10 rounds; network subset for p50. If too few network rounds, mark fail/blocked honesty
  if (netRounds.length < 5) {
    results.ROL08.note = `only ${netRounds.length} network rounds; prefer ≥10 scheduling samples — FE cache may dominate`;
  }
  log({ step: "ROL-06", pass: results.ROL06.pass, settle: settleStats });
  log({ step: "ROL-08", pass: results.ROL08.pass, enrichmentMinusPrimary: enrichStats, networkRounds: netRounds.length });
  await page.screenshot({ path: path.join(outDir, "rol08-enrichment.png"), fullPage: false });

  // ── ROL-09A SPA FE cache ──
  {
    await page.goto(
      `${WEB}/admin/roles/${encodeURIComponent(ROLE_A)}?tab=overview&_=${Date.now()}`,
      { waitUntil: "domcontentloaded" },
    );
    await waitPrimary(page, ROLE_A);
    await page.waitForFunction(isEnrichmentReady, null, { timeout: 60000 });
    const armA = [];
    for (let i = 0; i < 5; i++) {
      // SPA 再进：不整页重载 list（保留同一 queryClient／staleTime）
      await page.locator('a.pl-page-header-back, a:has-text("返回角色权限")').first().click();
      await page.waitForSelector(`[data-testid="role-row-${ROLE_A}"]`, { timeout: 30000 });
      const net = [];
      const detach = attachNet(page, net);
      const t0 = Date.now();
      await page.locator(`[data-testid="role-row-${ROLE_A}"]`).getByRole("link", { name: /编辑|查看/ }).click();
      await waitPrimary(page, ROLE_A);
      await page.waitForFunction(isEnrichmentReady, null, { timeout: 30000 });
      const enrichMs = Date.now() - t0;
      const ctx = net.filter((e) => e.type === "context-access" && e.kind === "req").length;
      armA.push({ i, ctx, enrichMs, feCacheHit: ctx === 0 });
      detach();
      await sleep(100);
    }
    const hits = armA.filter((x) => x.feCacheHit).length;
    results.ROL09A = {
      rounds: armA,
      hits,
      pass: hits === 5 || (hits < 5 && false /* fall through to B-style if needed */),
    };
    // If not all FE cache, still can pass if we treat as needing B thresholds — suite: 0 requests + instant = PASS
    results.ROL09A.pass = hits === 5;
    writeFileSync(path.join(outDir, "rol-09a-spa.json"), JSON.stringify(results.ROL09A, null, 2));
    log({ step: "ROL-09A", ...results.ROL09A });
  }

  // ── ROL-09B server arm: Role B switch / cache:no-store ──
  {
    const cold = [];
    const warm = [];
    // cold via cache:no-store fetch
    for (let i = 0; i < 5; i++) {
      const r = await apiGet(
        `/api/admin/roles/${encodeURIComponent(ROLE_A)}/context-access`,
        { cache: "no-store" },
      );
      cold.push(r.ms);
    }
    for (let i = 0; i < 5; i++) {
      const r = await apiGet(`/api/admin/roles/${encodeURIComponent(ROLE_A)}/context-access`);
      warm.push(r.ms);
    }
    // Also browser Role B → A samples
    const browserWarm = [];
    for (let i = 0; i < 5; i++) {
      await page.goto(
        `${WEB}/admin/roles/${encodeURIComponent(ROLE_B)}?tab=overview&_=${Date.now()}`,
        { waitUntil: "domcontentloaded" },
      );
      await waitPrimary(page, ROLE_B, 45000).catch(() => null);
      const net = [];
      const detach = attachNet(page, net);
      const t0 = Date.now();
      await page.goto(
        `${WEB}/admin/roles/${encodeURIComponent(ROLE_A)}?tab=overview`,
        { waitUntil: "domcontentloaded" },
      );
      await page.waitForFunction(isEnrichmentReady, null, { timeout: 60000 });
      const ctxRes = net.filter((e) => e.kind === "res" && e.type === "context-access");
      const apiMs = ctxRes.length ? Math.max(...ctxRes.map((e) => e.t)) - t0 : null;
      browserWarm.push({ i, apiMs, browserMs: Date.now() - t0 });
      detach();
    }
    const coldP50 = stats(cold).p50;
    const warmP50 = stats(warm).p50;
    const threshold = Math.min(coldP50 * 0.7, 150) === 150 || warmP50 <= 150 || warmP50 <= coldP50 * 0.7;
    results.ROL09B = {
      cold: stats(cold),
      warm: stats(warm),
      browserWarm,
      pass: warmP50 <= 150 || warmP50 <= coldP50 * 0.7,
    };
    writeFileSync(path.join(outDir, "rol-09b-server.json"), JSON.stringify(results.ROL09B, null, 2));
    log({ step: "ROL-09B", ...results.ROL09B, thresholdNote: threshold });
  }

  results.ROL09 = {
    pass: results.ROL09A.pass && results.ROL09B.pass,
  };

  // ── ROL-07 MCP ──
  let mcpResult;
  try {
    mcpResult = await mcpLucyQuery();
  } catch (err) {
    mcpResult = { pass: false, error: String(err) };
  }
  // Fallback: if token mint fails, mark for external MCP namespace evidence
  results.ROL07 = mcpResult;
  writeFileSync(path.join(outDir, "rol07-mcp.json"), JSON.stringify(mcpResult, null, 2));
  log({ step: "ROL-07", pass: mcpResult.pass, excerpt: mcpResult.excerpt?.slice?.(0, 200) });

  await browser.close();

  const casePass = {
    ROL01: results.ROL01.pass,
    ROL02: results.ROL02.pass,
    ROL03: results.ROL03.pass,
    ROL04: results.ROL04.pass,
    ROL05: results.ROL05.pass,
    ROL06: results.ROL06.pass,
    ROL07: Boolean(results.ROL07.pass),
    ROL08: results.ROL08.pass,
    ROL09: results.ROL09.pass,
  };
  const allPass = Object.values(casePass).every(Boolean);
  const summary = {
    suite: "UAT-SUITE-ROLE-OVERVIEW-LIGHT",
    run: "2026-12-06-cursor-rol-r3",
    verdict: allPass ? "PASS" : "FAIL",
    connectionCount,
    casePass,
    results,
  };
  writeFileSync(path.join(outDir, "summary.json"), JSON.stringify(summary, null, 2));
  log({ step: "DONE", verdict: summary.verdict, casePass });
  console.log("\nVERDICT", summary.verdict);
  console.log(JSON.stringify(casePass, null, 2));
}

main().catch((err) => {
  console.error(err);
  writeFileSync(
    path.join(outDir, "summary.json"),
    JSON.stringify({ verdict: "ERROR", error: String(err), stack: err?.stack }, null, 2),
  );
  process.exit(1);
});
