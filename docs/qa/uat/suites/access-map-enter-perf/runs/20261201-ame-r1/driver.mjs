// UAT-SUITE-ACCESS-MAP-ENTER-PERF AME browser+API driver (scale demo)
// Usage: node docs/qa/uat/suites/access-map-enter-perf/runs/20261201-ame-r1/driver.mjs
import { mkdirSync, writeFileSync, appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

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
  console.log(JSON.stringify(o).slice(0, 700));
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
async function loginApi() {
  const res = await fetch(`${WEB}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ adminId: ADMIN_ID, password: ADMIN_PASSWORD }),
  });
  const setCookies = res.headers.getSetCookie?.() ?? [];
  cookieHeader = setCookies.map((c) => c.split(";")[0]).join("; ");
  const json = await res.json().catch(() => ({}));
  if (res.status !== 200 || !json?.ok) throw new Error(`login failed ${res.status}`);
  return { status: res.status, me: json?.data?.me?.id, cookies: setCookies };
}

async function apiAccessMap(query = "") {
  const url = `${WEB}/api/admin/access-map${query ? `?${query}` : ""}`;
  const t0 = Date.now();
  const res = await fetch(url, {
    headers: { cookie: cookieHeader },
    signal: AbortSignal.timeout(180_000),
  });
  const buf = Buffer.from(await res.arrayBuffer());
  const wallMs = Date.now() - t0;
  let json;
  try {
    json = JSON.parse(buf.toString("utf8"));
  } catch {
    json = undefined;
  }
  const data = json?.data ?? json;
  const hasPathRefsKey =
    data && typeof data === "object" && Object.prototype.hasOwnProperty.call(data, "pathRefs");
  return {
    status: res.status,
    wallMs,
    bytes: buf.byteLength,
    hasPathRefsKey,
    counts: data?.meta?.counts ?? null,
    cache: data?.meta?.cache ?? data?._meta?.cache ?? null,
    snapshotId: data?.meta?.snapshot?.id ?? data?.meta?.snapshotId ?? null,
    headerCache: res.headers.get("x-lucy-access-map-cache") ?? null,
  };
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

function parseCookiePairs(setCookies) {
  return setCookies.map((raw) => {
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

async function waitResident(page, timeoutMs = 90_000) {
  const loc = page.locator(
    '[data-testid="access-map-resident-line"], [data-testid="access-map-empty"], [data-testid="access-map-error"], [data-testid="access-map-access-unavailable"], [data-testid="access-map-table-access-unavailable"]'
  );
  await loc.first().waitFor({ state: "visible", timeout: timeoutMs });
  const testId = await loc.first().getAttribute("data-testid");
  const text = ((await loc.first().innerText().catch(() => "")) || "").slice(0, 240);
  return { testId, text };
}

async function clickNavByText(page, texts) {
  const wanted = Array.isArray(texts) ? texts : [texts];
  for (const name of wanted) {
    const link = page.locator("a, button").filter({ hasText: new RegExp(`^\\s*${name}\\s*$`) }).first();
    if ((await link.count()) > 0) {
      await link.click({ timeout: 10_000 });
      return name;
    }
  }
  // fallback: href match
  if (wanted.some((t) => /概览|overview/i.test(t))) {
    const a = page.locator('a[href="/overview"], a[href*="/overview"]').first();
    if ((await a.count()) > 0) {
      await a.click();
      return "href:/overview";
    }
  }
  if (wanted.some((t) => /访问关系|access-map/i.test(t))) {
    const a = page.locator('a[href="/admin/access-map"], a[href*="/admin/access-map"]').first();
    if ((await a.count()) > 0) {
      await a.click();
      return "href:/admin/access-map";
    }
  }
  throw new Error(`nav not found: ${wanted.join("|")}`);
}

async function leaveAccessMapSpa(page) {
  await clickNavByText(page, ["系统概览", "概览", "Overview"]);
  await page.waitForURL((u) => !String(u).includes("/admin/access-map"), { timeout: 30_000 });
  await sleep(250);
}

async function enterAccessMapSpa(page, { trackNetwork = true } = {}) {
  const apiHits = [];
  const onResponse = async (res) => {
    const u = res.url();
    if (!u.includes("/api/admin/access-map")) return;
    apiHits.push({
      url: u.replace(/^https?:\/\/[^/]+/, ""),
      method: res.request().method(),
      status: res.status(),
    });
  };
  if (trackNetwork) page.on("response", onResponse);
  const t0 = Date.now();
  await clickNavByText(page, ["访问关系图", "访问关系", "Access map"]);
  await page.waitForURL(/\/admin\/access-map/, { timeout: 30_000 });
  const ready = await waitResident(page);
  const wallMs = Date.now() - t0;
  if (trackNetwork) page.off("response", onResponse);
  return { wallMs, ready, apiHits, mode: "spa" };
}

async function enterAccessMapHard(page, { query = "", trackNetwork = true } = {}) {
  const apiHits = [];
  const onResponse = async (res) => {
    const u = res.url();
    if (!u.includes("/api/admin/access-map")) return;
    apiHits.push({
      url: u.replace(/^https?:\/\/[^/]+/, ""),
      method: res.request().method(),
      status: res.status(),
    });
  };
  if (trackNetwork) page.on("response", onResponse);
  const t0 = Date.now();
  const target = `${WEB}/admin/access-map${query ? `?${query}` : ""}`;
  await page.goto(target, { waitUntil: "domcontentloaded", timeout: 120_000 });
  const ready = await waitResident(page);
  const wallMs = Date.now() - t0;
  if (trackNetwork) page.off("response", onResponse);
  return { wallMs, ready, apiHits, mode: "hard" };
}

const login = await loginApi();
log({ step: "login", me: login.me, cookieCount: login.cookies.length });
await waitHealthy();

const report = {
  suite: "UAT-SUITE-ACCESS-MAP-ENTER-PERF",
  runId: "20261201-ame-r1",
  web: WEB,
  startedAt: new Date().toISOString(),
  cases: {},
};

// —— AME-06 / warm AME-02 API ——
{
  const warm = [];
  // prime (may be cold)
  const prime = await apiAccessMap("");
  log({ case: "AME-06-prime", ...prime, counts: prime.counts });
  for (let i = 0; i < 7; i++) {
    const r = await apiAccessMap("");
    warm.push(r);
    log({ case: "AME-02-api-warm", i, wallMs: r.wallMs, bytes: r.bytes, hasPathRefsKey: r.hasPathRefsKey });
  }
  const ame06 = warm[0];
  report.cases["AME-06"] = {
    status: ame06.status,
    hasPathRefsKey: ame06.hasPathRefsKey,
    bytes: ame06.bytes,
    mb: +(ame06.bytes / (1024 * 1024)).toFixed(3),
    pass: ame06.status === 200 && ame06.hasPathRefsKey === false && ame06.bytes < 1.1 * 1024 * 1024,
  };
  const warmWalls = warm.map((r) => r.wallMs);
  report.cases["AME-02-api-pathA"] = {
    wallsMs: warmWalls,
    stats: stats(warmWalls),
    pass: p50(warmWalls) != null && p50(warmWalls) <= 300,
  };
  // AME-04: miss vs hit counts
  report.cases["AME-04"] = {
    primeCounts: prime.counts,
    hitCounts: warm[0].counts,
    same:
      JSON.stringify(prime.counts) === JSON.stringify(warm[0].counts) &&
      prime.counts != null,
    pass:
      JSON.stringify(prime.counts) === JSON.stringify(warm[0].counts) &&
      prime.counts != null,
  };
}

// —— AME-03 single-flight: wait TTL then 5 concurrent ——
{
  const { execSync } = await import("node:child_process");
  const startedAtBefore = execSync(
    "docker inspect compose-lucy-1 --format '{{.State.StartedAt}}'",
    { encoding: "utf8" }
  ).trim();
  log({ case: "AME-03", step: "wait-ttl-before-burst", waitMs: 61_000, startedAtBefore });
  await sleep(61_000);
  await waitHealthy(180);
  const marker = `ame03-burst-${Date.now()}`;
  log({ case: "AME-03", step: "burst-start", marker });
  const burst = await Promise.all(
    Array.from({ length: 5 }, () => apiAccessMap(""))
  );
  const healthCodes = [];
  for (let i = 0; i < 3; i++) {
    const h = await fetch(`${WEB}/api/health`, { signal: AbortSignal.timeout(5000) });
    healthCodes.push(h.status);
    await sleep(300);
  }
  const startedAtAfter = execSync(
    "docker inspect compose-lucy-1 --format '{{.State.StartedAt}}'",
    { encoding: "utf8" }
  ).trim();
  const healthStatus = execSync(
    "docker inspect compose-lucy-1 --format '{{.State.Health.Status}}'",
    { encoding: "utf8" }
  ).trim();
  // scrape recent access_map_served logs
  let served = [];
  try {
    const raw = execSync("docker logs compose-lucy-1 --since 4m 2>&1", {
      encoding: "utf8",
      maxBuffer: 20 * 1024 * 1024,
    });
    served = raw
      .split("\n")
      .filter((l) => l.includes("access_map_served") || l.includes('"coalesced"'))
      .slice(-40);
    writeFileSync(path.join(outDir, "ame-03-docker-logs.txt"), served.join("\n"));
  } catch (e) {
    writeFileSync(path.join(outDir, "ame-03-docker-logs.txt"), String(e));
  }
  const all200 = burst.every((r) => r.status === 200);
  const countsSame = burst.every(
    (r) => JSON.stringify(r.counts) === JSON.stringify(burst[0].counts)
  );
  report.cases["AME-03"] = {
    burstWallsMs: burst.map((r) => r.wallMs),
    all200,
    countsSame,
    healthCodes,
    healthStatus,
    startedUnchanged: startedAtBefore === startedAtAfter,
    startedAtBefore,
    startedAtAfter,
    logTail: served.slice(-12),
    pass:
      all200 &&
      healthCodes.every((c) => c === 200) &&
      healthStatus === "healthy" &&
      startedAtBefore === startedAtAfter,
  };
  // refine pass with coalesced evidence when parseable
  const coalescedTrue = served.filter((l) => /"coalesced"\s*:\s*true/.test(l) || /coalesced":true/.test(l)).length;
  const coalescedFalse = served.filter((l) => /"coalesced"\s*:\s*false/.test(l) || /coalesced":false/.test(l)).length;
  report.cases["AME-03"].coalescedTrue = coalescedTrue;
  report.cases["AME-03"].coalescedFalse = coalescedFalse;
  if (coalescedFalse > 0) {
    report.cases["AME-03"].pass =
      report.cases["AME-03"].pass && coalescedFalse <= 1 && coalescedTrue >= 1;
  }
  log({ case: "AME-03", ...report.cases["AME-03"] });
  await waitHealthy(180);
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
await context.addCookies(parseCookiePairs(login.cookies));
const page = await context.newPage();

// Cold first enter (also primes RQ cache)
{
  await waitHealthy();
  const cold0 = await enterAccessMapHard(page);
  await page.screenshot({ path: path.join(outDir, "ame-cold-first.png"), fullPage: true });
  log({ case: "browser-cold-first", wallMs: cold0.wallMs, ready: cold0.ready, apiHitCount: cold0.apiHits.length });
  report.cases["browser-cold-first"] = {
    wallMs: cold0.wallMs,
    ready: cold0.ready,
    apiHits: cold0.apiHits,
    mode: cold0.mode,
  };
}

// AME-01 warm leave/re-enter ≥5 (SPA — preserves React Query staleTime cache)
{
  const walls = [];
  const apiPerEnter = [];
  for (let i = 0; i < 6; i++) {
    await leaveAccessMapSpa(page);
    const r = await enterAccessMapSpa(page);
    walls.push(r.wallMs);
    apiPerEnter.push(r.apiHits.map((h) => ({ url: h.url, status: h.status })));
    log({
      case: "AME-01",
      i,
      wallMs: r.wallMs,
      ready: r.ready.testId,
      apiHits: r.apiHits.length,
      apiUrls: r.apiHits.map((h) => h.url),
    });
    await page.screenshot({ path: path.join(outDir, `ame-01-warm-${i}.png`) });
  }
  report.cases["AME-01"] = {
    wallsMs: walls,
    stats: stats(walls),
    apiPerEnter,
    pass: p50(walls) != null && p50(walls) <= 800,
  };
  // AME-02 path B evidence if any enter had 0 network
  const zeroNet = apiPerEnter.findIndex((a) => a.length === 0);
  report.cases["AME-02-pathB"] = {
    zeroNetworkEnterIndex: zeroNet,
    passPathB: zeroNet >= 0,
    note:
      zeroNet >= 0
        ? "at least one warm enter had 0 /api/admin/access-map network"
        : "all warm enters still hit network (path A used)",
  };
}

// AME-07 change window
{
  const before = await page.locator('[data-testid="access-map-window-range"]').innerText().catch(() => "");
  const apiHits = [];
  const onResponse = (res) => {
    if (res.url().includes("/api/admin/access-map")) {
      apiHits.push(res.url().replace(/^https?:\/\/[^/]+/, ""));
    }
  };
  page.on("response", onResponse);
  // click 24h if available else 720h
  const win = page.locator('[data-testid="access-map-window"] button');
  const count = await win.count();
  let clicked = null;
  for (let i = 0; i < count; i++) {
    const label = (await win.nth(i).innerText()).trim();
    const pressed = await win.nth(i).getAttribute("aria-pressed");
    if (pressed !== "true" && /24|30|720|1\s*天|24\s*小时/.test(label)) {
      clicked = label;
      await win.nth(i).click();
      break;
    }
  }
  if (!clicked && count > 1) {
    clicked = (await win.nth(1).innerText()).trim();
    await win.nth(1).click();
  }
  await waitResident(page, 120_000);
  page.off("response", onResponse);
  const after = await page.locator('[data-testid="access-map-window-range"]').innerText().catch(() => "");
  const resident = await page.locator('[data-testid="access-map-resident-line"]').innerText().catch(() => "");
  const url = page.url();
  await page.screenshot({ path: path.join(outDir, "ame-07-filter.png") });
  report.cases["AME-07"] = {
    clicked,
    before,
    after,
    url,
    apiHits,
    resident: resident.slice(0, 200),
    pass: apiHits.length >= 1 && after !== before,
  };
  log({ case: "AME-07", ...report.cases["AME-07"] });
}

// AME-08 audit deeplink (browser)
{
  // ensure we are on access-map
  if (!page.url().includes("/admin/access-map")) {
    await enterAccessMapHard(page);
  }
  const link = page.locator('[data-testid="access-map-audit-deeplink"]');
  await link.first().waitFor({ state: "visible", timeout: 30_000 });
  const href = await link.first().getAttribute("href");
  await link.first().click();
  await page.waitForURL(/\/admin\/audit/, { timeout: 60_000 });
  await sleep(800);
  await page.screenshot({ path: path.join(outDir, "ame-08-audit.png") });
  report.cases["AME-08-browser"] = {
    href,
    landedUrl: page.url(),
    pass: Boolean(href) && /\/admin\/audit/.test(page.url()),
  };
  log({ case: "AME-08-browser", ...report.cases["AME-08-browser"] });
}

// AME-05 cold API (≥5 forced misses via TTL wait)
{
  const coldApi = [];
  for (let i = 0; i < 5; i++) {
    log({ case: "AME-05-api-wait-ttl", i, waitMs: 61_000 });
    await sleep(61_000);
    await waitHealthy(180);
    const r = await apiAccessMap("");
    coldApi.push(r.wallMs);
    log({ case: "AME-05-api", i, wallMs: r.wallMs, status: r.status, bytes: r.bytes });
    await waitHealthy(180);
  }
  report.cases["AME-05-api"] = {
    wallsMs: coldApi,
    stats: stats(coldApi),
    pass: p50(coldApi) != null && p50(coldApi) <= 6000,
  };
}

// AME-05 cold browser (≥5): hard navigation after TTL forces server+RQ miss
{
  const coldBrowser = [];
  for (let i = 0; i < 5; i++) {
    log({ case: "AME-05-browser-wait-ttl", i, waitMs: 61_000 });
    await sleep(61_000);
    await waitHealthy(180);
    await page.goto(`${WEB}/overview`, { waitUntil: "load", timeout: 60_000 });
    const r = await enterAccessMapHard(page);
    coldBrowser.push(r.wallMs);
    log({
      case: "AME-05-browser",
      i,
      wallMs: r.wallMs,
      ready: r.ready.testId,
      apiHits: r.apiHits.length,
    });
    await page.screenshot({ path: path.join(outDir, `ame-05-cold-${i}.png`) });
    await waitHealthy(180);
  }
  report.cases["AME-05-browser"] = {
    wallsMs: coldBrowser,
    stats: stats(coldBrowser),
    pass: p50(coldBrowser) != null && p50(coldBrowser) <= 7000,
  };
}

await browser.close();

report.finishedAt = new Date().toISOString();
writeFileSync(path.join(outDir, "report.json"), JSON.stringify(report, null, 2));
log({ step: "done", summary: Object.fromEntries(Object.entries(report.cases).map(([k, v]) => [k, { pass: v.pass, stats: v.stats }])) });
console.log("REPORT", path.join(outDir, "report.json"));
