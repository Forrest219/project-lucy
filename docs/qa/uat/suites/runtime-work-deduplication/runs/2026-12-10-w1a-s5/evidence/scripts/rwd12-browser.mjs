#!/usr/bin/env node
// RWD-12 step 2 (browser part): foreground Chrome 1920x1080, admin session.
// Tokens page, Agent list with the three statistics ranges, then one Agent detail.
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
const require = createRequire("/Users/zhangxingchen/Projects/project-lucy/webui/package.json");
const { chromium } = require("playwright");
const BASE = `http://127.0.0.1:${process.env.LUCY_DEMO_WEBUI_HOST_PORT}`;
const outDir = process.env.OUT_DIR || path.dirname(new URL(import.meta.url).pathname);
const detailId = process.argv[2] ?? "uat_w1a_a";
const [cname, cvalue] = readFileSync("/tmp/w1a-cookie", "utf8").split("=");
const browser = await chromium.launch({ headless: false, channel: "chrome" });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
await ctx.addCookies([{ name: cname, value: cvalue, domain: "127.0.0.1", path: "/" }]);
const page = await ctx.newPage();
page.setDefaultTimeout(90_000);
const reqs = [];
const byReq = new Map();
page.on("request", (req) => {
  const url = new URL(req.url());
  if (!url.pathname.startsWith("/api/admin/") || url.pathname.startsWith("/api/admin/ui-usage/")) return;
  const entry = { t: Date.now(), method: req.method(), path: url.pathname + url.search };
  reqs.push(entry);
  byReq.set(req, entry);
});
page.on("requestfinished", async (req) => {
  const entry = byReq.get(req);
  if (!entry) return;
  const res = await req.response();
  entry.status = res?.status();
  entry.ms = Math.round(req.timing().responseEnd);
  try {
    const body = await res.json();
    entry.ok = body?.ok;
    if (body?.error?.code) entry.error = body.error.code;
    const d = body?.data;
    if (d?.statistics || d?.stats || d?.summary) entry.statsKeys = Object.keys(d.statistics ?? d.stats ?? d.summary).slice(0, 10);
    if (d?.range) entry.range = d.range;
  } catch { /* non-JSON */ }
});
page.on("requestfailed", (req) => { const e = byReq.get(req); if (e) e.failed = req.failure()?.errorText; });
const report = { at: new Date().toISOString(), viewport: "1920x1080", headless: false, channel: "chrome", steps: [] };
const kpi = async (label) => {
  const card = page.getByText(label, { exact: true }).first().locator("xpath=ancestor::div[2]");
  return (await card.innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 80);
};
const step = async (name, fn, after) => {
  const t0 = Date.now();
  await fn();
  const visibleMs = Date.now() - t0;
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(1500);
  const extra = after ? await after() : undefined;
  report.steps.push({ name, t0, visibleMs, extra });
  await page.screenshot({ path: path.join(outDir, `rwd12-${name}.png`) });
};

await step("tokens", async () => {
  await page.goto(`${BASE}/admin/tokens`, { waitUntil: "commit" });
  await page.locator("table tbody tr").first().waitFor();
});
await step("agents", async () => {
  await page.goto(`${BASE}/admin/agents`, { waitUntil: "commit" });
  await page.locator("table tbody tr").first().waitFor();
}, async () => ({ url: page.url(), callsCard: await kpi("近 30 天业务调用量") }));
for (const [label, range, days] of [["近 7 天", "7d", 7], ["近 14 天", "14d", 14], ["近 30 天", "30d", 30]]) {
  await step(`agents-${range}`, async () => {
    const loaded = page.waitForResponse((r) => r.url().includes(`/api/admin/agents?range=${range}`));
    await page.getByRole("tab", { name: label }).click();
    await page.getByTestId("data-grid-sort-usageCallsLast7d").filter({ hasText: label }).waitFor();
    await (await loaded).finished();
    await page.waitForFunction(() => !document.querySelector("[aria-busy='true']"));
  }, async () => ({ url: page.url(), callsCard: await kpi(`近 ${days} 天业务调用量`), activeCard: await kpi(`近 ${days} 天活跃 Agent`) }));
}
await step("agent-detail", async () => {
  await page.goto(`${BASE}/admin/agents/${encodeURIComponent(detailId)}`, { waitUntil: "commit" });
  await page.getByRole("tab", { name: "基本信息" }).waitFor();
}, async () => ({ url: page.url() }));
await browser.close();
for (let i = 0; i < report.steps.length; i++) {
  const s = report.steps[i];
  const end = report.steps[i + 1]?.t0 ?? Infinity;
  s.api = reqs.filter((r) => r.t >= s.t0 && r.t < end).map(({ t, ...r }) => ({ atMs: t - s.t0, ...r }));
}
writeFileSync(path.join(outDir, "rwd12-browser.json"), JSON.stringify(report, null, 2));
for (const s of report.steps) console.log(`${s.name} visible=${s.visibleMs}ms ${JSON.stringify(s.extra ?? {})}\n   `, s.api.map((a) => `${a.status ?? a.failed ?? "?"} ${a.method} ${a.path} ${a.ms ?? "-"}ms${a.error ? " " + a.error : ""}`).join("\n    "));
