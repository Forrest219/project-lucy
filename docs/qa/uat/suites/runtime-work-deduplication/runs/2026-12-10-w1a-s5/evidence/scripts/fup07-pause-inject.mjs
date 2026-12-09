#!/usr/bin/env node
// FUP-07 deterministic pause injection: drop the supervisor's admission-pause marker for HOLD s while the
// foreground page loads; expect notice "服务忙碌，正在自动重试…" then self-heal without manual retry.
// Usage: node fup07-pause-inject.mjs <label> <holdSeconds>  Env: LUCY_DEMO_WEBUI_HOST_PORT, COOKIE_FILE, UAT_LUCY_CONTAINER.
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
const require = createRequire("/Users/zhangxingchen/Projects/project-lucy/webui/package.json");
const { chromium } = require("playwright");
const [label, holdArg = "20"] = process.argv.slice(2);
const HOLD = Number(holdArg) * 1000;
const BASE = `http://127.0.0.1:${process.env.LUCY_DEMO_WEBUI_HOST_PORT}`;
const C = process.env.UAT_LUCY_CONTAINER;
const MARK = "/data/lucy/.ktx-ui/lucy-control-plane.admission-pause";
const sh = (cmd) => execFileSync("docker", ["exec", "-u", "lucy", C, "sh", "-c", cmd], { encoding: "utf8" });
const cookieText = readFileSync(process.env.COOKIE_FILE, "utf8").trim();
const eq = cookieText.indexOf("=");
const browser = await chromium.launch({ headless: false, channel: "chrome" });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
await ctx.addCookies([{ name: cookieText.slice(0, eq), value: cookieText.slice(eq + 1), domain: "127.0.0.1", path: "/" }]);
const page = await ctx.newPage();
page.setDefaultTimeout(90_000);
const reqs = [];
page.on("response", (res) => {
  const u = new URL(res.url());
  if (u.pathname.startsWith("/api/admin/") && !u.pathname.includes("ui-usage")) reqs.push({ t: Date.now(), status: res.status(), path: u.pathname });
});
const outDir = process.env.OUT_DIR || path.dirname(new URL(import.meta.url).pathname);
const rows = [];
for (const [name, route] of [["agents", "/admin/agents"], ["roles", "/admin/roles"], ["tokens", "/admin/tokens"]]) {
  sh(`echo '{"paused":true,"reason":"uat-inject"}' > ${MARK}`);
  const t0 = Date.now();
  const mark = reqs.length;
  await page.goto(BASE + route, { waitUntil: "commit" });
  let noticeAtMs = null, clicked = false;
  try {
    await page.getByTestId("capacity-busy-notice").first().waitFor({ timeout: 15_000 });
    noticeAtMs = Date.now() - t0;
  } catch {}
  const rest = HOLD - (Date.now() - t0);
  if (rest > 0) await new Promise((r) => setTimeout(r, rest));
  sh(`rm -f ${MARK}`);
  const releasedAt = Date.now() - t0;
  let visibleMs = null, error = null;
  try { await page.locator("table tbody tr").first().waitFor(); visibleMs = Date.now() - t0; } catch (e) { error = String(e.message).split("\n")[0]; }
  const noticeGone = (await page.getByTestId("capacity-busy-notice").count()) === 0;
  const mine = reqs.slice(mark).filter((r) => r.path === `/api/admin/${name}`);
  await page.screenshot({ path: path.join(path.dirname(new URL(import.meta.url).pathname), `fup07-inject-${label}-${name}.png`) });
  rows.push({ page: name, holdMs: HOLD, noticeAtMs, releasedAtMs: releasedAt, visibleMs, healedAfterReleaseMs: visibleMs === null ? null : visibleMs - releasedAt, manualClick: clicked, noticeGone, error,
    statuses: mine.map((r) => `${r.status}@${r.t - t0}`) });
  await page.waitForLoadState("networkidle").catch(() => {});
}
await browser.close();
writeFileSync(new URL(`./fup07-inject-${label}.json`, import.meta.url), JSON.stringify(rows, null, 2));
for (const r of rows) console.log(JSON.stringify(r));
