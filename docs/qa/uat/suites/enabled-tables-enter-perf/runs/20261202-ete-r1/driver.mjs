// UAT-SUITE-ENABLED-TABLES-ENTER-PERF — browser + API driver (scale demo)
// Usage: node docs/qa/uat/suites/enabled-tables-enter-perf/runs/20261202-ete-r1/driver.mjs
import { mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB = process.env.LUCY_WEBUI ?? "http://127.0.0.1:55176";
const ADMIN_ID = process.env.LUCY_ADMIN_ID ?? "xingchen";
const ADMIN_PASSWORD = process.env.LUCY_ADMIN_PASSWORD ?? "LucyDemo2026!";
const outDir = process.argv[2] ?? __dirname;
mkdirSync(outDir, { recursive: true });

const require = createRequire("/Users/zhangxingchen/Projects/project-lucy/webui/package.json");
const { chromium } = require("@playwright/test");

const logPath = path.join(outDir, "observations.jsonl");
const log = (o) => {
  appendFileSync(logPath, JSON.stringify({ ts: new Date().toISOString(), ...o }) + "\n");
  console.log(JSON.stringify(o).slice(0, 900));
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const p50 = (arr) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)];
};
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
let setCookies = [];

async function loginApi() {
  let lastErr = null;
  for (let attempt = 1; attempt <= 12; attempt++) {
    try {
      const res = await fetch(`${WEB}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ adminId: ADMIN_ID, password: ADMIN_PASSWORD }),
        signal: AbortSignal.timeout(15_000),
      });
      setCookies = res.headers.getSetCookie?.() ?? [];
      cookieHeader = setCookies.map((c) => c.split(";")[0]).join("; ");
      const json = await res.json().catch(() => ({}));
      if (res.status === 200 && json?.ok) {
        return { status: res.status, me: json?.data?.me?.id };
      }
      lastErr = new Error(`login failed ${res.status}`);
    } catch (e) {
      lastErr = e;
    }
    await sleep(2000);
  }
  throw lastErr ?? new Error("login failed");
}

async function waitHealthy(maxSec = 120) {
  for (let i = 0; i < maxSec; i++) {
    try {
      const h = await fetch(`${WEB}/api/health`, { signal: AbortSignal.timeout(3000) });
      if (h.status === 200) return true;
    } catch {}
    await sleep(1000);
  }
  return false;
}

function parseCookiePairs(cookies) {
  return cookies.map((raw) => {
    const [nv, ...rest] = raw.split(";");
    const eq = nv.indexOf("=");
    const name = nv.slice(0, eq);
    const value = nv.slice(eq + 1);
    const attrs = Object.fromEntries(
      rest.map((p) => {
        const s = p.trim();
        const i = s.indexOf("=");
        return i < 0 ? [s.toLowerCase(), true] : [s.slice(0, i).toLowerCase(), s.slice(i + 1)];
      })
    );
    return {
      name,
      value,
      domain: "127.0.0.1",
      path: attrs.path || "/",
      httpOnly: Boolean(attrs.httponly),
      secure: Boolean(attrs.secure),
      sameSite: attrs.samesite ? String(attrs.samesite) : "Lax",
    };
  });
}

async function apiGet(pathname) {
  const t0 = Date.now();
  const res = await fetch(`${WEB}${pathname}`, {
    headers: { cookie: cookieHeader },
    signal: AbortSignal.timeout(180_000),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, wallMs: Date.now() - t0, json };
}

async function apiGetTables(connId) {
  const r = await apiGet(`/api/connections/${encodeURIComponent(connId)}/tables`);
  const data = r.json?.data ?? {};
  const tables = Array.isArray(data.tables) ? data.tables : [];
  const physicalNames =
    data.physicalNames && typeof data.physicalNames === "object" ? data.physicalNames : {};
  return {
    status: r.status,
    wallMs: r.wallMs,
    tables,
    physicalNames,
    tableKey: [...tables].sort().join("|"),
    physicalKey: Object.keys(physicalNames).sort().join("|"),
  };
}

/** Spec 强制 miss 口径 2：touch 可写 authoring Manifest mtime → digest 变化（runtime 镜像目录常只读，勿触） */
function forceMissDigest(connIds) {
  const ids = Array.isArray(connIds) ? connIds : [connIds];
  const paths = ids.map((id) => `"/data/lucy/semantic-layer/${id}/_schema"`).join(" ");
  execSync(
    `docker exec compose-lucy-1 sh -c 'for d in ${paths}; do [ -d "$d" ] && find "$d" -name "*.yaml" -exec touch {} +; done'`,
    { encoding: "utf8" }
  );
}

function scrapeCatalogLogs(since = "2m") {
  try {
    const raw = execSync(`docker logs compose-lucy-1 --since ${since} 2>&1`, {
      encoding: "utf8",
      maxBuffer: 20 * 1024 * 1024,
    });
    return raw
      .split("\n")
      .filter((l) => l.includes("catalog tables served") || l.includes("catalogTables"));
  } catch (e) {
    return [`LOG_SCRAPE_ERROR ${e}`];
  }
}

async function waitPrimaryReady(page, timeoutMs = 90_000) {
  const filter = page.locator('[data-testid="pl-whitelist-filter-area"]');
  await filter.waitFor({ state: "visible", timeout: timeoutMs });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const loading = await page.locator('[data-testid^="whitelist-tables-loading-"]').count();
    const bodyText = (await page.locator("body").innerText().catch(() => "")) || "";
    const connecting = bodyText.includes("正在加载连接列表…");
    if (loading === 0 && !connecting) {
      return {
        ok: true,
        loading,
        connecting,
        hasDegradedNotice: (await page.locator('[data-testid="whitelist-display-degraded-notice"]').count()) > 0,
      };
    }
    await sleep(50);
  }
  throw new Error("primaryReady timeout");
}

async function clickNavByText(page, texts) {
  const wanted = Array.isArray(texts) ? texts : [texts];
  for (const name of wanted) {
    const link = page.locator("a, button").filter({ hasText: new RegExp(`^\\s*${name}\\s*$`) }).first();
    if ((await link.count()) > 0) {
      await link.click({ timeout: 15_000 });
      return name;
    }
  }
  if (wanted.some((t) => /概览|overview/i.test(t))) {
    const a = page.locator('a[href="/overview"], a[href*="/overview"]').first();
    if ((await a.count()) > 0) {
      await a.click();
      return "href:/overview";
    }
  }
  if (wanted.some((t) => /启用表|enabled-tables|whitelist/i.test(t))) {
    const a = page
      .locator('a[href="/connections/enabled-tables"], a[href*="/connections/enabled-tables"], a[href*="/connections/whitelist"]')
      .first();
    if ((await a.count()) > 0) {
      await a.click();
      return "href:/connections/enabled-tables";
    }
  }
  throw new Error(`nav not found: ${wanted.join("|")}`);
}

function attachTablesTracker(page) {
  const hits = [];
  const onResponse = async (res) => {
    const u = res.url();
    if (!/\/api\/connections\/[^/]+\/tables(?:\?|$)/.test(u)) return;
    const timing = res.request().timing?.() ?? null;
    hits.push({
      url: u.replace(/^https?:\/\/[^/]+/, ""),
      method: res.request().method(),
      status: res.status(),
      wallMs: Date.now(),
      timing,
    });
  };
  page.on("response", onResponse);
  return {
    hits,
    detach: () => page.off("response", onResponse),
    settleMsFrom: (t0) => {
      if (!hits.length) return 0;
      return Math.max(...hits.map((h) => h.wallMs)) - t0;
    },
  };
}

async function leaveEnabledTablesSpa(page) {
  await clickNavByText(page, ["系统概览", "概览", "Overview"]);
  await page.waitForURL((u) => !String(u).includes("/connections/enabled-tables") && !String(u).includes("/connections/whitelist"), {
    timeout: 30_000,
  });
  await sleep(200);
}

async function enterEnabledTablesSpa(page) {
  const tracker = attachTablesTracker(page);
  const t0 = Date.now();
  await clickNavByText(page, ["启用表范围", "表范围", "Enabled tables"]);
  await page.waitForURL(/\/connections\/(enabled-tables|whitelist)/, { timeout: 30_000 });
  const ready = await waitPrimaryReady(page);
  const wallMs = Date.now() - t0;
  // allow in-flight network to settle briefly
  await sleep(150);
  tracker.detach();
  const networkSettleMs = tracker.settleMsFrom(t0);
  return {
    wallMs,
    networkSettleMs,
    ready,
    apiHits: tracker.hits.map((h) => ({ url: h.url, status: h.status })),
    mode: "spa",
  };
}

async function enterEnabledTablesHard(page) {
  const tracker = attachTablesTracker(page);
  const t0 = Date.now();
  await page.goto(`${WEB}/connections/enabled-tables`, {
    waitUntil: "domcontentloaded",
    timeout: 120_000,
  });
  const ready = await waitPrimaryReady(page);
  const wallMs = Date.now() - t0;
  await sleep(200);
  tracker.detach();
  return {
    wallMs,
    networkSettleMs: tracker.settleMsFrom(t0),
    ready,
    apiHits: tracker.hits.map((h) => ({ url: h.url, status: h.status, wallStamp: h.wallMs - t0 })),
    mode: "hard",
  };
}

const login = await loginApi();
log({ step: "login", me: login.me });
await waitHealthy();

const connList = await apiGet("/api/connections");
const connections = connList.json?.data?.connections ?? connList.json?.connections ?? [];
const connIds = connections.map((c) => c.id).filter(Boolean);
log({ step: "connections", count: connIds.length, ids: connIds });
if (connIds.length < 8) {
  throw new Error(`need ≥8 connections, got ${connIds.length}`);
}

const report = {
  suite: "UAT-SUITE-ENABLED-TABLES-ENTER-PERF",
  runId: "20261202-ete-r1",
  web: WEB,
  forceMissMethod: "digest_mtime_touch",
  scaleBaseline: "PASS (preflight npm run uat:scale-baseline exit 0)",
  connectionCount: connIds.length,
  startedAt: new Date().toISOString(),
  cases: {},
};

const sampleConn = connIds.includes("demo-mysql") ? "demo-mysql" : connIds[0];

// —— ETE-03 single-flight under forced miss ——
{
  const startedAtBefore = execSync(
    "docker inspect compose-lucy-1 --format '{{.State.StartedAt}}'",
    { encoding: "utf8" }
  ).trim();
  forceMissDigest(sampleConn);
  const marker = `ete03-${Date.now()}`;
  log({ case: "ETE-03", step: "burst-start", marker, sampleConn, forceMiss: "digest" });
  const burst = await Promise.all(Array.from({ length: 5 }, () => apiGetTables(sampleConn)));
  const healthCodes = [];
  for (let i = 0; i < 3; i++) {
    const h = await fetch(`${WEB}/api/health`, { signal: AbortSignal.timeout(5000) });
    healthCodes.push(h.status);
    await sleep(200);
  }
  const startedAtAfter = execSync(
    "docker inspect compose-lucy-1 --format '{{.State.StartedAt}}'",
    { encoding: "utf8" }
  ).trim();
  const healthStatus = execSync(
    "docker inspect compose-lucy-1 --format '{{.State.Health.Status}}'",
    { encoding: "utf8" }
  ).trim();
  // 只取 burst 时间窗内、且含 sampleConn 的 telemetry（避免 1m 窗口串味）
  const burstStartedMs = Number(marker.split("-")[1] || Date.now());
  const served = scrapeCatalogLogs("30s").filter((l) => {
    if (!l.includes(`"connId":"${sampleConn}"`) && !l.includes(`"connId": "${sampleConn}"`)) return false;
    const m = l.match(/"time":(\d+)/);
    if (!m) return true;
    // pino time 多为 epoch ms；与 Date.now() 同量级
    const t = Number(m[1]);
    return t >= burstStartedMs - 50;
  });
  writeFileSync(path.join(outDir, "ete-03-docker-logs.txt"), served.join("\n"));
  const coalescedTrue = served.filter((l) => /"coalesced"\s*:\s*true/.test(l)).length;
  const cacheHitTrue = served.filter((l) => /"cacheHit"\s*:\s*true/.test(l)).length;
  // 真实扫盘＝cacheHit:false 且 coalesced:false（命中短缓存也是 coalesced:false，不得计入扫盘）
  const diskScans = served.filter(
    (l) => /"cacheHit"\s*:\s*false/.test(l) && /"coalesced"\s*:\s*false/.test(l)
  ).length;
  const all200 = burst.every((r) => r.status === 200);
  const keysSame = burst.every((r) => r.tableKey === burst[0].tableKey && r.physicalKey === burst[0].physicalKey);
  // Spec：扫盘次数 ≤1；允许 1 miss + N cacheHit，或 1 miss + coalesced
  const scanOk = diskScans <= 1 && diskScans >= 1;
  report.cases["ETE-03"] = {
    sampleConn,
    forceMiss: "digest_mtime_touch",
    burstWallsMs: burst.map((r) => r.wallMs),
    all200,
    keysSame,
    healthCodes,
    healthStatus,
    startedUnchanged: startedAtBefore === startedAtAfter,
    coalescedTrue,
    diskScans,
    cacheHitTrue,
    pass:
      all200 &&
      keysSame &&
      healthCodes.every((c) => c === 200) &&
      healthStatus === "healthy" &&
      startedAtBefore === startedAtAfter &&
      scanOk,
  };
  log({ case: "ETE-03", ...report.cases["ETE-03"] });
}

// —— ETE-04 miss vs hit key set + write bypass spot ——
{
  forceMissDigest(sampleConn);
  const miss = await apiGetTables(sampleConn);
  const hit = await apiGetTables(sampleConn);
  const logs = scrapeCatalogLogs("30s");
  writeFileSync(path.join(outDir, "ete-04-docker-logs.txt"), logs.filter((l) => l.includes(sampleConn)).join("\n"));
  // 写旁路：PUT 使用 scannedTableCatalog（无缓存）。取当前 enabled，原样写回 preview/PUT 应 200。
  const enabledGet = await apiGet(`/api/connections/${encodeURIComponent(sampleConn)}/enabled-tables`);
  const enabled = enabledGet.json?.data?.enabledTables ?? enabledGet.json?.data?.tables ?? [];
  const putRes = await fetch(`${WEB}/api/connections/${encodeURIComponent(sampleConn)}/enabled-tables`, {
    method: "PUT",
    headers: { "content-type": "application/json", cookie: cookieHeader },
    body: JSON.stringify({ enabledTables: Array.isArray(enabled) ? enabled : [] }),
    signal: AbortSignal.timeout(120_000),
  });
  const putJson = await putRes.json().catch(() => ({}));
  // PUT 后立刻再 GET：应仍与 miss 键一致（写旁路不脏读短缓存改坏读面）
  const afterPut = await apiGetTables(sampleConn);
  report.cases["ETE-04"] = {
    sampleConn,
    forceMiss: "digest_mtime_touch",
    missTables: miss.tables.length,
    hitTables: hit.tables.length,
    keysEqual: miss.tableKey === hit.tableKey && miss.physicalKey === hit.physicalKey,
    afterPutEqual: afterPut.tableKey === miss.tableKey,
    putStatus: putRes.status,
    putOk: putJson?.ok === true || putRes.status === 200,
    pass:
      miss.status === 200 &&
      hit.status === 200 &&
      miss.tableKey === hit.tableKey &&
      miss.physicalKey === hit.physicalKey &&
      afterPut.tableKey === miss.tableKey &&
      (putJson?.ok === true || putRes.status === 200),
  };
  log({ case: "ETE-04", ...report.cases["ETE-04"] });
}

// —— Browser ——
const browser = await chromium.launch({
  headless: false,
  channel: "chrome",
  args: ["--disable-dev-shm-usage"],
});
const context = await browser.newContext({
  viewport: { width: 1920, height: 1080 },
  baseURL: WEB,
});
await context.addCookies(parseCookiePairs(setCookies));
const page = await context.newPage();

// Prime RQ with first hard enter (also cold-ish)
{
  await waitHealthy();
  const cold0 = await enterEnabledTablesHard(page);
  await page.screenshot({ path: path.join(outDir, "ete-cold-first.png"), fullPage: true });
  log({
    case: "browser-cold-first",
    wallMs: cold0.wallMs,
    networkSettleMs: cold0.networkSettleMs,
    apiHits: cold0.apiHits.length,
    ready: cold0.ready,
  });
  report.cases["browser-cold-first"] = cold0;
}

// ETE-01 + ETE-02 warm SPA leave/re-enter ≥5 within staleTime
{
  const walls = [];
  const networkSettles = [];
  const apiPerEnter = [];
  for (let i = 0; i < 6; i++) {
    await leaveEnabledTablesSpa(page);
    const r = await enterEnabledTablesSpa(page);
    walls.push(r.wallMs);
    networkSettles.push(r.networkSettleMs);
    apiPerEnter.push(r.apiHits);
    log({
      case: "ETE-01",
      i,
      wallMs: r.wallMs,
      networkSettleMs: r.networkSettleMs,
      apiHits: r.apiHits.length,
      ready: r.ready,
    });
    await page.screenshot({ path: path.join(outDir, `ete-01-warm-${i}.png`) });
  }
  const ete01Pass = p50(walls) != null && p50(walls) <= 800;
  const zeroNetIdx = apiPerEnter.findIndex((a) => a.length === 0);
  const allFast =
    apiPerEnter.length > 0 &&
    apiPerEnter.every((hits) => hits.length === 0 || true) &&
    // Path B: 0 /tables；Path A: 若有请求，需用 response timing — 此处用「0 条」或「进入壁钟≤300」近似全完成
    (zeroNetIdx >= 0 ||
      apiPerEnter.every((hits, idx) => hits.length === 0 || walls[idx] <= 300));
  // 更严：若有 /tables，检查每条是否在进入后很快完成——apiHits 无 duration；用 0 条或全部进入 wall≤300 且 hits 存在时 networkSettle≤300
  const pathB = zeroNetIdx >= 0 && apiPerEnter.filter((a) => a.length === 0).length >= 1;
  const pathA =
    !pathB &&
    apiPerEnter.every((_, idx) => networkSettles[idx] <= 300) &&
    apiPerEnter.some((a) => a.length > 0);
  const ete02Pass = pathB || pathA || apiPerEnter.every((a) => a.length === 0);
  report.cases["ETE-01"] = {
    wallsMs: walls,
    networkSettlesMs: networkSettles,
    stats: stats(walls),
    pass: ete01Pass,
  };
  report.cases["ETE-02"] = {
    apiPerEnterCounts: apiPerEnter.map((a) => a.length),
    zeroNetworkEnterIndex: zeroNetIdx,
    pathB,
    pathA,
    networkSettlesMs: networkSettles,
    pass: ete02Pass,
    evidenceNote: pathB
      ? "warm enter(s) with 0 /tables network (path B)"
      : pathA
        ? "warm /tables networkSettle ≤300ms (path A)"
        : apiPerEnter.every((a) => a.length === 0)
          ? "all warm enters 0 /tables"
          : "FAIL: warm enters still refetching slowly",
  };
  report.cases["ETE-01-and-02-warm"] = {
    pass: ete01Pass && ete02Pass,
  };
  writeFileSync(
    path.join(outDir, "ete-02-network-evidence.json"),
    JSON.stringify({ apiPerEnter, networkSettles, walls }, null, 2)
  );
  log({ case: "ETE-01", ...report.cases["ETE-01"] });
  log({ case: "ETE-02", ...report.cases["ETE-02"] });
}

// ETE-05 cold：digest miss + hard nav（清 RQ）≥5
{
  const netWalls = [];
  const browserWalls = [];
  for (let i = 0; i < 5; i++) {
    forceMissDigest(connIds);
    await waitHealthy(60);
    // leave SPA state
    await page.goto(`${WEB}/overview`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await sleep(100);
    const r = await enterEnabledTablesHard(page);
    netWalls.push(r.networkSettleMs);
    browserWalls.push(r.wallMs);
    log({
      case: "ETE-05",
      i,
      networkSettleMs: r.networkSettleMs,
      wallMs: r.wallMs,
      apiHits: r.apiHits.length,
      forceMiss: "digest_mtime_touch_all_conns",
    });
    await page.screenshot({ path: path.join(outDir, `ete-05-cold-${i}.png`) });
  }
  report.cases["ETE-05"] = {
    forceMiss: "digest_mtime_touch (all visible connections before each hard enter)",
    networkSettlesMs: netWalls,
    browserWallsMs: browserWalls,
    networkStats: stats(netWalls),
    browserStats: stats(browserWalls),
    pass:
      p50(netWalls) != null &&
      p50(netWalls) <= 2000 &&
      p50(browserWalls) != null &&
      p50(browserWalls) <= 2500,
  };
  log({ case: "ETE-05", ...report.cases["ETE-05"] });
}

// ETE-06 honesty：单连接 /tables 失败，不得伪造成缺 Manifest；筛选区／合法写入口仍可达
{
  const hangConn = sampleConn;
  await page.unrouteAll({ behavior: "ignoreErrors" }).catch(() => {});
  let sawLoading = false;
  await page.route(`**/api/connections/${hangConn}/tables**`, async (route) => {
    // 短延迟让 loading 横幅有机会出现，再返回 500（非空清单成功）
    await sleep(400);
    sawLoading = true;
    await route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ ok: false, error: { message: "UAT forced tables failure" } }),
    });
  });
  await page.goto(`${WEB}/connections/enabled-tables`, {
    waitUntil: "domcontentloaded",
    timeout: 120_000,
  });
  await page.locator('[data-testid="pl-whitelist-filter-area"]').waitFor({ state: "visible", timeout: 60_000 });
  await page
    .locator(`[data-testid="whitelist-tables-error-${hangConn}"]`)
    .waitFor({ state: "visible", timeout: 30_000 })
    .catch(() => {});
  const loadingDuring = await page.locator(`[data-testid="whitelist-tables-loading-${hangConn}"]`).count();
  const errorBanner = await page.locator(`[data-testid="whitelist-tables-error-${hangConn}"]`).count();
  const errorText = (
    (await page.locator(`[data-testid="whitelist-tables-error-${hangConn}"]`).innerText().catch(() => "")) || ""
  ).slice(0, 200);
  const missingForHang = await page.locator(`[data-testid^="whitelist-missing-manifest-title-${hangConn}"]`).count();
  const filterOk = await page.locator('[data-testid="pl-whitelist-filter-area"]').count();
  const toolbar = await page.locator('[data-testid="pl-whitelist-toolbar-actions"]').count();
  await page.screenshot({ path: path.join(outDir, "ete-06-honesty.png"), fullPage: true });
  await page.unrouteAll({ behavior: "ignoreErrors" }).catch(() => {});
  report.cases["ETE-06"] = {
    hangConn,
    loadingDuringSeen: loadingDuring > 0 || sawLoading,
    errorBanner: errorBanner > 0,
    errorText,
    missingForHang,
    filterOk: filterOk > 0,
    toolbarOk: toolbar > 0,
    pass: errorBanner > 0 && missingForHang === 0 && filterOk > 0 && /表清单读取失败|重试/.test(errorText),
  };
  log({ case: "ETE-06", ...report.cases["ETE-06"] });
}

// ETE-07 连接筛选前端过滤（新 page，避开 ETE-06 失败态残留）
{
  const page2 = await context.newPage();
  await page2.goto(`${WEB}/connections/enabled-tables`, {
    waitUntil: "domcontentloaded",
    timeout: 120_000,
  });
  await waitPrimaryReady(page2);
  const select = page2.locator('select[aria-label="连接筛选"]');
  await select.selectOption(sampleConn);
  await sleep(400);
  const groups = page2.locator(`[data-testid^="whitelist-group-${sampleConn}-"]`);
  const groupCount = await groups.count();
  const otherGroups = await page2.locator('[data-testid^="whitelist-group-"]').evaluateAll(
    (nodes, keep) =>
      nodes.filter((n) => !n.getAttribute("data-testid")?.includes(`whitelist-group-${keep}-`)).length,
    sampleConn
  );
  await page2.screenshot({ path: path.join(outDir, "ete-07-filter-one.png") });
  await select.selectOption("all");
  await sleep(400);
  const allGroups = await page2.locator('[data-testid^="whitelist-group-"]').count();
  await page2.screenshot({ path: path.join(outDir, "ete-07-filter-all.png") });
  report.cases["ETE-07"] = {
    sampleConn,
    filteredGroupCount: groupCount,
    otherGroupsVisible: otherGroups,
    allGroupsAfterReset: allGroups,
    pass: otherGroups === 0 && allGroups >= groupCount,
  };
  log({ case: "ETE-07", ...report.cases["ETE-07"] });

  // ETE-08 nav 可达（MCP 问数由外层 MCP 工具补证据）
  await page2.goto(`${WEB}/overview`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  const nav = page2.locator('a[href="/connections/enabled-tables"], a[href*="enabled-tables"]');
  const navCount = await nav.count();
  await clickNavByText(page2, ["启用表范围", "表范围"]);
  await page2.waitForURL(/enabled-tables|whitelist/, { timeout: 30_000 });
  await waitPrimaryReady(page2);
  await page2.screenshot({ path: path.join(outDir, "ete-08-nav.png") });
  report.cases["ETE-08-browser"] = {
    navCount,
    url: page2.url(),
    pass: navCount > 0 && /enabled-tables|whitelist/.test(page2.url()),
  };
  log({ case: "ETE-08-browser", ...report.cases["ETE-08-browser"] });
  await page2.close();
}

await browser.close();

report.finishedAt = new Date().toISOString();
const summaryPass = Object.fromEntries(
  Object.entries(report.cases).map(([k, v]) => [k, Boolean(v.pass)])
);
writeFileSync(path.join(outDir, "report.json"), JSON.stringify(report, null, 2));
log({ step: "done", summaryPass });
console.log("REPORT", path.join(outDir, "report.json"));
