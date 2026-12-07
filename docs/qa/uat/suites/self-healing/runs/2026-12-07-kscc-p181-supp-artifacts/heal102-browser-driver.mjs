// UAT-SUITE-SELF-HEAL 补证跑次（2026-12-07）：自愈恢复后真实前台 Chrome 页面就绪 / API 耗时分列。
// 用法：node heal102-browser-driver.mjs <outDir>
import { mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const outDir = process.argv[2] ?? process.cwd();
mkdirSync(outDir, { recursive: true });
const WEB = "http://127.0.0.1:55217";
const ADMIN_ID = process.env.LUCY_ADMIN_ID ?? "uat_runner";
const ADMIN_PASSWORD = process.env.LUCY_ADMIN_PASSWORD ?? "";

const require = createRequire("/Users/zhangxingchen/Projects/project-lucy/webui/package.json");
const { chromium } = require("@playwright/test");

const log = (o) => {
  appendFileSync(path.join(outDir, "browser-observations.jsonl"), JSON.stringify({ ts: new Date().toISOString(), ...o }) + "\n");
  console.log(JSON.stringify(o).slice(0, 400));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// —— 1. 真实前台登录（真实 Chrome UI 表单提交，非纯 cookie 注入）——
const browser = await chromium.launch({ headless: false, channel: "chrome", args: ["--disable-dev-shm-usage"] });
const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, baseURL: WEB });
const page = await context.newPage();
const loginT0 = Date.now();
await page.goto(`${WEB}/login`, { waitUntil: "domcontentloaded", timeout: 60_000 });
await page.locator('input[autocomplete="username"]').fill(ADMIN_ID);
await page.locator("#login-password").fill(ADMIN_PASSWORD);
await page.getByRole("button", { name: "登录", exact: true }).click();
await page.waitForURL((u) => !String(u).includes("/login"), { timeout: 60_000 });
await sleep(800); // 让登录后首屏渲染完成再开始计时采样
log({ step: "ui-login", wallMs: Date.now() - loginT0, landedOn: page.url() });

// —— 2. 计时采样：hard goto + 同窗 /api/* 响应计时 ——
function attachApiTracker(p, t0) {
  const hits = [];
  const pending = new Map(); // Request -> 发出时刻（宿主钟壁钟差）
  const onRequest = (req) => {
    const u = req.url();
    if (!u.startsWith(WEB) || !u.includes("/api/")) return;
    pending.set(req, Date.now() - t0);
  };
  const onResponse = (res) => {
    const u = res.url();
    if (!u.startsWith(WEB) || !u.includes("/api/")) return;
    const sentOffset = pending.get(res.request());
    pending.delete(res.request());
    let timingResponseEndMs = null;
    try {
      const t = res.request().timing();
      // Playwright：responseEnd 已是相对 startTime 的毫秒值，勿再减 startTime。
      if (t && Number.isFinite(t.responseEnd)) timingResponseEndMs = Math.max(0, Math.round(t.responseEnd));
    } catch {}
    hits.push({
      url: u.replace(/^https?:\/\/[^/]+/, ""),
      status: res.status(),
      // 主口径：宿主钟 request→response 壁钟差；辅口径：Playwright timing.responseEnd（亚毫秒取整可能为 0）
      wallMs: sentOffset != null ? Math.max(0, Date.now() - t0 - sentOffset) : null,
      timingResponseEndMs,
      offsetMsFromNavStart: sentOffset ?? null,
    });
  };
  p.on("request", onRequest);
  p.on("response", onResponse);
  return { hits, detach: () => { p.off("request", onRequest); p.off("response", onResponse); } };
}

async function samplePage(p, route, readySelector, label, sampleIdx) {
  const t0 = Date.now();
  const tracker = attachApiTracker(p, t0);
  await p.goto(`${WEB}${route}`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  const readyEl = p.locator(readySelector).first();
  await readyEl.waitFor({ state: "visible", timeout: 90_000 });
  const wallMs = Date.now() - t0;
  await sleep(300); // 同窗网络收尾
  tracker.detach();
  const apiHits = tracker.hits;
  const shot = path.join(outDir, `${label}-sample${sampleIdx}.png`);
  await p.screenshot({ path: shot, fullPage: false });
  return { route, readySelector, wallMs, apiHits, screenshot: path.basename(shot) };
}

const samples = { overview: [], catalog: [] };
for (let i = 0; i < 3; i++) {
  const r = await samplePage(page, "/overview", '[data-testid="ops-service-health-summary"]', "overview", i);
  samples.overview.push(r);
  log({ step: "sample", page: "overview", i, wallMs: r.wallMs, apiCount: r.apiHits.length });
}
for (let i = 0; i < 3; i++) {
  const r = await samplePage(page, "/catalog", '[data-testid="catalog-table"]', "catalog", i);
  const rows = await page.locator('[data-testid^="catalog-row-"]').count();
  r.catalogRowsVisible = rows;
  samples.catalog.push(r);
  log({ step: "sample", page: "catalog", i, wallMs: r.wallMs, apiCount: r.apiHits.length, catalogRows: rows });
}

const median = (arr) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)];
};

// 同窗 API 关键路径耗时（/api/sources、/api/project 等）
function apiTimingTable(list) {
  const byUrl = {};
  for (const s of list) {
    for (const h of s.apiHits) {
      const key = h.url.split("?")[0];
      (byUrl[key] ??= []).push({ status: h.status, wallMs: h.wallMs, timingResponseEndMs: h.timingResponseEndMs, page: s.route });
    }
  }
  return Object.fromEntries(
    Object.entries(byUrl).map(([k, v]) => [
      k,
      { n: v.length, statuses: [...new Set(v.map((x) => x.status))], wallMs: v.map((x) => x.wallMs), medianWallMs: median(v.map((x) => x.wallMs).filter((x) => x != null)) },
    ])
  );
}

const report = {
  suite: "UAT-SUITE-SELF-HEAL",
  runId: "2026-12-07-kscc-p181-supp",
  web: WEB,
  viewport: { width: 1920, height: 1080 },
  headless: false,
  channel: "chrome",
  loginMode: "real-ui-form",
  pageReadyCriterion: {
    overview: '[data-testid="ops-service-health-summary"] visible',
    catalog: '[data-testid="catalog-table"] visible（语义资产表列表可见）',
  },
  samples,
  pageReadyWallMs: {
    overview: samples.overview.map((s) => s.wallMs),
    catalog: samples.catalog.map((s) => s.wallMs),
  },
  pageReadyMedianMs: {
    overview: median(samples.overview.map((s) => s.wallMs)),
    catalog: median(samples.catalog.map((s) => s.wallMs)),
  },
  apiTimingTable: apiTimingTable([...samples.overview, ...samples.catalog]),
  catalogRowsVisible: samples.catalog.map((s) => s.catalogRowsVisible),
};
writeFileSync(path.join(outDir, "browser-timing.json"), JSON.stringify(report, null, 2));
await browser.close();
console.log("REPORT", path.join(outDir, "browser-timing.json"));
