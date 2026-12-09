#!/usr/bin/env node
// Foreground Chrome 1920x1080: open Agent / Role / Token pages <rounds> times each, read-only.
// Usage: node webui-pages.mjs <label> <rounds>   Env: LUCY_DEMO_WEBUI_HOST_PORT, COOKIE_FILE.
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
const require = createRequire("/Users/zhangxingchen/Projects/project-lucy/webui/package.json");
const { chromium } = require("playwright");
const [label, roundsArg = "3"] = process.argv.slice(2);
const BASE = `http://127.0.0.1:${process.env.LUCY_DEMO_WEBUI_HOST_PORT}`;
const outDir = process.env.OUT_DIR || path.dirname(new URL(import.meta.url).pathname);
const cookieText = readFileSync(process.env.COOKIE_FILE, "utf8").trim();
const eq = cookieText.indexOf("=");
const browser = await chromium.launch({ headless: false, channel: "chrome" });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
await ctx.addCookies([{ name: cookieText.slice(0, eq), value: cookieText.slice(eq + 1), domain: "127.0.0.1", path: "/" }]);
const page = await ctx.newPage();
page.setDefaultTimeout(60_000);
const reqs = [];
const byReq = new Map();
page.on("request", (req) => {
  const url = new URL(req.url());
  if (!url.pathname.startsWith("/api/admin/") || url.pathname.startsWith("/api/admin/ui-usage/")) return;
  const e = { t: Date.now(), method: req.method(), path: url.pathname + url.search };
  reqs.push(e); byReq.set(req, e);
});
page.on("requestfinished", async (req) => {
  const e = byReq.get(req); if (!e) return;
  const res = await req.response();
  e.status = res?.status(); e.ms = Math.round(req.timing().responseEnd);
  if (res && e.status !== 200) {
    const h = res.headers();
    e.retryAfter = h["retry-after"];
    e.body = (await res.text().catch(() => "")).slice(0, 300);
  }
});
page.on("requestfailed", (req) => { const e = byReq.get(req); if (e) e.failed = req.failure()?.errorText; });
const rows = [];
for (let i = 1; i <= Number(roundsArg); i++) {
  for (const [name, route] of [["agents", "/admin/agents"], ["roles", "/admin/roles"], ["tokens", "/admin/tokens"]]) {
    const t0 = Date.now();
    let visibleMs = null, error = null;
    try {
      await page.goto(BASE + route, { waitUntil: "commit" });
      await page.locator("table tbody tr").first().waitFor();
      visibleMs = Date.now() - t0;
    } catch (e) { error = String(e.message).split("\n")[0]; }
    await page.waitForLoadState("networkidle").catch(() => {});
    rows.push({ page: name, round: i, t0, visibleMs, error });
  }
}
await browser.close();
for (let i = 0; i < rows.length; i++) {
  const end = rows[i + 1]?.t0 ?? Infinity;
  rows[i].api = reqs.filter((r) => r.t >= rows[i].t0 && r.t < end).map(({ t, ...r }) => r);
  rows[i].startedAt = new Date(rows[i].t0).toISOString();
  delete rows[i].t0;
}
writeFileSync(path.join(outDir, `webui-pages-${label}.json`), JSON.stringify(rows, null, 2));
for (const r of rows) console.log(`${r.page}#${r.round} visible=${r.visibleMs ?? "ERR " + r.error}ms`, r.api.map((a) => `${a.status ?? a.failed}:${a.path.replace(/\?.*/, "")}:${a.ms ?? "-"}ms`).join(" "));
