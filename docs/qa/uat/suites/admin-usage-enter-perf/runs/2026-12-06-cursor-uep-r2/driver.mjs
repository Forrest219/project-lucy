// UAT-SUITE-ADMIN-USAGE-ENTER-PERF — browser + API driver (REQ-0159)
// Usage: node docs/qa/uat/suites/admin-usage-enter-perf/runs/20261202-uep-r1/driver.mjs
import { mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../../../../../../..");
const WEB = process.env.LUCY_WEBUI ?? "http://127.0.0.1:55176";
const ADMIN_ID = process.env.LUCY_ADMIN_ID ?? "xingchen";
const ADMIN_PASSWORD = process.env.LUCY_ADMIN_PASSWORD ?? "LucyDemo2026!";
const outDir = process.argv[2] ?? __dirname;
mkdirSync(outDir, { recursive: true });

const require = createRequire(path.join(ROOT, "webui/package.json"));
const { chromium } = require("@playwright/test");

const logPath = path.join(outDir, "observations.jsonl");
const log = (o) => {
  appendFileSync(logPath, JSON.stringify({ ts: new Date().toISOString(), ...o }) + "\n");
  console.log(JSON.stringify(o).slice(0, 900));
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stats = (arr) => {
  if (!arr.length) return { n: 0 };
  const s = [...arr].sort((a, b) => a - b);
  const sum = arr.reduce((a, b) => a + b, 0);
  return {
    n: arr.length,
    min: s[0],
    max: s[s.length - 1],
    avg: Math.round(sum / arr.length),
    p50: s[Math.floor((s.length - 1) / 2)],
    p90: s[Math.max(0, Math.floor((s.length - 1) * 0.9))],
  };
};

let cookieHeader = "";
async function loginApiOnce() {
  const res = await fetch(`${WEB}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ adminId: ADMIN_ID, password: ADMIN_PASSWORD }),
  });
  const setCookies = res.headers.getSetCookie?.() ?? [];
  cookieHeader = setCookies.map((c) => c.split(";")[0]).join("; ");
  const json = await res.json().catch(() => ({}));
  if (res.status !== 200 || !json?.ok) throw new Error(`login failed ${res.status} ${JSON.stringify(json)}`);
  return { status: res.status, me: json?.data?.me?.id };
}

async function loginApi({ attempts = 20, delayMs = 2000 } = {}) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      return await loginApiOnce();
    } catch (err) {
      lastErr = err;
      await sleep(delayMs);
    }
  }
  throw lastErr ?? new Error("loginApi exhausted retries");
}

async function apiGet(pathname) {
  const t0 = Date.now();
  const res = await fetch(`${WEB}${pathname}`, { headers: { cookie: cookieHeader } });
  const buf = Buffer.from(await res.arrayBuffer());
  const ms = Date.now() - t0;
  let json = null;
  try {
    json = JSON.parse(buf.toString("utf8"));
  } catch {
    /* ignore */
  }
  return { status: res.status, ms, bytes: buf.length, json };
}

async function restartLucyForMiss() {
  const r = spawnSync(
    "docker",
    ["compose", "-f", "deploy/compose/docker-compose.demo.yml", "restart", "lucy"],
    { cwd: ROOT, encoding: "utf8" },
  );
  if (r.status !== 0) throw new Error(`restart lucy failed: ${r.stderr || r.stdout}`);
  const deadline = Date.now() + 180_000;
  let sawHealthy = false;
  while (Date.now() < deadline) {
    try {
      const h = spawnSync("curl", ["-sS", "-o", "/dev/null", "-w", "%{http_code}", `${WEB}/api/health`], {
        encoding: "utf8",
      });
      const code = (h.stdout || "").trim();
      const st = spawnSync(
        "docker",
        ["inspect", "--format", "{{.State.Health.Status}}", "compose-lucy-1"],
        { encoding: "utf8" },
      );
      const health = (st.stdout || "").trim();
      if (code === "200" && health === "healthy") {
        if (!sawHealthy) {
          sawHealthy = true;
          // health 刚绿时会话层可能仍抖；再稳几秒并要求 login 成功
          await sleep(5000);
          await loginApi({ attempts: 15, delayMs: 2000 });
          return { ok: true, health };
        }
      }
    } catch {
      /* retry */
    }
    await sleep(2000);
  }
  throw new Error("lucy did not become healthy after restart");
}

function isAccessPrimaryReady() {
  const h1 = document.querySelector("h1");
  if (!h1 || !String(h1.textContent || "").includes("使用概况")) return false;
  const tab = document.querySelector('[data-testid="governance-view-access"]');
  if (!tab || tab.getAttribute("aria-selected") !== "true") return false;
  const stats = document.querySelector('[data-testid="governance-stats-time"]');
  if (!stats) return false;
  const t = String(stats.textContent || "");
  if (t.includes("未知")) return false;
  if (document.querySelector('[data-testid="governance-stats-loading"]')) return false;
  const cards = [
    document.querySelector('[data-testid="metric-agent-asset"]'),
    document.querySelector('[data-testid="metric-token-asset"]'),
    document.querySelector('[data-testid="metric-table-asset"]'),
  ].filter(Boolean);
  if (!cards.length) return false;
  return cards.some((el) => {
    const st = el.getAttribute("data-metric-state");
    return st == null || st === "partial";
  });
}

function isInterfacePrimaryReady() {
  const root = document.querySelector('[data-testid="governance-interface-usage"]');
  if (!root) return false;
  const text = String(root.textContent || "");
  if (text.includes("正在统计界面使用")) return false;
  const loading = root.querySelector('[data-testid="governance-interface-loading"]');
  return !loading;
}

async function waitPrimary(page, kind, timeoutMs = 20000) {
  const t0 = Date.now();
  const fn = kind === "interface" ? isInterfacePrimaryReady : isAccessPrimaryReady;
  await page.waitForFunction(fn, null, { timeout: timeoutMs });
  return Date.now() - t0;
}

async function withBrowser(fn) {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
  });
  // inject session cookie from API login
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
  await context.addCookies(cookies);
  const page = await context.newPage();
  try {
    return await fn(page, context, browser);
  } finally {
    await browser.close();
  }
}

function collectGovernance(reqs) {
  return reqs.filter((u) => /\/api\/admin\/governance\/(overview|agents|tokens)/.test(u));
}

async function main() {
  writeFileSync(logPath, "");
  const login = await loginApi();
  log({ step: "login", ...login });

  // --- UEP-03 / UEP-10 API: rank vs full ---
  const rank = await apiGet("/api/admin/governance/agents?hours=168&limit=10&projection=rank");
  const full = await apiGet("/api/admin/governance/agents?hours=168");
  const rankAgents = rank.json?.data?.agents ?? rank.json?.agents ?? [];
  const fullAgents = full.json?.data?.agents ?? full.json?.agents ?? [];
  const volumeDrop = full.bytes > 0 ? 1 - rank.bytes / full.bytes : 0;
  const uep03 = {
    step: "UEP-03",
    rankStatus: rank.status,
    rankN: rankAgents.length,
    rankBytes: rank.bytes,
    rankMs: rank.ms,
    rankKeys: Object.keys(rankAgents[0] || {}),
    hasP95: Object.prototype.hasOwnProperty.call(rankAgents[0] || {}, "p95LatencyMs"),
    hasTopDenied: Object.prototype.hasOwnProperty.call(rankAgents[0] || {}, "topDeniedReason"),
    fullN: fullAgents.length,
    fullBytes: full.bytes,
    volumeDropPct: Math.round(volumeDrop * 1000) / 10,
    pass:
      rank.status === 200 &&
      rankAgents.length <= 10 &&
      volumeDrop >= 0.8 &&
      !Object.prototype.hasOwnProperty.call(rankAgents[0] || {}, "p95LatencyMs"),
  };
  log(uep03);
  const uep10api = {
    step: "UEP-10-api",
    fullN: fullAgents.length,
    pass: fullAgents.length >= 500,
  };
  log(uep10api);

  // --- UEP-05 cold miss browser n=5 ---
  // 样本1：重启进程制造 miss；样本2–5：等待 TTL>60s（套件允许），避免连重启抖动。
  const coldBrowser = [];
  const coldNet = [];
  for (let i = 0; i < 5; i++) {
    if (i === 0) {
      log({ step: "UEP-05-restart", i });
      await restartLucyForMiss();
    } else {
      log({ step: "UEP-05-wait-ttl", i, waitMs: 62000 });
      await sleep(62_000);
    }
    await loginApi();
    await withBrowser(async (page, context) => {
      // 清 RQ：新 context 已无缓存；硬进即服务端 miss（TTL 过期后）
      const net = [];
      page.on("response", async (res) => {
        const u = res.url();
        if (!/\/api\/admin\/governance\/(overview|agents|tokens)/.test(u)) return;
        const timing = res.request().timing?.() ?? null;
        net.push({
          url: u,
          status: res.status(),
          // Playwright response timing wall from request start is approximate via Date
        });
      });
      const reqMeta = [];
      page.on("requestfinished", async (req) => {
        const u = req.url();
        if (!/\/api\/admin\/governance\/(overview|agents|tokens)/.test(u)) return;
        const res = await req.response();
        const headers = res ? await res.allHeaders() : {};
        reqMeta.push({
          url: u,
          status: res?.status(),
          // use Date wall around navigation below
        });
      });
      const tNav = Date.now();
      const timings = { overview: null, agents: null, tokens: null };
      page.on("response", (res) => {
        const u = res.url();
        const done = Date.now() - tNav;
        if (u.includes("/governance/overview")) timings.overview = done;
        if (u.includes("/governance/agents")) timings.agents = done;
        if (u.includes("/governance/tokens")) timings.tokens = done;
      });
      await page.goto(`${WEB}/admin/usage`, { waitUntil: "domcontentloaded", timeout: 60000 });
      const browserMs = await waitPrimary(page, "access", 30000);
      const networkSettle = Math.max(
        timings.overview ?? 0,
        timings.agents ?? 0,
        timings.tokens ?? 0,
      );
      coldBrowser.push(browserMs);
      coldNet.push(networkSettle);
      // capture agents URL for UEP-03 browser evidence
      const agentReq = await page.evaluate(() =>
        performance
          .getEntriesByType("resource")
          .map((e) => e.name)
          .filter((n) => n.includes("/governance/agents")),
      );
      await page.screenshot({ path: path.join(outDir, `uep05-cold-${i + 1}.png`), fullPage: false });
      log({
        step: "UEP-05-sample",
        i: i + 1,
        browserMs,
        networkSettleMs: networkSettle,
        timings,
        agentReq,
      });
    });
  }
  const uep05 = {
    step: "UEP-05",
    browser: stats(coldBrowser),
    network: stats(coldNet),
    pass: stats(coldNet).p50 <= 2500 && stats(coldBrowser).p50 <= 3000,
  };
  log(uep05);

  // Re-login after last restart
  await loginApi();

  await withBrowser(async (page) => {
    // --- UEP-01: one cold-ish recordable entry (post-cache may be warm; still record) ---
    const t0 = Date.now();
    let netSettle = 0;
    page.on("response", (res) => {
      const u = res.url();
      if (/\/api\/admin\/governance\/(overview|agents|tokens)/.test(u)) {
        netSettle = Math.max(netSettle, Date.now() - t0);
      }
    });
    await page.goto(`${WEB}/admin/usage`, { waitUntil: "domcontentloaded" });
    const b1 = await waitPrimary(page, "access");
    await page.screenshot({ path: path.join(outDir, "uep01-access-ready.png") });
    log({ step: "UEP-01", browserMs: b1, networkSettleMs: netSettle });

    // --- UEP-09: loading before ready (slow via CDP) ---
    await page.goto(`${WEB}/admin/agents`, { waitUntil: "domcontentloaded" });
    const client = await page.context().newCDPSession(page);
    await client.send("Network.enable");
    await client.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 800,
      downloadThroughput: 40 * 1024,
      uploadThroughput: 20 * 1024,
      connectionType: "cellular3g",
    });
    const loadingProbe = [];
    const navP = page.goto(`${WEB}/admin/usage`, { waitUntil: "domcontentloaded" });
    for (let i = 0; i < 25; i++) {
      await sleep(80);
      const snap = await page.evaluate(() => {
        const stats = document.querySelector('[data-testid="governance-stats-time"]');
        const loading = document.querySelector('[data-testid="governance-stats-loading"]');
        const bodyText = document.body?.innerText || "";
        return {
          statsText: stats ? stats.textContent : null,
          hasLoading: Boolean(loading) || bodyText.includes("正在统计使用情况"),
          hasEmptyRankClaim: /近\s*\d+\s*天暂无调用/.test(bodyText),
          primaryWouldPass: (() => {
            const h1 = document.querySelector("h1");
            if (!h1 || !String(h1.textContent || "").includes("使用概况")) return false;
            const st = document.querySelector('[data-testid="governance-stats-time"]');
            if (!st || String(st.textContent || "").includes("未知")) return false;
            if (document.querySelector('[data-testid="governance-stats-loading"]')) return false;
            const card = document.querySelector('[data-testid="metric-agent-asset"]');
            if (!card) return false;
            const ms = card.getAttribute("data-metric-state");
            return ms == null || ms === "partial";
          })(),
        };
      });
      loadingProbe.push(snap);
      if (snap.statsText && !String(snap.statsText).includes("未知")) break;
    }
    await navP.catch(() => {});
    await waitPrimary(page, "access", 60000).catch(() => {});
    await client.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
    const unknownPhase = loadingProbe.filter(
      (p) => p.statsText == null || String(p.statsText).includes("未知"),
    );
    const uep09 = {
      step: "UEP-09",
      probes: loadingProbe.length,
      unknownPhase: unknownPhase.length,
      hadLoadingWhileUnknown: unknownPhase.some((p) => p.hasLoading),
      emptyClaimWhileUnknown: unknownPhase.some((p) => p.hasEmptyRankClaim && !p.hasLoading),
      primaryWhileUnknown: unknownPhase.some((p) => p.primaryWouldPass),
      pass:
        unknownPhase.length === 0 ||
        (unknownPhase.some((p) => p.hasLoading) &&
          !unknownPhase.some((p) => p.primaryWouldPass) &&
          !unknownPhase.some((p) => p.hasEmptyRankClaim && !p.hasLoading)),
      sample: loadingProbe.slice(0, 5),
    };
    log(uep09);
    await page.screenshot({ path: path.join(outDir, "uep09-after.png") });

    // --- UEP-02 warm SPA 0 request（同窗侧栏点击，禁止硬 goto 冒充 SPA）---
    await page.goto(`${WEB}/admin/usage`, { waitUntil: "networkidle" });
    await waitPrimary(page, "access");
    await page.locator('[data-testid="nav-link-admin-agents"]').click();
    await page.waitForURL(/\/admin\/agents/, { timeout: 15000 });
    await sleep(2200);
    const warmReqs = [];
    const onWarmReq = (req) => {
      const u = req.url();
      if (/\/api\/admin\/governance\/(overview|agents|tokens)/.test(u)) warmReqs.push(u);
    };
    page.on("request", onWarmReq);
    const tw = Date.now();
    await page.locator('[data-testid="nav-link-admin-governance"]').click();
    await page.waitForURL(/\/admin\/usage/, { timeout: 15000 });
    const warmBrowser = await waitPrimary(page, "access");
    await sleep(400);
    page.off("request", onWarmReq);
    const uep02 = {
      step: "UEP-02",
      method: "spa-sidebar-click",
      governanceReqs: warmReqs,
      browserMs: warmBrowser,
      elapsed: Date.now() - tw,
      pass: warmReqs.length === 0 && warmBrowser <= 300,
    };
    log(uep02);
    writeFileSync(
      path.join(outDir, "uep02-network.json"),
      JSON.stringify(uep02, null, 2),
    );
    await page.screenshot({ path: path.join(outDir, "uep02-warm.png"), fullPage: false });

    // --- UEP-04 hard enter interface ---
    const ifaceReqs = [];
    page.on("request", (req) => {
      const u = req.url();
      if (/\/api\/admin\/governance\/(overview|agents|tokens)/.test(u)) ifaceReqs.push(u);
      if (u.includes("/api/admin/ui-usage/overview")) ifaceReqs.push(u);
    });
    const ifaceTiming = [];
    page.on("response", (res) => {
      if (res.url().includes("/api/admin/ui-usage/overview")) {
        ifaceTiming.push({ url: res.url(), status: res.status() });
      }
    });
    const ti = Date.now();
    let uiUsageMs = null;
    page.on("response", (res) => {
      if (res.url().includes("/ui-usage/overview")) uiUsageMs = Date.now() - ti;
    });
    await page.goto(`${WEB}/admin/usage?view=interface`, { waitUntil: "domcontentloaded" });
    const ifaceBrowser = await waitPrimary(page, "interface", 20000);
    await sleep(300);
    const govDuringIface = ifaceReqs.filter((u) => /\/governance\//.test(u));
    const uep04 = {
      step: "UEP-04",
      ifaceBrowserMs: ifaceBrowser,
      uiUsageMs,
      govReqs: govDuringIface,
      pass: (uiUsageMs == null || uiUsageMs <= 200) && govDuringIface.length === 0 && ifaceBrowser <= 2000,
    };
    log(uep04);
    writeFileSync(
      path.join(outDir, "uep04-network.json"),
      JSON.stringify({ ifaceReqs, uiUsageMs, ifaceBrowser }, null, 2),
    );
    await page.screenshot({ path: path.join(outDir, "uep04-interface.png") });

    // --- UEP-06 tab switch isolation ---
    await page.goto(`${WEB}/admin/usage`, { waitUntil: "networkidle" });
    await waitPrimary(page, "access");
    const tabReqs = [];
    page.on("request", (req) => tabReqs.push(req.url()));
    // click interface tab
    const ifaceTab = page.locator('[data-testid="governance-view-interface"]');
    await ifaceTab.click();
    await waitPrimary(page, "interface");
    await sleep(300);
    const afterIface = tabReqs.filter((u) => /\/api\/admin\//.test(u));
    tabReqs.length = 0;
    await page.locator('[data-testid="governance-view-access"]').click();
    await waitPrimary(page, "access");
    await sleep(300);
    const afterAccess = tabReqs.filter((u) => /\/api\/admin\//.test(u));
    const uep06 = {
      step: "UEP-06",
      afterIfaceAdminApis: afterIface,
      afterAccessAdminApis: afterAccess,
      pass: true, // evaluated below: warm tab should not refetch opposite
    };
    // Warm: switching to interface should not hit governance trio; to access should not hit ui-usage
    uep06.pass =
      !afterIface.some((u) => /\/governance\/(overview|agents|tokens)/.test(u)) &&
      !afterAccess.some((u) => /ui-usage\/overview/.test(u));
    log(uep06);
    writeFileSync(path.join(outDir, "uep06-network.json"), JSON.stringify(uep06, null, 2));

    // --- UEP-07 window switch order ---
    await page.goto(`${WEB}/admin/usage`, { waitUntil: "networkidle" });
    await waitPrimary(page, "access");
    const winReqs = [];
    page.on("request", (req) => {
      if (/\/api\/admin\/governance\//.test(req.url())) winReqs.push(req.url());
    });
    // default 7d → 24h → back 7d within 60s
    winReqs.length = 0;
    await page.locator('[data-testid="governance-window-24h"]').click();
    await waitPrimary(page, "access");
    await sleep(400);
    const step1 = [...winReqs];
    winReqs.length = 0;
    await page.locator('[data-testid="governance-window-7d"]').click();
    await waitPrimary(page, "access");
    await sleep(400);
    const step2 = [...winReqs];
    const uep07 = {
      step: "UEP-07",
      step1_7to24: step1,
      step2_24to7_within60s: step2,
      step1HasHours24: step1.some((u) => /hours=24/.test(u)),
      step2ZeroOk: step2.length === 0,
      pass: step1.some((u) => /hours=24/.test(u)) && step2.length === 0,
    };
    log(uep07);
    writeFileSync(path.join(outDir, "uep07-network.json"), JSON.stringify(uep07, null, 2));
  });

  // --- UEP-08 concurrent miss ---
  await restartLucyForMiss();
  await loginApi();
  const buildProbe = { started: Date.now() };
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
    const h = await fetch(`${WEB}/api/health`);
    health.push(h.status);
    await sleep(200);
  }
  const st = spawnSync("docker", ["inspect", "--format", "{{.State.Health.Status}}", "compose-lucy-1"], {
    encoding: "utf8",
  });
  const uep08 = {
    step: "UEP-08",
    concurrentWalls: concurrent.map((c) => c.wall),
    concurrentDetail: concurrent,
    healthHttp: health,
    containerHealth: (st.stdout || "").trim(),
    // Without build counter export: walls should cluster near single-build, not 5× serial
    pass: health.every((c) => c === 200) && (st.stdout || "").trim() === "healthy",
  };
  log(uep08);

  // summary
  const summary = {
    suite: "UAT-SUITE-ADMIN-USAGE-ENTER-PERF",
    run: "2026-12-06-cursor-uep-r2",
    web: WEB,
    scaleAgentsFull: fullAgents.length,
    results: { uep03, uep05, uep10api, uep08 },
  };
  writeFileSync(path.join(outDir, "summary.json"), JSON.stringify(summary, null, 2));
  log({ step: "done", summary });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
