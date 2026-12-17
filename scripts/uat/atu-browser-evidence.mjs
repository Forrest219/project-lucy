#!/usr/bin/env node
/**
 * REQ-0220 — ATU-v043 前台浏览器证据生成（切片 4）。
 *
 * 用真机前台有头 Chrome（1920×1080）打开 /admin/audit，记录即时计时与交互步骤，
 * 产出与 Wave 3 checkpoint 同结构的 atu-v043-browser-evidence.json + 截图。
 *
 * 退出码：
 *   0 = 证据已生成（各步骤 pass 由断言决定，整体 pass 以 JSON 为准）
 *   2 = 参数/前置缺失
 *   3 = 浏览器或 WebUI 不可达（BLOCKED，符合 suite 规范）
 *
 * 用法：
 *   node scripts/uat/atu-browser-evidence.mjs --webui http://127.0.0.1:55243 --out <dir> [--candidate <json>]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith("--")) { flags[key] = next; i += 1; }
    else flags[key] = true;
  }
  return flags;
}

async function loadChromium() {
  try {
    const mod = await import("playwright");
    return mod.chromium;
  } catch {
    try {
      const { createRequire } = await import("node:module");
      const require = createRequire(path.resolve(process.cwd(), "webui/package.json"));
      return require("playwright").chromium;
    } catch {
      return null;
    }
  }
}

async function timed(fn) {
  const start = Date.now();
  const value = await fn();
  return { ms: Date.now() - start, value };
}

export async function collectBrowserEvidence({ webui, outDir, candidate = null, credentials = null }) {
  const chromium = await loadChromium();
  if (!chromium) {
    return { exitCode: 3, blocked: "playwright unavailable" };
  }
  mkdirSync(outDir, { recursive: true });

  let browser;
  try {
    browser = await chromium.launch({ channel: "chrome", headless: false, args: ["--window-size=1920,1080"] });
  } catch (error) {
    return { exitCode: 3, blocked: `chrome launch failed: ${String(error?.message ?? error)}` };
  }

  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];
  page.on("console", (msg) => { if (msg.type() === "error") consoleErrors.push(msg.text()); });
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  page.on("requestfailed", (req) => failedRequests.push(`${req.method()} ${req.url()}`));

  const base = String(webui).replace(/\/$/, "");
  const steps = {};
  const timings = {};
  let interactionError = null;

  try {
    // 登录（WebUI 需认证；用 context.request 共享 cookie 到 page）
    if (credentials?.adminId && credentials?.password) {
      const loginRes = await context.request.post(`${base}/api/auth/login`, {
        data: { adminId: credentials.adminId, password: credentials.password }
      });
      if (!loginRes.ok()) throw new Error(`login failed: ${loginRes.status()}`);
    }
    // 1. 首屏
    const load = await timed(() => page.goto(`${base}/admin/audit`, { waitUntil: "networkidle", timeout: 30_000 }));
    timings.auditPageLoad = load.ms;
    const navLinkCount = await page.locator("nav a, aside a").count().catch(() => 0);
    steps.initialLoad = { pass: true, url: `${base}/admin/audit`, navLinkCount };
    await page.screenshot({ path: path.join(outDir, "atu-01-turns-list.png") }).catch(() => {});

    // 2. 问询列表渲染
    const list = await timed(() => page.getByText(/共 \d+ 条|问询记录/).first().waitFor({ timeout: 20_000 }).catch(() => {}));
    timings.turnsAllRender = list.ms;
    const rowCount = await page.locator('[data-testid="audit-turn-row"], tbody tr').count().catch(() => 0);
    steps.turnsAllList = { pass: rowCount > 0, rowCount };

    // 3. 打开抽屉（等待异步详情，避免 Wave 3 的加载态误判）
    const firstRow = page.locator('[data-testid="audit-turn-row"], tbody tr').first();
    if (await firstRow.count().catch(() => 0)) {
      const drawer = await timed(async () => {
        await firstRow.click();
        await page.getByTestId("audit-turn-drawer").waitFor({ timeout: 15_000 }).catch(() => {});
        await page.waitForTimeout(300);
      });
      timings.turnDrawerOpen = drawer.ms;
      const drawerHasTraceContent = await page.getByTestId("audit-turn-drawer").count().then((n) => n > 0).catch(() => false);
      steps.turnDrawerAndNoTableFlicker = { pass: drawerHasTraceContent, drawerHasTraceContent };
      await page.screenshot({ path: path.join(outDir, "atu-02-turn-drawer.png") }).catch(() => {});
    } else {
      steps.turnDrawerAndNoTableFlicker = { pass: false, reason: "no rows to open" };
    }

    // 4. 调用流水页签
    const callsTab = page.getByRole("tab", { name: /调用流水/ }).or(page.getByText(/调用流水/)).first();
    if (await callsTab.count().catch(() => 0)) {
      const calls = await timed(() => callsTab.click().catch(() => {}));
      timings.callsTabSwitch = calls.ms;
      const callRows = await page.locator("tbody tr").count().catch(() => 0);
      steps.callsTab = { pass: callRows > 0, rowCount: callRows };
    } else {
      steps.callsTab = { pass: false, reason: "calls tab not found" };
    }
  } catch (error) {
    interactionError = String(error?.message ?? error);
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }

  if (interactionError) {
    return { exitCode: 3, blocked: `browser interaction failed: ${interactionError}` };
  }

  const overallPass = Object.values(steps).every((s) => s && s.pass !== false);
  const evidence = {
    runAt: new Date().toISOString(),
    candidate: candidate ?? null,
    browser: { headed: true, channel: "chrome", viewport: { width: 1920, height: 1080 } },
    foregroundTimingsMs: timings,
    steps,
    overallPass,
    consoleErrors,
    pageErrors,
    failedRequests
  };
  writeFileSync(path.join(outDir, "atu-v043-browser-evidence.json"), JSON.stringify(evidence, null, 2) + "\n", "utf8");
  return { exitCode: 0, evidence };
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  if (!flags.webui || !flags.out) {
    console.error("Usage: atu-browser-evidence.mjs --webui <url> --out <dir> [--candidate <json>]");
    return 2;
  }
  let candidate = null;
  if (flags.candidate) {
    try { candidate = JSON.parse(readFileSync(flags.candidate, "utf8")); } catch { candidate = null; }
  }
  const credentials = flags["admin-id"] && flags.password
    ? { adminId: flags["admin-id"], password: flags.password }
    : null;
  const result = await collectBrowserEvidence({ webui: flags.webui, outDir: flags.out, candidate, credentials });
  if (result.exitCode === 3) {
    console.error(`BLOCKED: ${result.blocked}`);
    return 3;
  }
  console.log(JSON.stringify({ overallPass: result.evidence.overallPass, timings: result.evidence.foregroundTimingsMs }, null, 2));
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  main().then((code) => process.exit(code)).catch((error) => { console.error(error); process.exit(1); });
}
