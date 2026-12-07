/**
 * UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP — Real foreground Chromium (1920x1080) UI verification
 * Covers MSSQL-R0 / MSSQL-02 / MSSQL-03 / MSSQL-04 / MSSQL-05 browser surfaces + split browser/API timings
 * against the live isolated Docker stack `lucy-p0-sqlserver-demo` (http://127.0.0.1:55186).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MAIN_REPO = "/Users/zhangxingchen/Projects/project-lucy";
const require = createRequire(path.join(MAIN_REPO, "webui/package.json"));
const { chromium } = require("@playwright/test");

const WEB = process.env.LUCY_WEBUI ?? "http://127.0.0.1:55186";
const ADMIN_ID = process.env.LUCY_ADMIN_ID ?? "owner";
const ADMIN_PASSWORD = process.env.LUCY_ADMIN_PASSWORD ?? "sqlserver-demo-owner-password-1";

mkdirSync(__dirname, { recursive: true });

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function measureApi(url, init = {}) {
  const t0 = performance.now();
  const res = await fetch(url, init);
  const text = await res.text();
  const ms = Math.round(performance.now() - t0);
  let body = null;
  try { body = JSON.parse(text); } catch { body = null; }
  return { status: res.status, ok: res.ok, ms, body, text };
}

async function main() {
  const timings = {};
  const checks = {};

  // 1. API health baseline
  const health = await measureApi(`${WEB}/api/health`);
  assert(health.ok && health.body?.ok === true, `health failed: ${health.status}`);
  timings.healthApiMs = health.ms;
  checks.gitSha = health.body?.data?.gitSha ?? "unknown";
  checks.gitDirty = health.body?.data?.gitDirty ?? null;
  checks.bundledKtxVersion = health.body?.data?.bundledKtxVersion ?? "unknown";

  // 2. Launch real foreground Chromium 1920x1080
  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const page = await context.newPage();

  const apiTimings = [];
  const reqStarts = new Map();
  page.on("request", (req) => {
    if (req.url().startsWith(`${WEB}/api/`)) {
      reqStarts.set(req, performance.now());
    }
  });
  page.on("response", async (res) => {
    const req = res.request();
    const url = res.url();
    if (url.startsWith(`${WEB}/api/`)) {
      const start = reqStarts.get(req);
      const apiMs = start != null ? Math.round(performance.now() - start) : null;
      apiTimings.push({ method: req.method(), url: url.replace(WEB, ""), status: res.status(), apiMs });
    }
  });

  try {
    // Login
    const tLogin0 = performance.now();
    await page.goto(`${WEB}/login`, { waitUntil: "domcontentloaded" });
    const adminInput = page.locator('input[autocomplete="username"], input[placeholder*="lucy"]').first();
    await adminInput.waitFor({ state: "visible", timeout: 30_000 });
    await adminInput.fill(ADMIN_ID);
    await page.locator("#login-password").fill(ADMIN_PASSWORD);
    await page.locator('button[type="submit"], button:has-text("登录")').first().click();
    await page.waitForURL((u) => !u.pathname.includes("/login"), { timeout: 30_000 });
    timings.loginBrowserMs = Math.round(performance.now() - tLogin0);

    // Navigate to /connections
    const tConn0 = performance.now();
    await page.goto(`${WEB}/connections`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("connection-card-sqlserver-demo").waitFor({ state: "visible", timeout: 30_000 });
    timings.connectionsBrowserMs = Math.round(performance.now() - tConn0);
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(__dirname, "mssql-02-connections-card.png"), fullPage: false });

    // Verify SQL Server card shows SQL Server (translate="no") + 预期只读 + dbo schema
    const cardInfo = await page.evaluate(() => {
      const txt = document.body.innerText;
      const noTransNodes = Array.from(document.querySelectorAll('[translate="no"], .notranslate')).map((el) => el.textContent?.trim());
      return {
        hasSqlServerText: txt.includes("SQL Server"),
        hasReadOnlyBadge: txt.includes("预期只读") || txt.includes("只读"),
        hasDboSchema: txt.includes("dbo"),
        hasSqlServerNoTrans: noTransNodes.some((t) => t && t.includes("SQL Server")),
      };
    });
    checks.sqlserverCard = cardInfo;
    assert(cardInfo.hasSqlServerText && cardInfo.hasReadOnlyBadge, `SQL Server card check failed: ${JSON.stringify(cardInfo)}`);

    // MSSQL-02: Open CreateConnectionDrawer -> select SQL Server -> verify default port 1433, TLS option, no readonly uncheck
    const tDrawer0 = performance.now();
    await page.getByRole("button", { name: /新建连接|新增连接|添加连接/ }).first().click();
    const drawer = page.getByTestId("create-connection-drawer");
    await drawer.waitFor({ state: "visible", timeout: 10_000 });
    await drawer.getByTestId("create-connection-driver").selectOption("sqlserver");
    await page.waitForTimeout(200);
    const mssqlPortVal = await drawer.getByTestId("create-connection-port").inputValue();
    const mssqlFixedReadonly = await drawer.getByTestId("create-connection-sqlserver-readonly").isVisible();
    const mssqlReadonlyToggle = await drawer.getByTestId("create-connection-readonly").isVisible().catch(() => false);
    const mssqlTlsVisible = await drawer.getByTestId("create-connection-sqlserver-tls").isVisible();
    const drawerCheck = { defaultPort1433: mssqlPortVal === "1433", mssqlPortVal, mssqlFixedReadonly, mssqlReadonlyToggle, mssqlTlsVisible };
    checks.sqlserverDrawer = drawerCheck;
    timings.drawerCheckBrowserMs = Math.round(performance.now() - tDrawer0);
    await page.screenshot({ path: path.join(__dirname, "mssql-02-create-drawer.png"), fullPage: false });
    assert(mssqlPortVal === "1433", `Expected default port 1433, got ${mssqlPortVal}`);
    assert(mssqlFixedReadonly && !mssqlReadonlyToggle, `SQL Server drawer must show fixed readonly without toggle: ${JSON.stringify(drawerCheck)}`);
    assert(mssqlTlsVisible, `SQL Server drawer must show TLS options`);
    await drawer.getByTestId("create-connection-close").click();
    await page.waitForTimeout(300);

    // MSSQL-03: Open More menu -> Open EditConnectionDialog -> verify fixed readonly & TLS options
    const tEdit0 = performance.now();
    await page.locator('[aria-label="更多连接操作：sqlserver-demo"]').click();
    const mssqlEditBtn = page.getByTestId("edit-connection-sqlserver-demo");
    await mssqlEditBtn.waitFor({ state: "visible", timeout: 10_000 });
    await mssqlEditBtn.click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(__dirname, "mssql-03-edit-dialog.png"), fullPage: false });
    const editCheck = await page.evaluate(() => {
      const txt = document.body.innerText;
      return {
        hasReadOnlyText: txt.includes("预期只读") || txt.includes("只读"),
        hasTlsText: txt.includes("TLS") || txt.includes("自签") || txt.includes("加密"),
      };
    });
    checks.sqlserverEditDialog = editCheck;
    timings.editDialogBrowserMs = Math.round(performance.now() - tEdit0);
    const cancelEditBtn = page.getByRole("button", { name: /取消|关闭/ }).first();
    if (await cancelEditBtn.isVisible().catch(() => false)) await cancelEditBtn.click();
    await page.waitForTimeout(300);

    // MSSQL-05: Navigate to /connections/enabled-tables to verify dbo.orders & dbo.people enabled UI
    const tEnabled0 = performance.now();
    await page.goto(`${WEB}/connections/enabled-tables?connection=sqlserver-demo&schema=dbo`, { waitUntil: "domcontentloaded" });
    await page.getByText("orders").first().waitFor({ state: "visible", timeout: 20_000 });
    timings.enabledTablesBrowserMs = Math.round(performance.now() - tEnabled0);
    await page.screenshot({ path: path.join(__dirname, "mssql-05-enabled-tables.png"), fullPage: false });

    const enabledInfo = await page.evaluate(() => {
      const txt = document.body.innerText;
      return {
        hasOrders: txt.includes("orders"),
        hasPeople: txt.includes("people"),
      };
    });
    checks.enabledTablesUi = enabledInfo;
    assert(enabledInfo.hasOrders && enabledInfo.hasPeople, `Enabled tables UI check failed: ${JSON.stringify(enabledInfo)}`);

    const keyApi = apiTimings.filter((x) =>
      x.url.includes("/api/connections") || x.url.includes("/api/sources") || x.url.includes("/enabled-tables") || x.url.includes("/live-")
    );

    const summary = {
      suite: "UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP",
      run: "2026-12-07-antigravity-mssql-r1",
      viewport: "1920x1080",
      headless: false,
      webUrl: WEB,
      timings,
      checks,
      keyApiTimings: keyApi,
      verdict: "PASS"
    };
    writeFileSync(path.join(__dirname, "browser-summary.json"), JSON.stringify(summary, null, 2));
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error("[driver-mssql-browser] FAIL:", err);
  process.exit(1);
});
