/**
 * REQ-0167 UAT-SUITE-DISCOVERY-WEBUI-SWITCH — DWS-12 显式 0 计数补证 r4。
 *
 * 隔离栈 lucy-uat-dws0167（lean + required 鉴权），夹具：
 *   SQLite 连接 empty-sqlite-r4 → /data/lucy/db/empty-catalog-r4.sqlite
 *   （真实已初始化空 SQLite 库，0 用户表；live-schemas 显式返回 tableCount=0）。
 *
 * 用法（repo 根目录）：
 *   node docs/qa/uat/suites/continuous-discovery-webui-switch/runs/2026-12-07-kscc-dws-r4-artifacts/driver-r4.mjs
 */
import { mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, "../../../../../../..");
const WEB = process.env.LUCY_WEBUI ?? "http://127.0.0.1:55216";
const OWNER = {
  id: process.env.LUCY_ADMIN_ID ?? "uat-r4-owner",
  password: process.env.LUCY_ADMIN_PASSWORD ?? "LucyR4Owner2026!"
};
const CONN = process.env.UAT_CONN ?? "empty-sqlite-r4";
const SCHEMA = "main";
const outDir = __dirname;
mkdirSync(outDir, { recursive: true });

if (!REPO.endsWith("project-lucy")) throw new Error(`REPO path looks wrong: ${REPO}`);
const require = createRequire(path.join(REPO, "webui/package.json"));
const { chromium } = require("@playwright/test");

const logPath = path.join(outDir, "observations.jsonl");
writeFileSync(logPath, "");
const log = (o) => {
  const row = { ts: new Date().toISOString(), ...o };
  appendFileSync(logPath, JSON.stringify(row) + "\n");
  console.log(JSON.stringify(row).slice(0, 1600));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const verdicts = { dws12: {} };

function attachNet(page, label = "main") {
  const hits = [];
  const idx = (u) => `${label}:${hits.length}`;
  page.on("request", (req) => {
    const u = req.url();
    if (!u.includes("/api/")) return;
    hits.push({
      id: idx(u),
      t: Date.now(),
      method: req.method(),
      url: u.replace(WEB, ""),
      postData: req.postData() ?? null
    });
  });
  page.on("response", async (res) => {
    const u = res.url();
    if (!u.includes("/api/")) return;
    const req = res.request();
    const rel = u.replace(WEB, "");
    const row =
      hits.find((h) => h.url === rel && h.method === req.method() && h.status === undefined) ??
      null;
    let timing = {};
    try {
      timing = req.timing?.() ?? {};
    } catch {}
    const apiMs =
      timing.responseEnd !== undefined &&
      timing.responseEnd !== -1 &&
      timing.requestStart !== undefined &&
      timing.requestStart !== -1
        ? Math.round(timing.responseEnd - timing.requestStart)
        : null;
    let body = null;
    try {
      if (rel.includes("live-schemas") || rel.includes("live-tables")) body = await res.json();
    } catch {}
    if (row) {
      row.status = res.status();
      row.apiMs = apiMs;
      row.body = body;
    } else {
      hits.push({
        id: idx(rel),
        t: Date.now(),
        method: req.method(),
        url: rel,
        status: res.status(),
        apiMs,
        body,
        postData: null
      });
    }
  });
  return hits;
}

async function loginApi() {
  const res = await fetch(`${WEB}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", Origin: WEB },
    body: JSON.stringify({ adminId: OWNER.id, password: OWNER.password }),
    signal: AbortSignal.timeout(20_000)
  });
  const setCookies = res.headers.getSetCookie?.() ?? [];
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json?.ok) throw new Error(`login failed ${res.status}`);
  const cookies = setCookies.map((raw) => {
    const [nv, ...rest] = raw.split(";");
    const eq = nv.indexOf("=");
    const attrs = Object.fromEntries(
      rest.map((p) => {
        const s = p.trim();
        const i = s.indexOf("=");
        return i < 0 ? [s.toLowerCase(), true] : [s.slice(0, i).toLowerCase(), s.slice(i + 1)];
      })
    );
    return {
      name: nv.slice(0, eq),
      value: nv.slice(eq + 1),
      domain: "127.0.0.1",
      path: attrs.path || "/",
      httpOnly: Boolean(attrs.httponly),
      secure: Boolean(attrs.secure),
      sameSite: "Lax"
    };
  });
  return { me: json.data.me, cookies };
}

async function waitConnectionsReady(page, timeoutMs = 120_000) {
  const start = Date.now();
  await page.goto(`${WEB}/connections`, { waitUntil: "domcontentloaded", timeout: timeoutMs });
  await page.waitForFunction(
    (connId) => {
      const toggle = document.querySelector(
        `[data-testid="live-table-list-toggle-${connId}-main"]`
      );
      if (toggle) return true;
      const err = document.querySelectorAll('[data-testid^="discovery-config-error-"]').length;
      const text = document.body?.innerText || "";
      return err > 0 || text.includes("连接概览");
    },
    CONN,
    { timeout: timeoutMs }
  );
  return Date.now() - start;
}

/** 等待展开面板进入终态（非「读取中」），返回 listReady 耗时。 */
async function listReadyTiming(page, toggleTestId, timeoutMs = 120_000) {
  const toggle = page.getByTestId(toggleTestId);
  await toggle.scrollIntoViewIfNeeded();
  const t0 = Date.now();
  await toggle.click();
  await page.waitForFunction(
    (id) => {
      const btn = document.querySelector(`[data-testid="${id}"]`);
      if (!btn || btn.getAttribute("aria-expanded") !== "true") return false;
      const listId = id.replace("live-table-list-toggle-", "live-table-list-");
      const panel = document.querySelector(`[data-testid="${listId}"]`);
      if (!panel) return false;
      const text = panel.innerText || "";
      if (/读取中/.test(text)) return false;
      return text.trim().length > 0;
    },
    toggleTestId,
    { timeout: timeoutMs }
  );
  return Date.now() - t0;
}

const browser = await chromium.launch({
  headless: false,
  channel: "chrome",
  args: ["--window-size=1920,1080"]
});

try {
  const ownerLogin = await loginApi();
  log({ step: "owner_login", role: ownerLogin.me.role });

  // ── Phase A: 首屏网络行为（无手动 live-tables）─────────────────
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await ctx.addCookies(ownerLogin.cookies);
  const page = await ctx.newPage();
  const hits = attachNet(page, "A");

  const navMs = await waitConnectionsReady(page);
  await sleep(1500); // 允许首屏并发查询 settle
  const firstPaintHits = hits.filter((h) => h.url.includes(CONN));
  const firstPaintLiveTables = firstPaintHits.filter((h) => h.url.includes("/live-tables"));
  const firstPaintWrite = firstPaintHits.filter((h) =>
    ["POST", "PUT", "PATCH", "DELETE"].includes(h.method)
  );
  log({
    step: "first_paint",
    navMs,
    connHits: firstPaintHits.map((h) => ({ method: h.method, url: h.url, status: h.status }))
  });
  const liveSchemasHit = firstPaintHits.find((h) => h.url.includes("/live-schemas"));
  await page.screenshot({ path: path.join(outDir, "01-first-paint.png") });

  const toggleId = `live-table-list-toggle-${CONN}-${SCHEMA}`;
  const toggle = page.getByTestId(toggleId);
  const buttonText = (await toggle.innerText()).trim();
  const ariaBefore = await toggle.getAttribute("aria-expanded");
  const dataState = await toggle.getAttribute("data-state");
  log({ step: "count_button", buttonText, ariaBefore, dataState });

  // ── Phase B: 键盘展开（Enter）→ 空清单 listReady ───────────────
  const netB = hits.length;
  const t0 = Date.now();
  await toggle.focus();
  await page.keyboard.press("Enter");
  const keyboardExpanded = (await page.waitForFunction(
    (id) => document.querySelector(`[data-testid="${id}"]`)?.getAttribute("aria-expanded") === "true",
    toggleId,
    { timeout: 30_000 }
  ))
    ? true
    : false;
  await page.waitForFunction(
    (id) => {
      const panel = document.querySelector(`[data-testid="${id.replace("live-table-list-toggle-", "live-table-list-")}"]`);
      if (!panel) return false;
      const text = panel.innerText || "";
      return !/读取中/.test(text) && text.trim().length > 0;
    },
    toggleId,
    { timeout: 120_000 }
  );
  const keyboardListReadyMs = Date.now() - t0;
  const panelText = (await page.getByTestId(`live-table-list-${CONN}-${SCHEMA}`).innerText()).trim();
  await page.screenshot({ path: path.join(outDir, "02-empty-list-keyboard-expanded.png") });

  // 键盘收起
  await toggle.focus();
  await page.keyboard.press("Enter");
  const keyboardCollapsed = (await page.waitForFunction(
    (id) => document.querySelector(`[data-testid="${id}"]`)?.getAttribute("aria-expanded") === "false",
    toggleId,
    { timeout: 30_000 }
  ))
    ? true
    : false;
  const buttonAfterCollapse = (await toggle.innerText()).trim();
  await page.screenshot({ path: path.join(outDir, "03-collapsed.png") });

  const keyboardHits = hits
    .slice(netB)
    .filter((h) => h.url.includes(CONN))
    .map((h) => ({ method: h.method, url: h.url, status: h.status, apiMs: h.apiMs }));
  const keyboardWrites = keyboardHits.filter((h) =>
    ["POST", "PUT", "PATCH", "DELETE"].includes(h.method)
  );
  log({
    step: "keyboard_roundtrip",
    keyboardExpanded,
    keyboardCollapsed,
    keyboardListReadyMs,
    panelText,
    buttonAfterCollapse,
    keyboardHits,
    keyboardWrites: keyboardWrites.length
  });

  // ── Phase C: 鼠标展开（缓存内再展开）→ 不应发新请求 ────────────
  const netC = hits.length;
  const mouseListReadyMs = await listReadyTiming(page, toggleId);
  const mouseHits = hits
    .slice(netC)
    .filter((h) => h.url.includes(CONN))
    .map((h) => ({ method: h.method, url: h.url, status: h.status }));
  log({ step: "mouse_reexpand_cached", mouseListReadyMs, mouseHits });
  const buttonWhileExpanded = (await toggle.innerText()).trim();

  // ── Phase D: 绕过浏览器缓存（新 context + 硬加载）→ 展开按需发手动请求 ──
  const ctx2 = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await ctx2.addCookies(ownerLogin.cookies);
  const page2 = await ctx2.newPage();
  const hits2 = attachNet(page2, "D");
  const nav2Ms = await waitConnectionsReady(page2);
  await sleep(1500);
  const fp2 = hits2.filter((h) => h.url.includes(CONN));
  const fp2LiveTables = fp2.filter((h) => h.url.includes("/live-tables"));
  const netD = hits2.length;
  const tD = Date.now();
  const toggle2 = page2.getByTestId(toggleId);
  await toggle2.focus();
  await page2.keyboard.press("Enter");
  await page2.waitForFunction(
    (id) => {
      const panel = document.querySelector(`[data-testid="${id.replace("live-table-list-toggle-", "live-table-list-")}"]`);
      if (!panel) return false;
      const text = panel.innerText || "";
      return !/读取中/.test(text) && text.trim().length > 0;
    },
    toggleId,
    { timeout: 120_000 }
  );
  const freshListReadyMs = Date.now() - tD;
  await page2.screenshot({ path: path.join(outDir, "04-fresh-context-expanded.png") });
  const dHits = hits2
    .slice(netD)
    .filter((h) => h.url.includes(CONN))
    .map((h) => ({
      method: h.method,
      url: h.url,
      status: h.status,
      apiMs: h.apiMs,
      latencyMs: h.body?.data?.latencyMs ?? null,
      tablesLen: Array.isArray(h.body?.data?.tables) ? h.body.data.tables.length : null
    }));
  const manualHits = dHits.filter((h) => h.url.includes("/live-tables"));
  const dWrites = dHits.filter((h) => ["POST", "PUT", "PATCH", "DELETE"].includes(h.method));
  log({
    step: "fresh_context_expand",
    nav2Ms,
    firstPaintLiveTables_fp2: fp2LiveTables.length,
    freshListReadyMs,
    dHits,
    manualLiveTables: manualHits.length,
    dWrites: dWrites.length
  });
  await ctx2.close();

  // ── Phase E: 独立 curl 实测上游 API 耗时（3 次，取 p50）────────
  const curlSamples = [];
  for (let i = 0; i < 3; i++) {
    const t = Date.now();
    const res = await fetch(
      `${WEB}/api/connections/${CONN}/live-tables?schema=${SCHEMA}&purpose=manual&refresh=1`,
      { headers: { cookie: ownerLogin.cookies.map((c) => `${c.name}=${c.value}`).join("; ") } }
    );
    const j = await res.json();
    curlSamples.push({ wallMs: Date.now() - t, latencyMs: j?.data?.latencyMs ?? null, tablesLen: j?.data?.tables?.length ?? null });
    await sleep(300);
  }
  const p50 = (arr) => {
    if (!arr.length) return null;
    const s = [...arr].sort((a, b) => a - b);
    return s[Math.floor((s.length - 1) / 2)];
  };
  log({ step: "curl_upstream", curlSamples, wallP50: p50(curlSamples.map((s) => s.wallMs)) });

  // ── 判定 ───────────────────────────────────────────────────────
  const d = {
    explicitZeroButton:
      buttonText === "0 张表" && dataState === "ok" && ariaBefore === "false",
    keyboardExpandCollapse: keyboardExpanded && keyboardCollapsed,
    emptyListText: panelText.includes("库内表清单为空"),
    keyboardListReadyMs,
    mouseListReadyMs,
    freshListReadyMs,
    buttonCountKeptWhileExpanded: buttonWhileExpanded === "0 张表",
    buttonCountKeptAfterCollapse: buttonAfterCollapse === "0 张表",
    firstPaintNoManualLiveTables: firstPaintLiveTables.length === 0 && fp2LiveTables.length === 0,
    // /test 是连接概览页自身发起的只读连通性探测（POST 语义、无配置写入），
    // 不属于清单写入；写入判定排除它并原样记录在 firstPaintProbeWrites。
    firstPaintProbeWrites: firstPaintWrite
      .filter((h) => !h.url.includes("/test"))
      .map((h) => `${h.method} ${h.url}`),
    firstPaintWritesAll: firstPaintWrite.map((h) => `${h.method} ${h.url}`),
    freshExpandManualRequestFired: manualHits.length === 1,
    noWriteRequestsDuringListInteraction:
      keyboardWrites.length === 0 && dWrites.length === 0,
    firstPaintHits: firstPaintHits.map((h) => `${h.method} ${h.url} -> ${h.status}`),
    keyboardHits,
    mouseHits,
    freshHits: dHits,
    curlSamples,
    browserVsApi: {
      keyboardListReadyMs,
      browserApiMsKeyboard: keyboardHits.find((h) => h.url.includes("/live-tables"))?.apiMs ?? null,
      browserApiMsFresh: manualHits[0]?.apiMs ?? null,
      upstreamLatencyMsFresh: manualHits[0]?.latencyMs ?? null,
      curlWallP50: p50(curlSamples.map((s) => s.wallMs)),
      curlLatencyP50: p50(curlSamples.map((s) => s.latencyMs))
    }
  };
  const pass =
    d.explicitZeroButton &&
    d.keyboardExpandCollapse &&
    d.emptyListText &&
    d.buttonCountKeptWhileExpanded &&
    d.buttonCountKeptAfterCollapse &&
    d.firstPaintNoManualLiveTables &&
    d.firstPaintProbeWrites.length === 0 &&
    d.freshExpandManualRequestFired &&
    d.noWriteRequestsDuringListInteraction;
  verdicts.dws12 = { result: pass ? "PASS" : "FAIL", ...d };
  log({ step: "verdict", result: verdicts.dws12.result });

  writeFileSync(path.join(outDir, "verdicts.json"), JSON.stringify(verdicts, null, 2));
  writeFileSync(
    path.join(outDir, "network-capture.json"),
    JSON.stringify({ phaseA: hits, phaseD: hits2 }, null, 2)
  );
} catch (err) {
  log({ step: "fatal", error: String(err?.stack || err) });
  writeFileSync(
    path.join(outDir, "verdicts.json"),
    JSON.stringify({ fatal: String(err), verdicts }, null, 2)
  );
  process.exitCode = 1;
} finally {
  await browser.close();
}
