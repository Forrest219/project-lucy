#!/usr/bin/env node
// RWD-09 step 3 (Docker arm): foreground Chrome 1920x1080, admin session.
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
const require = createRequire("/Users/zhangxingchen/Projects/project-lucy/webui/package.json");
const { chromium } = require("playwright");
const port = process.env.LUCY_DEMO_WEBUI_HOST_PORT;
const BASE = `http://127.0.0.1:${port}`;
const outDir = process.env.OUT_DIR || path.dirname(new URL(import.meta.url).pathname);
const [cname, cvalue] = readFileSync("/tmp/w1a-cookie", "utf8").split("=");
const browser = await chromium.launch({ headless: false, channel: "chrome" });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
await ctx.addCookies([{ name: cname, value: cvalue, domain: "127.0.0.1", path: "/" }]);
const page = await ctx.newPage();
page.setDefaultTimeout(60_000);
const api = [];
page.on("requestfinished", async (req) => {
  const url = new URL(req.url());
  if (!url.pathname.startsWith("/api/admin/")) return;
  const t = req.timing();
  const res = await req.response();
  api.push({ at: Date.now(), method: req.method(), path: url.pathname + url.search, status: res?.status(), ms: Math.round(t.responseEnd) });
});
const report = { at: new Date().toISOString(), viewport: "1920x1080", headless: false, channel: "chrome", pages: [], save: null, after: {} };

const PAGES = [
  ["agents", "/admin/agents", "table tbody tr"],
  ["roles", "/admin/roles", "table tbody tr"],
  ["tokens", "/admin/tokens", "table tbody tr"]
];
for (const [name, route, ready] of PAGES) {
  for (let i = 1; i <= 3; i++) {
    const mark = api.length;
    const t0 = Date.now();
    await page.goto(BASE + route, { waitUntil: "commit" });
    await page.locator(ready).first().waitFor({ state: "visible" });
    const contentMs = Date.now() - t0;
    await page.waitForLoadState("networkidle").catch(() => {});
    const rows = await page.locator(ready).count();
    report.pages.push({ page: name, round: i, contentVisibleMs: contentMs, rows, api: api.slice(mark).map(({ method, path, status, ms }) => ({ method, path, status, ms })) });
    if (i === 1) await page.screenshot({ path: path.join(outDir, `rwd09-${name}.png`) });
  }
}

// Save: add lucy_query to uat_w1a_role from the Role page.
await page.goto(`${BASE}/admin/roles/uat_w1a_role`, { waitUntil: "networkidle" });
await page.getByText("允许的 MCP 工具", { exact: false }).first().click();
await page.getByText("lucy_query", { exact: true }).first().click();
let mark = api.length;
let t0 = Date.now();
await page.getByRole("button", { name: "保存权限配置" }).click();
await page.getByRole("button", { name: "确认保存" }).waitFor({ state: "visible" });
const previewMs = Date.now() - t0;
const previewApi = api.slice(mark);
mark = api.length;
const saveResponse = page.waitForResponse((r) => /\/api\/admin\/roles\/uat_w1a_role$/.test(new URL(r.url()).pathname) && r.request().method() === "PATCH" && !(r.request().postData() ?? "").includes('"dryRun":true'));
t0 = Date.now();
await page.getByRole("button", { name: "确认保存" }).click();
const resp = await saveResponse;
const body = await resp.json().catch(() => ({}));
await page.getByRole("button", { name: "确认保存" }).waitFor({ state: "hidden" });
const saveVisibleMs = Date.now() - t0;
await page.waitForLoadState("networkidle").catch(() => {});
const d = body.data ?? {};
report.save = {
  previewMs, previewApi: previewApi.map(({ method, path, status, ms }) => ({ method, path, status, ms })),
  actionToResultVisibleMs: saveVisibleMs,
  api: api.slice(mark).map(({ method, path, status, ms }) => ({ method, path, status, ms })),
  receipt: { http: resp.status(), ok: body.ok, status: d.status, written: d.written, persisted: d.persisted, runtimeAck: d.runtimeAck, policyRuntimeAck: d.policyRuntimeAck, recoveryRequired: d.recoveryRequired, policyRev: d.policyRev, operationId: d.operationId, tools: d.role?.allow?.tools }
};
await page.screenshot({ path: path.join(outDir, "rwd09-role-saved.png") });

// After: Role page, Agent permissions, Token page.
await page.goto(`${BASE}/admin/roles/uat_w1a_role`, { waitUntil: "networkidle" });
const toolsTab = (await page.getByText("允许的 MCP 工具", { exact: false }).first().innerText()).replace(/\s+/g, " ");
report.after.roleToolsTab = toolsTab;
t0 = Date.now();
await page.goto(`${BASE}/admin/agents/uat_w1a_a?tab=permissions`, { waitUntil: "commit" });
await page.getByText("已授予工具", { exact: false }).first().waitFor();
report.after.agentPermissionsVisibleMs = Date.now() - t0;
const grouping = (await page.getByText("已授予工具", { exact: false }).first().innerText()).replace(/\s+/g, " ");
report.after.agentToolGrouping = grouping;
report.after.agentShowsLucyQuery = await page.getByText("lucy_query", { exact: true }).count() > 0;
await page.screenshot({ path: path.join(outDir, "rwd09-agent-permissions-after.png") });
t0 = Date.now();
await page.goto(`${BASE}/admin/tokens`, { waitUntil: "commit" });
await page.locator("table tbody tr").first().waitFor();
report.after.tokensVisibleMs = Date.now() - t0;
report.after.tokensRows = await page.locator("table tbody tr").count();
await browser.close();
writeFileSync(path.join(outDir, "rwd09-browser.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ pages: report.pages.map((p) => `${p.page}#${p.round} ${p.contentVisibleMs}ms rows=${p.rows} api=${p.api.map((a) => `${a.status}:${a.ms}ms`).join("/")}`), save: report.save, after: report.after }, null, 2));
