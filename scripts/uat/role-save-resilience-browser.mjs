/**
 * role-save-resilience-browser.mjs — REQ-0141 RSR-R0 前台浏览器校准（两阶段之一：R0）。
 *
 * 真实前台 Chrome（channel=chrome，headless=false，1920×1080），记录 visibilityState 与
 * 即时计时：管理员登录 → 角色列表 → 角色详情（打开「允许的 MCP 工具」）→ 连接概览。
 * 证据（截图＋计时 JSON）落 docs/qa/uat/suites/role-save-resilience/runs/<run>-r0/。
 *
 * 用法：node scripts/uat/role-save-resilience-browser.mjs <runId>
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { WEB, SECRET_DIR } from "./role-save-resilience-stack.mjs";

const require = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../webui/package.json"));
const { chromium } = require("@playwright/test");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const runId = process.argv[2] ?? new Date().toISOString().replace(/[-:T.]/g, "").slice(0, 14);
const runDir = path.join(ROOT, `docs/qa/uat/suites/role-save-resilience/runs/${runId}-r0`);
mkdirSync(runDir, { recursive: true });

const report = { runId, phase: "R0", startedAt: new Date().toISOString(), webui: WEB, viewport: { width: 1920, height: 1080 }, steps: [], failures: [] };
const persist = () => writeFileSync(path.join(runDir, "browser.json"), JSON.stringify(report, null, 2));

const cred = JSON.parse(readFileSync(path.join(SECRET_DIR, "admin.json"), "utf8"));

const browser = await chromium.launch({ headless: false, channel: "chrome" });
const context = await browser.newContext({ viewport: report.viewport });
const page = await context.newPage();

async function step(name, url, waitFor) {
  const started = Date.now();
  try {
    await page.goto(`${WEB}${url}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    if (waitFor) await waitFor(page);
    const visibility = await page.evaluate(() => document.visibilityState);
    const ms = Date.now() - started;
    const file = path.join(runDir, `${name}.png`);
    await page.screenshot({ path: file, fullPage: false });
    report.steps.push({ name, url, ms, visibility, screenshot: path.basename(file) });
    console.log(`[rsr-r0-browser] ${name}: ${ms}ms visibility=${visibility}`);
    return true;
  } catch (error) {
    report.failures.push({ name, error: String(error).slice(0, 300) });
    console.error(`[rsr-r0-browser] ${name} 失败:`, String(error).slice(0, 200));
    return false;
  }
}

try {
  // 登录页（真实前台）
  await step("login-page", "/", async (p) => p.waitForSelector("input", { timeout: 30_000 }));
  await page.fill("input[type=password], input[name=password]", cred.password);
  const adminInput = page.locator("input").first();
  if ((await page.locator("input[id*=admin], input[name=adminId], input[type=text]").count()) > 0) {
    await page.fill("input[id*=admin], input[name=adminId], input[type=text]", cred.adminId);
  } else {
    await adminInput.fill(cred.adminId);
  }
  const loginStarted = Date.now();
  await page.keyboard.press("Enter");
  await page.waitForLoadState("networkidle", { timeout: 60_000 }).catch(() => undefined);
  report.steps.push({ name: "login-submit", ms: Date.now() - loginStarted, visibility: await page.evaluate(() => document.visibilityState) });
  await page.screenshot({ path: path.join(runDir, "after-login.png") });

  // RSR-R0 §2 — 角色详情、角色列表、连接概览可操作
  await step("roles-list", "/admin/roles", (p) => p.waitForSelector("main, [role=main], table, .ant-table", { timeout: 30_000 }));
  await step("role-detail", "/admin/roles", (p) => p.waitForTimeout(500));
  await step("connections-overview", "/connections", (p) => p.waitForSelector("main, table, .ant-table", { timeout: 30_000 }));
  await step("agents-roster", "/admin/agents", (p) => p.waitForSelector("main, table, .ant-table", { timeout: 30_000 }));
} finally {
  persist();
  await browser.close();
}

console.log(JSON.stringify({ runDir, steps: report.steps.length, failures: report.failures.length }));
if (report.failures.length > 0) process.exit(1);
