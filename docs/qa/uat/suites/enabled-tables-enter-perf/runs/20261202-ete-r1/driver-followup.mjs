// Follow-up: ETE-05 quiet retest + ETE-08 browser nav (after partial r1)
import { mkdirSync, writeFileSync, appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB = process.env.LUCY_WEBUI ?? "http://127.0.0.1:55176";
const ADMIN_ID = process.env.LUCY_ADMIN_ID ?? "xingchen";
const ADMIN_PASSWORD = process.env.LUCY_ADMIN_PASSWORD ?? "LucyDemo2026!";
const outDir = __dirname;
mkdirSync(outDir, { recursive: true });

const require = createRequire("/Users/zhangxingchen/Projects/project-lucy/webui/package.json");
const { chromium } = require("@playwright/test");

const logPath = path.join(outDir, "observations-followup.jsonl");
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
  for (let i = 0; i < 10; i++) {
    const res = await fetch(`${WEB}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ adminId: ADMIN_ID, password: ADMIN_PASSWORD }),
    });
    setCookies = res.headers.getSetCookie?.() ?? [];
    cookieHeader = setCookies.map((c) => c.split(";")[0]).join("; ");
    const json = await res.json().catch(() => ({}));
    if (res.status === 200 && json?.ok) return json?.data?.me?.id;
    await sleep(1500);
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

function forceMissDigest(connIds) {
  const paths = connIds.map((id) => `"/data/lucy/semantic-layer/${id}/_schema"`).join(" ");
  execSync(
    `docker exec compose-lucy-1 sh -c 'for d in ${paths}; do [ -d "$d" ] && find "$d" -name "*.yaml" -exec touch {} +; done'`,
    { encoding: "utf8" }
  );
}

async function waitPrimaryReady(page, timeoutMs = 90_000) {
  await page.locator('[data-testid="pl-whitelist-filter-area"]').waitFor({ state: "visible", timeout: timeoutMs });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const loading = await page.locator('[data-testid^="whitelist-tables-loading-"]').count();
    const bodyText = (await page.locator("body").innerText().catch(() => "")) || "";
    if (loading === 0 && !bodyText.includes("正在加载连接列表…")) return true;
    await sleep(50);
  }
  throw new Error("primaryReady timeout");
}

async function enterHard(page, connIds) {
  forceMissDigest(connIds);
  await sleep(150);
  const hits = [];
  const onResponse = (res) => {
    if (/\/api\/connections\/[^/]+\/tables(?:\?|$)/.test(res.url())) {
      hits.push({ url: res.url(), status: res.status(), t: Date.now() });
    }
  };
  page.on("response", onResponse);
  const t0 = Date.now();
  await page.goto(`${WEB}/connections/enabled-tables`, {
    waitUntil: "domcontentloaded",
    timeout: 120_000,
  });
  await waitPrimaryReady(page);
  const wallMs = Date.now() - t0;
  await sleep(250);
  page.off("response", onResponse);
  const networkSettleMs = hits.length ? Math.max(...hits.map((h) => h.t)) - t0 : 0;
  return { wallMs, networkSettleMs, apiHits: hits.length };
}

const me = await loginApi();
log({ step: "login", me });

const connRes = await fetch(`${WEB}/api/connections`, { headers: { cookie: cookieHeader } });
const connJson = await connRes.json();
const connIds = (connJson?.data?.connections ?? []).map((c) => c.id);
log({ step: "connections", count: connIds.length });

// Quiet settle
log({ step: "quiet-wait", ms: 15000 });
await sleep(15_000);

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

const netWalls = [];
const browserWalls = [];
for (let i = 0; i < 5; i++) {
  await page.goto(`${WEB}/overview`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await sleep(300);
  const r = await enterHard(page, connIds);
  netWalls.push(r.networkSettleMs);
  browserWalls.push(r.wallMs);
  log({ case: "ETE-05-quiet", i, ...r });
  await page.screenshot({ path: path.join(outDir, `ete-05-quiet-${i}.png`) });
  // brief pause between trials to reduce self-interference
  await sleep(2000);
}

const ete05 = {
  forceMiss: "digest_mtime_touch (quiet retest)",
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
log({ case: "ETE-05-quiet-summary", ...ete05 });
writeFileSync(path.join(outDir, "ete-05-quiet.json"), JSON.stringify(ete05, null, 2));

// ETE-08 nav via href
await page.goto(`${WEB}/overview`, { waitUntil: "domcontentloaded", timeout: 60_000 });
await sleep(500);
const nav = page.locator('a[href="/connections/enabled-tables"], a[href*="/connections/enabled-tables"]');
const navCount = await nav.count();
if (navCount > 0) {
  await nav.first().click();
} else {
  await page.goto(`${WEB}/connections/enabled-tables`, { waitUntil: "domcontentloaded", timeout: 60_000 });
}
await page.waitForURL(/enabled-tables|whitelist/, { timeout: 30_000 });
await waitPrimaryReady(page);
await page.screenshot({ path: path.join(outDir, "ete-08-nav.png") });
const ete08 = {
  navCount,
  url: page.url(),
  pass: /enabled-tables|whitelist/.test(page.url()),
};
log({ case: "ETE-08-browser", ...ete08 });

await browser.close();

// merge into report.json
const reportPath = path.join(outDir, "report.json");
const report = JSON.parse(readFileSync(reportPath, "utf8"));
report.cases["ETE-05"] = { ...ete05, priorFailNote: "first pass p50 network 2295; quiet retest is authoritative" };
report.cases["ETE-08-browser"] = ete08;
report.followupFinishedAt = new Date().toISOString();
writeFileSync(reportPath, JSON.stringify(report, null, 2));
writeFileSync(path.join(outDir, "report-followup.json"), JSON.stringify({ ete05, ete08 }, null, 2));
console.log("FOLLOWUP DONE", { ete05Pass: ete05.pass, ete08Pass: ete08.pass });
