// UAT-SUITE-ACCESS-MAP-ENTER-PERF ame-r2 — full API + headed Chrome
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
  console.log(JSON.stringify(o).slice(0, 800));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const p50 = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor((s.length - 1) / 2)];
};
const stats = (a) => {
  if (!a.length) return { n: 0 };
  const s = [...a].sort((x, y) => x - y);
  return {
    n: a.length,
    min: s[0],
    max: s[s.length - 1],
    avg: Math.round(a.reduce((x, y) => x + y, 0) / a.length),
    p50: s[Math.floor((s.length - 1) / 2)],
    p90: s[Math.max(0, Math.floor((s.length - 1) * 0.9))],
  };
};

let cookieHeader = "";
let setCookies = [];
async function loginApi() {
  let lastErr = "";
  for (let attempt = 1; attempt <= 6; attempt++) {
    const res = await fetch(`${WEB}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ adminId: ADMIN_ID, password: ADMIN_PASSWORD }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.status === 200 && json?.ok) {
      setCookies = res.headers.getSetCookie?.() ?? [];
      cookieHeader = setCookies.map((c) => c.split(";")[0]).join("; ");
      return json?.data?.me?.id;
    }
    lastErr = `login ${res.status} ${json?.error?.code ?? json?.error ?? ""}`;
    log({ step: "login-retry", attempt, lastErr });
    // 429 / transient: exponential backoff
    await sleep(Math.min(120_000, 15_000 * attempt));
  }
  throw new Error(lastErr || "login failed");
}

async function waitHealthy(maxSec = 180) {
  for (let i = 0; i < maxSec; i++) {
    try {
      const st = execSync("docker inspect compose-lucy-1 --format '{{.State.Health.Status}}'", {
        encoding: "utf8",
      }).trim();
      const h = await fetch(`${WEB}/api/health`, { signal: AbortSignal.timeout(3000) });
      if (st === "healthy" && h.status === 200) return true;
    } catch {}
    await sleep(1000);
  }
  return false;
}

async function apiAccessMap(query = "", retried = false) {
  const t0 = Date.now();
  const res = await fetch(`${WEB}/api/admin/access-map${query ? `?${query}` : ""}`, {
    headers: { cookie: cookieHeader },
    signal: AbortSignal.timeout(180_000),
  });
  if (res.status === 401 && !retried) {
    await loginApi();
    return apiAccessMap(query, true);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  let json;
  try {
    json = JSON.parse(buf.toString("utf8"));
  } catch {
    json = undefined;
  }
  const data = json?.data ?? json;
  return {
    status: res.status,
    wallMs: Date.now() - t0,
    bytes: buf.byteLength,
    hasPathRefsKey: data && typeof data === "object" && Object.prototype.hasOwnProperty.call(data, "pathRefs"),
    counts: data?.meta?.counts ?? null,
  };
}

function parseCookiePairs(rawList) {
  return rawList.map((raw) => {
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

async function waitResident(page, timeoutMs = 180_000) {
  const loc = page.locator(
    '[data-testid="access-map-resident-line"], [data-testid="access-map-error"], [data-testid="access-map-empty"], [data-testid="access-map-access-unavailable"], [data-testid="access-map-table-access-unavailable"]'
  );
  await loc.first().waitFor({ state: "visible", timeout: timeoutMs });
  return loc.first();
}

async function clickNav(page, texts) {
  for (const name of texts) {
    const link = page.locator("a").filter({ hasText: new RegExp(`^\\s*${name}\\s*$`) }).first();
    if ((await link.count()) > 0) {
      await link.click({ timeout: 10_000 });
      return name;
    }
  }
  const href =
    texts.some((t) => /概览/.test(t))
      ? 'a[href="/overview"]'
      : 'a[href="/admin/access-map"]';
  await page.locator(href).first().click();
  return href;
}

async function ensureLogin() {
  const id = await loginApi();
  log({ step: "login", me: id });
  return id;
}

await ensureLogin();
await waitHealthy();

const report = {
  suite: "UAT-SUITE-ACCESS-MAP-ENTER-PERF",
  runId: "20261202-ame-r2",
  web: WEB,
  startedAt: new Date().toISOString(),
  cases: {},
};

// —— AME-06 / AME-04 / warm AME-02 ——
{
  const prime = await apiAccessMap("");
  log({ case: "AME-06-prime", ...prime });
  const warm = [];
  for (let i = 0; i < 7; i++) warm.push(await apiAccessMap(""));
  const warmWalls = warm.map((r) => r.wallMs);
  report.cases["AME-06"] = {
    status: prime.status,
    hasPathRefsKey: prime.hasPathRefsKey,
    bytes: prime.bytes,
    mb: +(prime.bytes / (1024 * 1024)).toFixed(3),
    pass: prime.status === 200 && prime.hasPathRefsKey === false && prime.bytes < 1.1 * 1024 * 1024,
  };
  report.cases["AME-02-api-pathA"] = {
    wallsMs: warmWalls,
    stats: stats(warmWalls),
    pass: p50(warmWalls) != null && p50(warmWalls) <= 300,
  };
  report.cases["AME-04"] = {
    primeCounts: prime.counts,
    hitCounts: warm[0].counts,
    pass: JSON.stringify(prime.counts) === JSON.stringify(warm[0].counts) && prime.counts != null,
  };
  log({ case: "AME-06", ...report.cases["AME-06"] });
  log({ case: "AME-02-api", ...report.cases["AME-02-api-pathA"] });
}

// —— AME-03 ——
{
  const startedAtBefore = execSync(
    "docker inspect compose-lucy-1 --format '{{.State.StartedAt}}'",
    { encoding: "utf8" }
  ).trim();
  log({ case: "AME-03", step: "wait-ttl", waitMs: 65_000 });
  await sleep(65_000);
  await waitHealthy();
  const markerMs = Date.now();
  const burst = await Promise.all(Array.from({ length: 5 }, () => apiAccessMap("")));
  log({
    case: "AME-03-burst-detail",
    rows: burst.map((r) => ({ status: r.status, wallMs: r.wallMs, bytes: r.bytes })),
  });
  const healthCodes = [];
  for (let i = 0; i < 3; i++) {
    healthCodes.push((await fetch(`${WEB}/api/health`, { signal: AbortSignal.timeout(5000) })).status);
    await sleep(200);
  }
  // wait container healthy if build blocked health briefly
  await waitHealthy(120);
  const startedAtAfter = execSync(
    "docker inspect compose-lucy-1 --format '{{.State.StartedAt}}'",
    { encoding: "utf8" }
  ).trim();
  const healthStatus = execSync(
    "docker inspect compose-lucy-1 --format '{{.State.Health.Status}}'",
    { encoding: "utf8" }
  ).trim();
  let served = [];
  try {
    const raw = execSync("docker logs compose-lucy-1 --since 3m 2>&1", {
      encoding: "utf8",
      maxBuffer: 20 * 1024 * 1024,
    });
    served = raw
      .split("\n")
      .filter((l) => l.includes("access_map_served"))
      .filter((l) => {
        const m = l.match(/"time"\s*:\s*(\d+)/);
        // pino time is epoch ms; keep near marker (allow clock skew inside container)
        if (!m) return true;
        const t = Number(m[1]);
        return Math.abs(t - markerMs) < 120_000 || t >= markerMs - 5_000;
      })
      .slice(-20);
    writeFileSync(path.join(outDir, "ame-03-docker-logs.txt"), served.join("\n"));
  } catch (e) {
    writeFileSync(path.join(outDir, "ame-03-docker-logs.txt"), String(e));
  }
  const coalescedTrue = served.filter((l) => /"coalesced"\s*:\s*true/.test(l)).length;
  const builders = served.filter(
    (l) =>
      /"fromCache"\s*:\s*false/.test(l) &&
      /"coalesced"\s*:\s*false/.test(l) &&
      /"buildDurationMs"\s*:\s*[1-9]/.test(l)
  ).length;
  const all200 = burst.every((r) => r.status === 200);
  // single-flight evidence: either log 1 builder+coalesced, or all walls within 500ms of each other after a long miss
  const walls = burst.map((r) => r.wallMs);
  const wallSpread = Math.max(...walls) - Math.min(...walls);
  const looksCoalesced = walls.every((w) => w > 500) && wallSpread <= 1500;
  report.cases["AME-03"] = {
    burstWallsMs: walls,
    statuses: burst.map((r) => r.status),
    all200,
    healthCodes,
    healthStatus,
    startedUnchanged: startedAtBefore === startedAtAfter,
    coalescedTrue,
    builders,
    wallSpread,
    looksCoalesced,
    pass:
      all200 &&
      healthCodes.every((c) => c === 200) &&
      healthStatus === "healthy" &&
      startedAtBefore === startedAtAfter &&
      (builders <= 1 || looksCoalesced),
  };
  log({ case: "AME-03", ...report.cases["AME-03"] });
  await waitHealthy();
}

await waitHealthy();
const browser = await chromium.launch({
  headless: false,
  channel: "chrome",
  args: ["--disable-dev-shm-usage"],
});
const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
await context.addCookies(parseCookiePairs(setCookies));
const page = await context.newPage();
const keepAlive = async () => {
  try {
    await page.evaluate(() => document.title);
  } catch {}
};

// cold first + AME-01 warm SPA
{
  await waitHealthy();
  const apiHits0 = [];
  const on0 = (res) => {
    if (res.url().includes("/api/admin/access-map")) apiHits0.push(res.url());
  };
  page.on("response", on0);
  const t0 = Date.now();
  try {
    await page.goto(`${WEB}/admin/access-map`, { waitUntil: "domcontentloaded", timeout: 180_000 });
    await waitResident(page);
  } catch (e) {
    await page.screenshot({ path: path.join(outDir, "ame-cold-first-FAIL.png"), fullPage: true }).catch(() => {});
    log({ case: "browser-cold-first-error", err: String(e).slice(0, 400), url: page.url() });
    throw e;
  }
  const coldFirstMs = Date.now() - t0;
  page.off("response", on0);
  await page.screenshot({ path: path.join(outDir, "ame-cold-first.png"), fullPage: true });
  log({ case: "browser-cold-first", wallMs: coldFirstMs, apiHits: apiHits0.length });
  report.cases["browser-cold-first"] = { wallMs: coldFirstMs, apiHits: apiHits0.length };

  const walls = [];
  const apiPerEnter = [];
  for (let i = 0; i < 6; i++) {
    await clickNav(page, ["系统概览", "概览"]);
    await page.waitForURL((u) => !String(u).includes("/admin/access-map"), { timeout: 30_000 });
    await sleep(250);
    const hits = [];
    const on = (res) => {
      if (res.url().includes("/api/admin/access-map")) hits.push(res.url().replace(/^https?:\/\/[^/]+/, ""));
    };
    page.on("response", on);
    const t = Date.now();
    await clickNav(page, ["访问关系图"]);
    await page.waitForURL(/\/admin\/access-map/, { timeout: 30_000 });
    await waitResident(page);
    const wallMs = Date.now() - t;
    page.off("response", on);
    walls.push(wallMs);
    apiPerEnter.push(hits);
    log({ case: "AME-01", i, wallMs, apiHits: hits.length, apiUrls: hits });
    await page.screenshot({ path: path.join(outDir, `ame-01-warm-${i}.png`) });
  }
  report.cases["AME-01"] = {
    wallsMs: walls,
    stats: stats(walls),
    apiPerEnter,
    pass: p50(walls) != null && p50(walls) <= 800,
  };
  const zeroNet = apiPerEnter.findIndex((a) => a.length === 0);
  report.cases["AME-02-pathB"] = {
    zeroNetworkEnterIndex: zeroNet,
    passPathB: zeroNet >= 0,
    pass: zeroNet >= 0 || report.cases["AME-02-api-pathA"].pass,
  };
  log({ case: "AME-01", ...report.cases["AME-01"] });
}

// AME-07 — wait for new response (not placeholder)
{
  const before = await page.locator('[data-testid="access-map-window-range"]').innerText();
  const beforeUrl = page.url();
  const respPromise = page.waitForResponse(
    (res) =>
      res.url().includes("/api/admin/access-map") &&
      res.url().includes("window=24h") &&
      res.status() === 200,
    { timeout: 180_000 }
  );
  await page.locator('[data-testid="access-map-window"] button').filter({ hasText: "近 24 小时" }).click();
  const resp = await respPromise;
  await page.waitForFunction(
    (prev) => {
      const el = document.querySelector('[data-testid="access-map-window-range"]');
      return el && el.textContent && el.textContent !== prev;
    },
    before,
    { timeout: 180_000 }
  );
  const after = await page.locator('[data-testid="access-map-window-range"]').innerText();
  const afterUrl = page.url();
  await page.screenshot({ path: path.join(outDir, "ame-07-filter.png"), fullPage: true });
  report.cases["AME-07"] = {
    before,
    after,
    beforeUrl,
    afterUrl,
    respUrl: resp.url().replace(/^https?:\/\/[^/]+/, ""),
    pass: after !== before && afterUrl.includes("window=24h"),
  };
  log({ case: "AME-07", ...report.cases["AME-07"] });
}

// AME-08 browser deeplink
{
  if (!page.url().includes("/admin/access-map")) {
    await page.goto(`${WEB}/admin/access-map`, { waitUntil: "domcontentloaded", timeout: 180_000 });
    await waitResident(page);
  }
  const link = page.locator('[data-testid="access-map-audit-deeplink"]');
  await link.first().waitFor({ state: "visible", timeout: 30_000 });
  const href = await link.first().getAttribute("href");
  await link.first().click();
  await page.waitForURL(/\/admin\/audit/, { timeout: 60_000 });
  await page.screenshot({ path: path.join(outDir, "ame-08-audit.png") });
  report.cases["AME-08-browser"] = {
    href,
    landedUrl: page.url(),
    pass: Boolean(href) && /\/admin\/audit/.test(page.url()),
  };
  log({ case: "AME-08-browser", ...report.cases["AME-08-browser"] });
}

// AME-05 cold API
{
  const walls = [];
  for (let i = 0; i < 5; i++) {
    log({ case: "AME-05-api-wait", i });
    for (let t = 0; t < 61; t++) {
      await sleep(1000);
      if (t % 20 === 0) await keepAlive();
    }
    await waitHealthy();
    const r = await apiAccessMap("");
    walls.push(r.wallMs);
    log({ case: "AME-05-api", i, wallMs: r.wallMs, status: r.status, bytes: r.bytes });
    await waitHealthy();
  }
  report.cases["AME-05-api"] = {
    wallsMs: walls,
    stats: stats(walls),
    pass: p50(walls) != null && p50(walls) <= 6000,
  };
}

// AME-05 cold browser
{
  const walls = [];
  for (let i = 0; i < 5; i++) {
    log({ case: "AME-05-browser-wait", i });
    for (let t = 0; t < 61; t++) {
      await sleep(1000);
      if (t % 20 === 0) await keepAlive();
    }
    await waitHealthy();
    const hits = [];
    const on = (res) => {
      if (res.url().includes("/api/admin/access-map")) hits.push(1);
    };
    page.on("response", on);
    const t0 = Date.now();
    await page.goto(`${WEB}/admin/access-map`, { waitUntil: "domcontentloaded", timeout: 180_000 });
    await waitResident(page);
    const wallMs = Date.now() - t0;
    page.off("response", on);
    walls.push(wallMs);
    log({ case: "AME-05-browser", i, wallMs, apiHits: hits.length });
    await page.screenshot({ path: path.join(outDir, `ame-05-cold-${i}.png`) });
    await page.goto(`${WEB}/overview`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await waitHealthy();
  }
  report.cases["AME-05-browser"] = {
    wallsMs: walls,
    stats: stats(walls),
    pass: p50(walls) != null && p50(walls) <= 7000,
  };
  report.cases["AME-05"] = {
    pass: report.cases["AME-05-api"].pass && report.cases["AME-05-browser"].pass,
    api: report.cases["AME-05-api"],
    browser: report.cases["AME-05-browser"],
  };
}

await browser.close();
report.finishedAt = new Date().toISOString();
const summary = Object.fromEntries(
  Object.entries(report.cases).map(([k, v]) => [k, { pass: v.pass, stats: v.stats }])
);
report.summary = summary;
writeFileSync(path.join(outDir, "report.json"), JSON.stringify(report, null, 2));
log({ step: "done", summary });
console.log("REPORT", path.join(outDir, "report.json"));
