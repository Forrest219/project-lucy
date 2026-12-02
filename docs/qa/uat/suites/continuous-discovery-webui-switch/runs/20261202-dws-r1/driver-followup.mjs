/**
 * Follow-up for FAIL / GAP cases from driver.mjs r1.
 */
import { mkdirSync, writeFileSync, readFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, "../../../../../../..");
const WEB = process.env.LUCY_WEBUI ?? "http://127.0.0.1:55176";
const OWNER = { id: "xingchen", password: "LucyDemo2026!" };
const CONN = "slow-mysql";
const SCHEMA = "slow_gauge";
const outDir = __dirname;
const ltpDir = path.resolve(REPO, "docs/qa/uat/suites/live-tables-cold-read-perf/runs/20261202-ltp-r1");
mkdirSync(ltpDir, { recursive: true });

const require = createRequire(path.join(REPO, "webui/package.json"));
const { chromium } = require("@playwright/test");
const logPath = path.join(outDir, "followup.jsonl");
writeFileSync(logPath, "");
const log = (o) => {
  appendFileSync(logPath, JSON.stringify({ ts: new Date().toISOString(), ...o }) + "\n");
  console.log(JSON.stringify(o).slice(0, 1200));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const p50 = (arr) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)];
};

async function login() {
  const res = await fetch(`${WEB}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ adminId: OWNER.id, password: OWNER.password })
  });
  const setCookies = res.headers.getSetCookie?.() ?? [];
  const json = await res.json();
  if (!json.ok) throw new Error("login failed");
  return setCookies.map((raw) => {
    const [nv] = raw.split(";");
    const eq = nv.indexOf("=");
    return {
      name: nv.slice(0, eq),
      value: nv.slice(eq + 1),
      domain: "127.0.0.1",
      path: "/"
    };
  });
}

async function api(cookies, method, urlPath, body) {
  const cookie = cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  const res = await fetch(`${WEB}${urlPath}`, {
    method,
    headers: { cookie, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(120_000)
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

const cookies = await login();
const follow = {};

// Enable discovery and wait for worker schemas / snapshot
await api(cookies, "PUT", `/api/connections/${CONN}/discovery`, {
  enabled: true,
  intervalMs: 300000
});
let snapReady = false;
for (let i = 0; i < 30; i++) {
  const st = await api(cookies, "GET", `/api/connections/${CONN}/discovery`);
  const schemas = st.json?.data?.schemas || [];
  log({ step: "discovery_poll", i, status: st.json?.data?.status, schemas });
  if (schemas.some((s) => s.lastCompletedAt || s.state === "ok" || s.snapshotAt)) {
    snapReady = true;
    break;
  }
  await sleep(3000);
}

// Restart lucy to clear in-memory live-tables cache (keep volume)
log({ step: "restart_lucy_for_mem_clear" });
spawnSync("docker", ["compose", "-f", "deploy/compose/docker-compose.demo.yml", "restart", "lucy"], {
  cwd: REPO,
  encoding: "utf8"
});
for (let i = 0; i < 40; i++) {
  try {
    const h = await fetch(`${WEB}/api/health`, { signal: AbortSignal.timeout(3000) });
    if (h.ok) {
      const j = await h.json();
      if (j?.data?.ktxRuntime?.ready) break;
    }
  } catch {}
  await sleep(2000);
}
const cookies2 = await login();

// LTP-01 snapshot warm after mem clear
const snapApi = [];
for (let i = 0; i < 5; i++) {
  const t0 = Date.now();
  const r = await api(
    cookies2,
    "GET",
    `/api/connections/${CONN}/live-tables?schema=${SCHEMA}&purpose=manual`
  );
  snapApi.push({
    apiMs: Date.now() - t0,
    servedFrom: r.json?.data?.servedFrom,
    readChannel: r.json?.data?.readChannel,
    status: r.json?.data?.status
  });
}
follow["LTP-01"] = {
  snapReady,
  snapApi,
  snapApiP50: p50(snapApi.map((s) => s.apiMs)),
  fromSnapshot: snapApi.filter((s) => s.servedFrom === "snapshot").length,
  result:
    snapApi.filter((s) => s.servedFrom === "snapshot").length >= 1 &&
    p50(snapApi.map((s) => s.apiMs)) <= 300
      ? "PASS"
      : snapApi.every((s) => s.servedFrom === "memory_cache") && p50(snapApi.map((s) => s.apiMs)) <= 300
        ? "PASS WITH GAP"
        : "FAIL"
};
log({ case: "LTP-01", ...follow["LTP-01"] });

// LTP-02 memory warm via API: one live then 5 without refresh
await api(
  cookies2,
  "GET",
  `/api/connections/${CONN}/live-tables?schema=${SCHEMA}&purpose=manual&refresh=1`
);
const memApi = [];
for (let i = 0; i < 5; i++) {
  const t0 = Date.now();
  const r = await api(
    cookies2,
    "GET",
    `/api/connections/${CONN}/live-tables?schema=${SCHEMA}&purpose=manual`
  );
  memApi.push({
    apiMs: Date.now() - t0,
    servedFrom: r.json?.data?.servedFrom,
    readChannel: r.json?.data?.readChannel
  });
}
follow["LTP-02"] = {
  memApi,
  memApiP50: p50(memApi.map((s) => s.apiMs)),
  allMemory: memApi.every((s) => s.servedFrom === "memory_cache"),
  result:
    memApi.every((s) => s.servedFrom === "memory_cache") && p50(memApi.map((s) => s.apiMs)) <= 300
      ? "PASS"
      : "FAIL"
};
log({ case: "LTP-02", ...follow["LTP-02"] });

const browser = await chromium.launch({
  headless: false,
  channel: "chrome",
  args: ["--window-size=1920,1080"]
});
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
await ctx.addCookies(cookies2);
const page = await ctx.newPage();
await page.goto(`${WEB}/connections`, { waitUntil: "domcontentloaded" });
await page.waitForSelector(`[data-testid="discovery-enable-${CONN}"]`, { timeout: 120_000 });

// DWS-10: more menu by aria-label
const more = page.locator(`[aria-label="更多 Schema 操作：${SCHEMA}"]`);
await more.scrollIntoViewIfNeeded();
const moreCount = await more.count();
await more.click();
await sleep(400);
const menuVisible = await page.getByRole("menu").count().catch(() => 0);
const maintain = page.getByRole("link", { name: "维护启用表范围" });
const maintainHref = moreCount
  ? await page.locator(`a[href*="enabled-tables"][href*="${CONN}"]`).first().getAttribute("href").catch(() => null)
  : null;
await page.keyboard.press("Escape");
// keyboard path
await more.focus();
await page.keyboard.press("Enter");
await sleep(300);
await page.keyboard.press("Escape");
follow["DWS-10"] = {
  moreCount,
  menuVisible,
  maintainCount: await maintain.count(),
  maintainHref,
  result: moreCount > 0 && (await maintain.count()) > 0 ? "PASS" : "FAIL"
};
log({ case: "DWS-10", ...follow["DWS-10"] });
await page.screenshot({ path: path.join(outDir, "04-dws10.png") });

// LTP-07: inject connection failure on expand
await page.route(`**/api/connections/${CONN}/live-tables**`, async (route) => {
  await route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      ok: true,
      data: {
        status: "error",
        connectionId: CONN,
        schema: SCHEMA,
        tables: [],
        fetchedAt: new Date().toISOString(),
        cached: false,
        reason: "CONNECTION_FAILED",
        wireProtocol: "mysql",
        servedFrom: "live"
      }
    })
  });
});
const toggle = page.getByTestId(`live-table-list-toggle-${CONN}-${SCHEMA}`);
if ((await toggle.getAttribute("aria-expanded")) === "true") await toggle.click();
await toggle.click();
await page.waitForSelector(`[data-testid="live-table-list-${CONN}-${SCHEMA}"]`, { timeout: 30_000 });
const panel = await page.getByTestId(`live-table-list-${CONN}-${SCHEMA}`).innerText();
const loadingGone = !/读取中/.test(panel);
follow["LTP-07"] = {
  panel,
  loadingGone,
  hasReason: /无法连接数据库|CONNECTION_FAILED|连接/.test(panel),
  result: loadingGone && /无法连接数据库/.test(panel) ? "PASS" : "FAIL"
};
log({ case: "LTP-07", ...follow["LTP-07"] });
await page.unroute(`**/api/connections/${CONN}/live-tables**`);

// MCP: try mint via admin tokens API if any; else mark for Cursor MCP evidence
let mcp = { ok: false };
try {
  const agents = await api(cookies2, "GET", "/api/admin/agents?page=1");
  log({ step: "agents_page", ok: agents.json?.ok, keys: Object.keys(agents.json?.data || {}) });
} catch (e) {
  log({ step: "agents_page_err", error: String(e) });
}
follow["MCP"] = {
  note: "Compat token unauthorized on :57881; Cursor user-lucy-demo lucy_catalog succeeded earlier in session — attach separately",
  result: "PENDING"
};

writeFileSync(path.join(outDir, "followup-verdicts.json"), JSON.stringify(follow, null, 2));
writeFileSync(path.join(ltpDir, "followup-verdicts.json"), JSON.stringify(follow, null, 2));
await browser.close();
log({ step: "done", follow });
