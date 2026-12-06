// Remaining UEPs after UEP-05 (reuse one login; no restart spam)
import { mkdirSync, writeFileSync, appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../../../../../../..");
const WEB = process.env.LUCY_WEBUI ?? "http://127.0.0.1:55176";
const ADMIN_ID = process.env.LUCY_ADMIN_ID ?? "xingchen";
const ADMIN_PASSWORD = process.env.LUCY_ADMIN_PASSWORD ?? "LucyDemo2026!";
const outDir = __dirname;
mkdirSync(outDir, { recursive: true });

const require = createRequire(path.join(ROOT, "webui/package.json"));
const { chromium } = require("@playwright/test");

const logPath = path.join(outDir, "observations-part2.jsonl");
const log = (o) => {
  appendFileSync(logPath, JSON.stringify({ ts: new Date().toISOString(), ...o }) + "\n");
  console.log(JSON.stringify(o).slice(0, 1000));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
    last = { status: res.status, json };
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

async function apiGet(pathname) {
  const t0 = Date.now();
  const res = await fetch(`${WEB}${pathname}`, { headers: { cookie: cookieHeader } });
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, ms: Date.now() - t0, bytes: buf.length, json: JSON.parse(buf.toString("utf8")) };
}

function isAccessPrimaryReady() {
  const h1 = document.querySelector("h1");
  if (!h1 || !String(h1.textContent || "").includes("使用概况")) return false;
  const tab = document.querySelector('[data-testid="governance-view-access"]');
  if (!tab || tab.getAttribute("aria-selected") !== "true") return false;
  const stats = document.querySelector('[data-testid="governance-stats-time"]');
  if (!stats || String(stats.textContent || "").includes("未知")) return false;
  if (document.querySelector('[data-testid="governance-stats-loading"]')) return false;
  const cards = [
    document.querySelector('[data-testid="metric-agent-asset"]'),
    document.querySelector('[data-testid="metric-token-asset"]'),
    document.querySelector('[data-testid="metric-table-asset"]'),
  ].filter(Boolean);
  return cards.some((el) => {
    const st = el.getAttribute("data-metric-state");
    return st == null || st === "partial";
  });
}

function isInterfacePrimaryReady() {
  const root = document.querySelector('[data-testid="governance-interface-usage"]');
  if (!root) return false;
  if (String(root.textContent || "").includes("正在统计界面使用")) return false;
  return !root.querySelector('[data-testid="governance-interface-loading"]');
}

async function waitPrimary(page, kind, timeoutMs = 30000) {
  const t0 = Date.now();
  await page.waitForFunction(kind === "interface" ? isInterfacePrimaryReady : isAccessPrimaryReady, null, {
    timeout: timeoutMs,
  });
  return Date.now() - t0;
}

async function main() {
  writeFileSync(logPath, "");
  const login = await loginApi();
  log({ step: "login", ...login });

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await context.addCookies(
    cookieHeader.split("; ").filter(Boolean).map((pair) => {
      const i = pair.indexOf("=");
      return { name: pair.slice(0, i), value: pair.slice(i + 1), domain: "127.0.0.1", path: "/", httpOnly: true };
    }),
  );
  const page = await context.newPage();

  // warm server cache once
  await apiGet("/api/admin/governance/overview?hours=168");
  await apiGet("/api/admin/governance/agents?hours=168&limit=10&projection=rank");
  await apiGet("/api/admin/governance/tokens?hours=168");

  // UEP-01
  {
    const t0 = Date.now();
    let net = 0;
    const onResp = (res) => {
      if (/\/api\/admin\/governance\/(overview|agents|tokens)/.test(res.url())) net = Math.max(net, Date.now() - t0);
    };
    page.on("response", onResp);
    await page.goto(`${WEB}/admin/usage`, { waitUntil: "domcontentloaded" });
    const browserMs = await waitPrimary(page, "access");
    page.off("response", onResp);
    await page.screenshot({ path: path.join(outDir, "uep01-access-ready.png") });
    log({ step: "UEP-01", browserMs, networkSettleMs: net, pass: browserMs > 0 });
  }

  // UEP-09 loading honesty under throttle
  {
    await page.goto(`${WEB}/admin/agents`, { waitUntil: "domcontentloaded" });
    const client = await page.context().newCDPSession(page);
    await client.send("Network.enable");
    await client.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 1200,
      downloadThroughput: 20 * 1024,
      uploadThroughput: 10 * 1024,
      connectionType: "cellular2g",
    });
    const probes = [];
    await page.goto(`${WEB}/admin/usage`, { waitUntil: "commit" });
    for (let i = 0; i < 50; i++) {
      await sleep(120);
      try {
        const snap = await page.evaluate(() => {
          const stats = document.querySelector('[data-testid="governance-stats-time"]');
          const loading = document.querySelector('[data-testid="governance-stats-loading"]');
          const body = document.body?.innerText || "";
          return {
            statsText: stats?.textContent ?? null,
            hasLoading: Boolean(loading),
            emptyClaim: /近\s*\d+\s*天暂无调用/.test(body),
            hasCards: Boolean(document.querySelector('[data-testid="metric-agent-asset"]')),
          };
        });
        probes.push(snap);
        if (snap.statsText && !String(snap.statsText).includes("未知") && !snap.hasLoading) break;
      } catch {
        /* navigation race */
      }
    }
    await waitPrimary(page, "access", 90000).catch(() => null);
    await client.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
    const unknown = probes.filter((p) => !p.statsText || String(p.statsText).includes("未知"));
    const uep09 = {
      step: "UEP-09",
      unknownN: unknown.length,
      loadingWhileUnknown: unknown.filter((p) => p.hasLoading).length,
      emptyWhileUnknownNoLoading: unknown.filter((p) => p.emptyClaim && !p.hasLoading).length,
      cardsWhileUnknown: unknown.filter((p) => p.hasCards).length,
      pass:
        unknown.length === 0 ||
        (unknown.some((p) => p.hasLoading) &&
          unknown.every((p) => !p.hasCards) &&
          !unknown.some((p) => p.emptyClaim && !p.hasLoading)),
      sample: unknown.slice(0, 3),
    };
    log(uep09);
    await page.screenshot({ path: path.join(outDir, "uep09-loading.png") });
  }

  // UEP-02 warm SPA（同窗侧栏点击）
  {
    await page.goto(`${WEB}/admin/usage`, { waitUntil: "networkidle" });
    await waitPrimary(page, "access");
    await page.locator('[data-testid="nav-link-admin-agents"]').click();
    await page.waitForURL(/\/admin\/agents/, { timeout: 15000 });
    await sleep(2200);
    const warmReqs = [];
    const onReq = (req) => {
      if (/\/api\/admin\/governance\/(overview|agents|tokens)/.test(req.url())) warmReqs.push(req.url());
    };
    page.on("request", onReq);
    const tw = Date.now();
    await page.locator('[data-testid="nav-link-admin-governance"]').click();
    await page.waitForURL(/\/admin\/usage/, { timeout: 15000 });
    const browserMs = await waitPrimary(page, "access");
    await sleep(500);
    page.off("request", onReq);
    const uep02 = {
      step: "UEP-02",
      method: "spa-sidebar-click",
      governanceReqs: warmReqs,
      browserMs,
      elapsed: Date.now() - tw,
      pass: warmReqs.length === 0 && browserMs <= 300,
    };
    log(uep02);
    writeFileSync(path.join(outDir, "uep02-network.json"), JSON.stringify(uep02, null, 2));
    await page.screenshot({ path: path.join(outDir, "uep02-warm.png"), fullPage: false });
  }

  // UEP-04 hard interface
  {
    const ifaceReqs = [];
    const onReq = (req) => ifaceReqs.push(req.url());
    page.on("request", onReq);
    const t0 = Date.now();
    let uiMs = null;
    const onRes = (res) => {
      if (res.url().includes("/ui-usage/overview")) uiMs = Date.now() - t0;
    };
    page.on("response", onRes);
    await page.goto(`${WEB}/admin/usage?view=interface`, { waitUntil: "domcontentloaded" });
    const browserMs = await waitPrimary(page, "interface");
    await sleep(400);
    page.off("request", onReq);
    page.off("response", onRes);
    const gov = ifaceReqs.filter((u) => /\/governance\/(overview|agents|tokens)/.test(u));
    const uep04 = {
      step: "UEP-04",
      browserMs,
      uiUsageMs: uiMs,
      govReqs: gov,
      pass: gov.length === 0 && (uiMs == null || uiMs <= 200),
    };
    log(uep04);
    writeFileSync(path.join(outDir, "uep04-network.json"), JSON.stringify(uep04, null, 2));
    await page.screenshot({ path: path.join(outDir, "uep04-interface.png") });
  }

  // UEP-06 tab switch
  {
    await page.goto(`${WEB}/admin/usage`, { waitUntil: "networkidle" });
    await waitPrimary(page, "access");
    const afterIface = [];
    const onReq1 = (req) => afterIface.push(req.url());
    page.on("request", onReq1);
    await page.locator('[data-testid="governance-view-interface"]').click();
    await waitPrimary(page, "interface");
    await sleep(400);
    page.off("request", onReq1);
    const afterAccess = [];
    const onReq2 = (req) => afterAccess.push(req.url());
    page.on("request", onReq2);
    await page.locator('[data-testid="governance-view-access"]').click();
    await waitPrimary(page, "access");
    await sleep(400);
    page.off("request", onReq2);
    const uep06 = {
      step: "UEP-06",
      afterIfaceAdmin: afterIface.filter((u) => /\/api\/admin\//.test(u)),
      afterAccessAdmin: afterAccess.filter((u) => /\/api\/admin\//.test(u)),
      pass:
        !afterIface.some((u) => /\/governance\/(overview|agents|tokens)/.test(u)) &&
        !afterAccess.some((u) => /ui-usage\/overview/.test(u)),
    };
    log(uep06);
    writeFileSync(path.join(outDir, "uep06-network.json"), JSON.stringify(uep06, null, 2));
  }

  // UEP-07 window order
  {
    await page.goto(`${WEB}/admin/usage`, { waitUntil: "networkidle" });
    await waitPrimary(page, "access");
    const step1 = [];
    const on1 = (req) => {
      if (/\/governance\//.test(req.url())) step1.push(req.url());
    };
    page.on("request", on1);
    await page.locator('[data-testid="governance-window-24h"]').click();
    await waitPrimary(page, "access");
    await sleep(400);
    page.off("request", on1);
    const step2 = [];
    const on2 = (req) => {
      if (/\/governance\//.test(req.url())) step2.push(req.url());
    };
    page.on("request", on2);
    await page.locator('[data-testid="governance-window-7d"]').click();
    await waitPrimary(page, "access");
    await sleep(400);
    page.off("request", on2);
    const uep07 = {
      step: "UEP-07",
      step1,
      step2,
      pass: step1.some((u) => /hours=24/.test(u)) && step2.length === 0,
    };
    log(uep07);
    writeFileSync(path.join(outDir, "uep07-network.json"), JSON.stringify(uep07, null, 2));
  }

  await browser.close();

  // UEP-08: concurrent after TTL wait (avoid restart rate-limit mess)
  log({ step: "UEP-08-wait-ttl", waitMs: 62000 });
  await sleep(62000);
  // ensure session still valid
  try {
    const me = await fetch(`${WEB}/api/auth/me`, { headers: { cookie: cookieHeader } });
    if (me.status !== 200) await loginApi();
  } catch {
    await loginApi();
  }
  const paths = [
    "/api/admin/governance/overview?hours=168",
    "/api/admin/governance/agents?hours=168&limit=10&projection=rank",
    "/api/admin/governance/tokens?hours=168",
  ];
  const group = async () => {
    const t0 = Date.now();
    const parts = await Promise.all(paths.map((p) => apiGet(p)));
    return { wall: Date.now() - t0, parts: parts.map((p) => ({ status: p.status, ms: p.ms, bytes: p.bytes })) };
  };
  const concurrent = await Promise.all([group(), group(), group(), group(), group()]);
  const health = [];
  for (let i = 0; i < 3; i++) {
    health.push((await fetch(`${WEB}/api/health`)).status);
    await sleep(150);
  }
  const st = spawnSync("docker", ["inspect", "--format", "{{.State.Health.Status}}", "compose-lucy-1"], {
    encoding: "utf8",
  });
  const uep08 = {
    step: "UEP-08",
    walls: concurrent.map((c) => c.wall),
    healthHttp: health,
    containerHealth: (st.stdout || "").trim(),
    pass: health.every((c) => c === 200) && (st.stdout || "").trim() === "healthy",
    note: "build≤1 covered by unit test governance-agents-rank-projection; here health+concurrent survival",
  };
  log(uep08);

  // UEP-10 full agents already in part1; nav + tabs already exercised; MCP separately
  log({ step: "part2-done" });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
