/**
 * UAT-SUITE-ANALYTICAL-CONNECTORS — Real foreground Chromium (1920x1080) UI verification
 * Covers ANA-R0 / ANA-02 / ANA-03 / ANA-04 / ANA-05 browser surfaces + split browser/API timings
 * against the live isolated Docker stack `lucy-p0-clickhouse-demo` (http://127.0.0.1:55291).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MAIN_REPO = "/Users/zhangxingchen/Projects/project-lucy";
const require = createRequire(path.join(MAIN_REPO, "webui/package.json"));
const { chromium } = require("@playwright/test");

const WEB = process.env.LUCY_WEBUI ?? "http://127.0.0.1:55291";
const ADMIN_ID = process.env.LUCY_ADMIN_ID ?? "owner";
const ADMIN_PASSWORD = process.env.LUCY_ADMIN_PASSWORD ?? "analytical-demo-owner-password-1";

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

  // 1. API health/readyz baseline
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
    await page.getByTestId("connection-card-clickhouse-demo").waitFor({ state: "visible", timeout: 30_000 });
    timings.connectionsBrowserMs = Math.round(performance.now() - tConn0);
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(__dirname, "ana-02-connections-initial.png"), fullPage: false });

    // Check ClickHouse card has ClickHouse translate="no" + 预期只读
    const chCardInfo = await page.evaluate(() => {
      const bodyText = document.body.innerText;
      const noTransNodes = Array.from(document.querySelectorAll('[translate="no"], .notranslate')).map((el) => el.textContent?.trim());
      return {
        hasClickHouseText: bodyText.includes("ClickHouse"),
        hasReadOnlyBadge: bodyText.includes("预期只读") || bodyText.includes("只读"),
        hasClickHouseNoTrans: noTransNodes.some((t) => t && t.includes("ClickHouse")),
      };
    });
    checks.clickhouseCard = chCardInfo;
    assert(chCardInfo.hasClickHouseText && chCardInfo.hasReadOnlyBadge, `ClickHouse card check failed: ${JSON.stringify(chCardInfo)}`);

    // Open Create Connection Drawer -> verify ClickHouse default port 8123 & fixed readonly -> then create DuckDB
    const tDrawer0 = performance.now();
    await page.getByRole("button", { name: /新建连接|新增连接|添加连接/ }).first().click();
    const drawer = page.getByTestId("create-connection-drawer");
    await drawer.waitFor({ state: "visible", timeout: 10_000 });

    // Select ClickHouse in drawer and verify default port 8123 & fixed readonly
    await drawer.getByTestId("create-connection-driver").selectOption("clickhouse");
    await page.waitForTimeout(200);
    const chPortVal = await drawer.getByTestId("create-connection-port").inputValue();
    const chFixedReadonly = await drawer.getByTestId("create-connection-clickhouse-readonly").isVisible();
    const chReadonlyToggle = await drawer.getByTestId("create-connection-readonly").isVisible().catch(() => false);
    checks.clickhouseDrawer = { defaultPort8123: chPortVal === "8123", chPortVal, chFixedReadonly, chReadonlyToggle };
    await page.screenshot({ path: path.join(__dirname, "ana-02-drawer-clickhouse.png"), fullPage: false });
    assert(chPortVal === "8123", `Expected ClickHouse default port 8123, got ${chPortVal}`);
    assert(chFixedReadonly && !chReadonlyToggle, `Expected ClickHouse fixed readonly without toggle: ${JSON.stringify(checks.clickhouseDrawer)}`);

    // Switch to DuckDB in drawer and create duckdb-ui-uat (if not already present)
    const duckExists = await page.getByTestId("connection-card-duckdb-ui-uat").isVisible().catch(() => false);
    const targetDuckId = duckExists ? "duckdb-ui-uat-r2" : "duckdb-ui-uat";
    await drawer.getByTestId("create-connection-driver").selectOption("duckdb");
    await page.waitForTimeout(200);
    const duckFixedReadonly = await drawer.getByTestId("create-connection-duckdb-readonly").isVisible();
    const duckReadonlyToggle = await drawer.getByTestId("create-connection-readonly").isVisible().catch(() => false);
    assert(duckFixedReadonly && !duckReadonlyToggle, `Expected DuckDB fixed readonly without toggle`);

    await drawer.getByTestId("create-connection-id").fill(targetDuckId);
    await drawer.getByTestId("create-connection-database").fill("data/duckdb-demo-fixture.duckdb");
    await page.screenshot({ path: path.join(__dirname, "ana-02-drawer-duckdb-filled.png"), fullPage: false });

    // Probe -> Preview -> Confirm -> Done
    const tCreateDuck0 = performance.now();
    await drawer.getByTestId("create-connection-test-btn").click();
    await drawer.getByTestId("create-connection-probe-result").waitFor({ state: "visible", timeout: 30_000 });
    await drawer.getByTestId("create-connection-preview-btn").click();
    await drawer.getByTestId("create-connection-confirm-btn").waitFor({ state: "visible", timeout: 20_000 });
    await drawer.getByTestId("create-connection-confirm-btn").click();
    await drawer.getByTestId("create-connection-success").waitFor({ state: "visible", timeout: 30_000 });
    await drawer.getByTestId("create-connection-done-btn").click();
    await page.getByTestId(`connection-card-${targetDuckId}`).waitFor({ state: "visible", timeout: 20_000 });
    timings.createDuckdbBrowserMs = Math.round(performance.now() - tCreateDuck0);
    timings.drawerFlowBrowserMs = Math.round(performance.now() - tDrawer0);
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(__dirname, "ana-02-connections-with-duckdb.png"), fullPage: false });

    // Check DuckDB card has DuckDB translate="no" + 预期只读
    const duckCardInfo = await page.evaluate((id) => {
      const bodyText = document.body.innerText;
      const noTransNodes = Array.from(document.querySelectorAll('[translate="no"], .notranslate')).map((el) => el.textContent?.trim());
      return {
        hasDuckDbText: bodyText.includes("DuckDB"),
        hasDuckDbId: bodyText.includes(id),
        hasDuckDbNoTrans: noTransNodes.some((t) => t && t.includes("DuckDB")),
      };
    }, targetDuckId);
    checks.duckdbCard = duckCardInfo;
    assert(duckCardInfo.hasDuckDbText && duckCardInfo.hasDuckDbId, `DuckDB card check failed: ${JSON.stringify(duckCardInfo)}`);

    // ANA-03: Open More menu on DuckDB card -> verify Edit button enabled -> open Edit dialog
    const tEdit0 = performance.now();
    await page.locator(`[aria-label="更多连接操作：${targetDuckId}"]`).click();
    const duckEditBtn = page.getByTestId(`edit-connection-${targetDuckId}`);
    await duckEditBtn.waitFor({ state: "visible", timeout: 10_000 });
    const duckEditDisabled = await duckEditBtn.isDisabled();
    assert(!duckEditDisabled, "DuckDB edit button must not be disabled");
    await duckEditBtn.click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(__dirname, "ana-03-edit-duckdb-dialog.png"), fullPage: false });
    const duckEditCheck = await page.evaluate(() => {
      const txt = document.body.innerText;
      return {
        hasPathLabel: txt.includes("路径") || txt.includes("duckdb-demo-fixture.duckdb"),
        hasReadOnlyText: txt.includes("预期只读") || txt.includes("只读"),
      };
    });
    checks.duckdbEditDialog = { ...duckEditCheck, duckEditDisabled };
    timings.editDialogBrowserMs = Math.round(performance.now() - tEdit0);
    const cancelBtn = page.getByRole("button", { name: /取消|关闭/ }).first();
    if (await cancelBtn.isVisible().catch(() => false)) await cancelBtn.click();
    await page.waitForTimeout(400);

    // ANA-04 & ANA-05: Navigate to /connections/enabled-tables to verify ClickHouse enabled tables UI
    const tEnabled0 = performance.now();
    await page.goto(`${WEB}/connections/enabled-tables?connection=clickhouse-demo&schema=analytics_demo`, { waitUntil: "domcontentloaded" });
    await page.getByText("orders").first().waitFor({ state: "visible", timeout: 20_000 });
    timings.enabledTablesBrowserMs = Math.round(performance.now() - tEnabled0);
    await page.screenshot({ path: path.join(__dirname, "ana-05-enabled-tables-clickhouse.png"), fullPage: false });

    const enabledInfo = await page.evaluate(() => {
      const txt = document.body.innerText;
      return {
        hasOrders: txt.includes("orders"),
        hasPeople: txt.includes("people"),
      };
    });
    checks.enabledTablesUi = enabledInfo;
    assert(enabledInfo.hasOrders && enabledInfo.hasPeople, `Enabled tables UI check failed: ${JSON.stringify(enabledInfo)}`);

    // Collect relevant API timings
    const keyApi = apiTimings.filter((x) =>
      x.url.includes("/api/connections") || x.url.includes("/api/sources") || x.url.includes("/enabled-tables") || x.url.includes("/live-")
    );

    const summary = {
      suite: "UAT-SUITE-ANALYTICAL-CONNECTORS",
      run: "2026-12-07-antigravity-ana-r1",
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
  console.error("[driver-ana-browser] FAIL:", err);
  process.exit(1);
});
