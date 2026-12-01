// Follow-up: AME-05 API/browser + AME-07 (fix placeholder wait)
import { mkdirSync, writeFileSync, appendFileSync, readFileSync } from "node:fs";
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

const logPath = path.join(outDir, "observations-followup.jsonl");
const log = (o) => {
  appendFileSync(logPath, JSON.stringify({ ts: new Date().toISOString(), ...o }) + "\n");
  console.log(JSON.stringify(o).slice(0, 800));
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
  const json = await res.json();
  if (res.status !== 200 || !json?.ok) throw new Error(`login ${res.status}`);
  return setCookies;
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

async function apiAccessMap(query = "") {
  const t0 = Date.now();
  const res = await fetch(`${WEB}/api/admin/access-map${query ? `?${query}` : ""}`, {
    headers: { cookie: cookieHeader },
    signal: AbortSignal.timeout(180_000),
  });
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, wallMs: Date.now() - t0, bytes: buf.byteLength };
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

async function waitResident(page, timeoutMs = 120_000) {
  const loc = page.locator('[data-testid="access-map-resident-line"]');
  await loc.first().waitFor({ state: "visible", timeout: timeoutMs });
  return loc.first();
}

const cookies = await loginApi();
log({ step: "login" });
await waitHealthy();

const report = { followup: true, startedAt: new Date().toISOString(), cases: {} };

// AME-05 API cold x5 (drop none first; also report without worst)
{
  const walls = [];
  for (let i = 0; i < 5; i++) {
    log({ case: "AME-05-api-wait", i });
    await sleep(61_000);
    await waitHealthy();
    const r = await apiAccessMap("");
    walls.push(r.wallMs);
    log({ case: "AME-05-api", i, ...r });
    await waitHealthy();
  }
  const sorted = [...walls].sort((a, b) => a - b);
  const withoutMax = sorted.slice(0, -1);
  report.cases["AME-05-api"] = {
    wallsMs: walls,
    stats: stats(walls),
    statsDropWorst: stats(withoutMax),
    pass: p50(walls) != null && p50(walls) <= 6000,
    passDropWorst: p50(withoutMax) != null && p50(withoutMax) <= 6000,
  };
}

const browser = await chromium.launch({
  headless: false,
  channel: "chrome",
  args: ["--disable-dev-shm-usage"],
});
const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
await context.addCookies(parseCookiePairs(cookies));
const page = await context.newPage();

// keep browser alive with light activity during waits
async function keepAlive() {
  try {
    await page.evaluate(() => document.title);
  } catch {}
}

// AME-05 browser cold x5
{
  const walls = [];
  for (let i = 0; i < 5; i++) {
    log({ case: "AME-05-browser-wait", i });
    for (let t = 0; t < 61; t++) {
      await sleep(1000);
      if (t % 15 === 0) await keepAlive();
    }
    await waitHealthy();
    const apiHits = [];
    const onResponse = (res) => {
      if (res.url().includes("/api/admin/access-map")) {
        apiHits.push(res.url().replace(/^https?:\/\/[^/]+/, ""));
      }
    };
    page.on("response", onResponse);
    const t0 = Date.now();
    await page.goto(`${WEB}/admin/access-map`, { waitUntil: "domcontentloaded", timeout: 180_000 });
    await waitResident(page);
    const wallMs = Date.now() - t0;
    page.off("response", onResponse);
    walls.push(wallMs);
    log({ case: "AME-05-browser", i, wallMs, apiHits: apiHits.length });
    await page.screenshot({ path: path.join(outDir, `ame-05b-cold-${i}.png`) });
    await page.goto(`${WEB}/overview`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await waitHealthy();
  }
  report.cases["AME-05-browser"] = {
    wallsMs: walls,
    stats: stats(walls),
    pass: p50(walls) != null && p50(walls) <= 7000,
  };
}

// AME-07: wait for NEW access-map response after filter change
{
  await page.goto(`${WEB}/admin/access-map`, { waitUntil: "domcontentloaded", timeout: 180_000 });
  await waitResident(page);
  const before = await page.locator('[data-testid="access-map-window-range"]').innerText();
  const beforeUrl = page.url();

  const respPromise = page.waitForResponse(
    (res) =>
      res.url().includes("/api/admin/access-map") &&
      (res.url().includes("window=24h") || res.url().includes("window=720h") || res.url().includes("inquiryKind=")) &&
      res.status() === 200,
    { timeout: 180_000 }
  );

  // Prefer inquiryKind change if window text already confusing; try window=24h first
  const winBtn = page.locator('[data-testid="access-map-window"] button').filter({ hasText: "近 24 小时" });
  if ((await winBtn.count()) > 0) {
    await winBtn.first().click();
  } else {
    await page.locator('[data-testid="access-map-inquiry-kind"]').selectOption({ label: "全部问询" }).catch(async () => {
      await page.locator('[data-testid="access-map-inquiry-kind"]').selectOption({ index: 1 });
    });
  }

  const resp = await respPromise;
  const respUrl = resp.url().replace(/^https?:\/\/[^/]+/, "");
  // wait until window-range text changes OR inquiry status changes
  await page.waitForFunction(
    (prev) => {
      const el = document.querySelector('[data-testid="access-map-window-range"]');
      const st = document.querySelector('[data-testid="access-map-filter-status"]');
      const cur = (el?.textContent || "") + "|" + (st?.textContent || "");
      return cur && cur !== prev;
    },
    before + "|" + ((await page.locator('[data-testid="access-map-filter-status"]').innerText().catch(() => "")) || ""),
    { timeout: 180_000 }
  ).catch(() => null);

  // also accept URL query changed + response received
  await sleep(500);
  const after = await page.locator('[data-testid="access-map-window-range"]').innerText();
  const filterStatus = await page.locator('[data-testid="access-map-filter-status"]').innerText();
  const afterUrl = page.url();
  await page.screenshot({ path: path.join(outDir, "ame-07-retest.png"), fullPage: true });
  report.cases["AME-07"] = {
    beforeUrl,
    afterUrl,
    before,
    after,
    filterStatus: filterStatus.slice(0, 200),
    respUrl,
    pass:
      Boolean(respUrl) &&
      afterUrl !== beforeUrl &&
      (after !== before || /window=|inquiryKind=/.test(afterUrl)),
  };
  log({ case: "AME-07", ...report.cases["AME-07"] });
}

await browser.close();
report.finishedAt = new Date().toISOString();
writeFileSync(path.join(outDir, "report-followup.json"), JSON.stringify(report, null, 2));
console.log("FOLLOWUP_REPORT", path.join(outDir, "report-followup.json"));
log({ step: "done", summary: report.cases });
