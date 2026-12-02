// ETE-05 retest r2b: leave → TTL wait on overview → SPA enter (force both RQ+server miss)
// Warm smoke included. Usage:
//   node docs/qa/uat/suites/enabled-tables-enter-perf/runs/20261202-ete-r2/driver-ete05-spa-ttl.mjs
import { mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB = process.env.LUCY_WEBUI ?? "http://127.0.0.1:55176";
const ADMIN_ID = process.env.LUCY_ADMIN_ID ?? "xingchen";
const ADMIN_PASSWORD = process.env.LUCY_ADMIN_PASSWORD ?? "LucyDemo2026!";
const TTL_WAIT_MS = Number(process.env.ETE05_TTL_WAIT_MS ?? 65_000);
const COLD_N = Number(process.env.ETE05_COLD_N ?? 5);
const WARM_N = Number(process.env.ETE05_WARM_N ?? 5);
const outDir = __dirname;
mkdirSync(outDir, { recursive: true });

const require = createRequire("/Users/zhangxingchen/Projects/project-lucy/webui/package.json");
const { chromium } = require("@playwright/test");

const logPath = path.join(outDir, "observations.jsonl");
writeFileSync(logPath, "");
const log = (o) => {
  appendFileSync(logPath, JSON.stringify({ ts: new Date().toISOString(), ...o }) + "\n");
  console.log(JSON.stringify(o).slice(0, 1100));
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

let setCookies = [];

async function loginApi() {
  for (let i = 0; i < 12; i++) {
    try {
      const res = await fetch(`${WEB}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ adminId: ADMIN_ID, password: ADMIN_PASSWORD }),
        signal: AbortSignal.timeout(15_000),
      });
      setCookies = res.headers.getSetCookie?.() ?? [];
      const json = await res.json().catch(() => ({}));
      if (res.status === 200 && json?.ok) return json?.data?.me?.id;
    } catch {}
    await sleep(2000);
  }
  throw new Error("login failed");
}

function parseCookiePairs(cookies) {
  return cookies.map((raw) => {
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
      sameSite: attrs.samesite ? String(attrs.samesite) : "Lax",
    };
  });
}

/** Spec 口径 2 辅助：touch authoring Manifest，确保服务端 digest miss（与 TTL 叠加） */
function forceMissDigestAll() {
  execSync(
    `docker exec compose-lucy-1 sh -c 'for d in /data/lucy/semantic-layer/*/\\_schema; do [ -d "$d" ] && find "$d" -name "*.yaml" -exec touch {} +; done'`,
    { encoding: "utf8" }
  );
}

async function waitPrimaryReady(page, timeoutMs = 90_000) {
  await page.locator('[data-testid="pl-whitelist-filter-area"]').waitFor({
    state: "visible",
    timeout: timeoutMs,
  });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const loading = await page.locator('[data-testid^="whitelist-tables-loading-"]').count();
    const bodyText = (await page.locator("body").innerText().catch(() => "")) || "";
    if (loading === 0 && !bodyText.includes("正在加载连接列表…")) return true;
    await sleep(30);
  }
  throw new Error("primaryReady timeout");
}

async function clickNav(page, texts) {
  for (const name of texts) {
    const link = page.locator("a, button").filter({ hasText: new RegExp(`^\\s*${name}\\s*$`) }).first();
    if ((await link.count()) > 0) {
      await link.click({ timeout: 15_000 });
      return name;
    }
  }
  if (texts.some((t) => /概览/i.test(t))) {
    const a = page.locator('a[href="/overview"], a[href*="/overview"]').first();
    if ((await a.count()) > 0) {
      await a.click();
      return "href:/overview";
    }
  }
  if (texts.some((t) => /启用表|enabled/i.test(t))) {
    const a = page.locator('a[href="/connections/enabled-tables"], a[href*="enabled-tables"]').first();
    if ((await a.count()) > 0) {
      await a.click();
      return "href:enabled-tables";
    }
  }
  throw new Error(`nav not found: ${texts.join("|")}`);
}

function attachTablesTracker(page) {
  const hits = [];
  const onResponse = (res) => {
    const u = res.url();
    if (!/\/api\/connections\/[^/]+\/tables(?:\?|$)/.test(u)) return;
    hits.push({
      url: u.replace(/^https?:\/\/[^/]+/, ""),
      status: res.status(),
      t: Date.now(),
    });
  };
  page.on("response", onResponse);
  return {
    hits,
    detach: () => page.off("response", onResponse),
    settleFrom: (t0) => (hits.length ? Math.max(...hits.map((h) => h.t)) - t0 : 0),
  };
}

async function leaveSpa(page) {
  await clickNav(page, ["系统概览", "概览", "Overview"]);
  await page.waitForURL(
    (u) => !String(u).includes("/connections/enabled-tables") && !String(u).includes("/whitelist"),
    { timeout: 30_000 }
  );
  await sleep(200);
}

/**
 * SPA 进入；primaryReady 后若仍有 /tables 在飞，再等到落定（stale-while-revalidate）。
 */
async function enterSpa(page, { settleGraceMs = 2500 } = {}) {
  const tracker = attachTablesTracker(page);
  const t0 = Date.now();
  await clickNav(page, ["启用表范围", "表范围"]);
  await page.waitForURL(/\/connections\/(enabled-tables|whitelist)/, { timeout: 30_000 });
  await waitPrimaryReady(page);
  const readyMs = Date.now() - t0;
  // 短窗捕捉 stale-while-revalidate 后台 refetch；无请求则立刻收束（避免把 grace 算进暖进入 wall）
  await sleep(150);
  if (tracker.hits.length > 0) {
    const settleDeadline = Date.now() + settleGraceMs;
    let lastCount = tracker.hits.length;
    let stableSince = Date.now();
    while (Date.now() < settleDeadline) {
      await sleep(80);
      if (tracker.hits.length !== lastCount) {
        lastCount = tracker.hits.length;
        stableSince = Date.now();
      } else if (Date.now() - stableSince >= 250) {
        break;
      }
    }
  }
  if ((await page.locator('[data-testid^="whitelist-tables-loading-"]').count()) > 0) {
    await waitPrimaryReady(page);
  }
  const wallMs = Date.now() - t0;
  tracker.detach();
  return {
    wallMs,
    readyMs,
    networkSettleMs: tracker.settleFrom(t0),
    apiHits: tracker.hits.map((h) => ({ url: h.url, status: h.status })),
  };
}

function scrapeLogs(since = "20m") {
  try {
    const raw = execSync(`docker logs compose-lucy-1 --since ${since} 2>&1`, {
      encoding: "utf8",
      maxBuffer: 30 * 1024 * 1024,
    });
    return raw.split("\n").filter((l) => l.includes("catalogTables"));
  } catch (e) {
    return [String(e)];
  }
}

const me = await loginApi();
log({ step: "login", me, ttlWaitMs: TTL_WAIT_MS, coldN: COLD_N, method: "leave→TTL→SPA (+digest touch)" });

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

const report = {
  suite: "UAT-SUITE-ENABLED-TABLES-ENTER-PERF",
  runId: "20261202-ete-r2",
  method: {
    cold: "leave overview → wait TTL≥65s（RQ 无订阅）→ digest touch → SPA 进入；强制 miss＝TTL(口径3)+digest(口径2)",
    warm: "SPA leave/re-enter within staleTime",
    note: "避免在启用表页上挂订阅干等 TTL（实测可能导致仍 0×/tables）",
  },
  web: WEB,
  startedAt: new Date().toISOString(),
  cases: {},
};

await page.goto(`${WEB}/connections/enabled-tables`, {
  waitUntil: "domcontentloaded",
  timeout: 120_000,
});
await waitPrimaryReady(page);
await page.screenshot({ path: path.join(outDir, "prime.png") });
log({ step: "prime-done" });

// Warm
{
  const walls = [];
  const counts = [];
  for (let i = 0; i < WARM_N; i++) {
    await leaveSpa(page);
    const r = await enterSpa(page, { settleGraceMs: 800 });
    walls.push(r.wallMs);
    counts.push(r.apiHits.length);
    log({ case: "warm", i, wallMs: r.wallMs, apiHits: r.apiHits.length, networkSettleMs: r.networkSettleMs });
    await page.screenshot({ path: path.join(outDir, `warm-${i}.png`) });
  }
  report.cases.warm = {
    wallsMs: walls,
    apiPerEnterCounts: counts,
    stats: stats(walls),
    pathB: counts.every((c) => c === 0),
    pass: p50(walls) != null && p50(walls) <= 800 && counts.every((c) => c === 0),
  };
  log({ case: "warm-summary", ...report.cases.warm });
}

// ETE-05
{
  const netWalls = [];
  const browserWalls = [];
  const readyWalls = [];
  const apiCounts = [];
  for (let i = 0; i < COLD_N; i++) {
    // 关键：先离开，再在 overview 上等 TTL（查询无观察者）
    await leaveSpa(page);
    log({ case: "ETE-05", step: "ttl-wait-on-overview", i, waitMs: TTL_WAIT_MS });
    await sleep(TTL_WAIT_MS);
    forceMissDigestAll();
    await sleep(200);
    const r = await enterSpa(page, { settleGraceMs: 4000 });
    netWalls.push(r.networkSettleMs);
    browserWalls.push(r.wallMs);
    readyWalls.push(r.readyMs);
    apiCounts.push(r.apiHits.length);
    log({
      case: "ETE-05",
      i,
      forceMiss: "ttl_on_overview+digest_touch",
      networkSettleMs: r.networkSettleMs,
      wallMs: r.wallMs,
      readyMs: r.readyMs,
      apiHits: r.apiHits.length,
    });
    await page.screenshot({ path: path.join(outDir, `ete-05-spa-ttl-${i}.png`) });
    await sleep(2000);
  }
  const logs = scrapeLogs("25m");
  writeFileSync(path.join(outDir, "ete-05-docker-logs.txt"), logs.slice(-120).join("\n"));
  const diskScans = logs.filter(
    (l) => /"cacheHit"\s*:\s*false/.test(l) && /"coalesced"\s*:\s*false/.test(l)
  ).length;
  report.cases["ETE-05"] = {
    forceMiss: "ttl_expire_on_overview (≥65s) + digest_mtime_touch; SPA default enter",
    networkSettlesMs: netWalls,
    browserWallsMs: browserWalls,
    readyMs: readyWalls,
    apiPerEnterCounts: apiCounts,
    networkStats: stats(netWalls),
    browserStats: stats(browserWalls),
    diskScansInWindowApprox: diskScans,
    pass:
      p50(netWalls) != null &&
      p50(netWalls) <= 2000 &&
      p50(browserWalls) != null &&
      p50(browserWalls) <= 2500 &&
      apiCounts.every((c) => c >= 8),
  };
  log({ case: "ETE-05-summary", ...report.cases["ETE-05"] });
}

await browser.close();
report.finishedAt = new Date().toISOString();
writeFileSync(path.join(outDir, "report.json"), JSON.stringify(report, null, 2));
console.log("REPORT", path.join(outDir, "report.json"));
console.log(
  "VERDICT",
  JSON.stringify({
    warm: report.cases.warm.pass,
    ete05: report.cases["ETE-05"].pass,
    ete05NetP50: report.cases["ETE-05"].networkStats.p50,
    ete05BrowserP50: report.cases["ETE-05"].browserStats.p50,
    apiCounts: report.cases["ETE-05"].apiPerEnterCounts,
  })
);
