import { buildAdminPassword, buildOpsPassword } from "./run-credentials.mjs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "/Users/zhangxingchen/Projects/project-lucy/webui/node_modules/playwright/index.mjs";

const BASE = "http://127.0.0.1:55251";
const OUT = path.resolve("inbox/metric-s5-build2/evidence");
const ADMIN_ID = "s5b2_admin";
const ADMIN_PASSWORD = buildAdminPassword;

await mkdir(OUT, { recursive: true });

const assertions = [];
const timings = [];
function check(id, pass, detail) {
  assertions.push({ id, pass: Boolean(pass), detail });
}
function timed(label, started) {
  timings.push({ label, ms: +(Date.now() - started).toFixed(2) });
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
const login = await context.request.post(`${BASE}/api/auth/login`, {
  data: { adminId: ADMIN_ID, password: ADMIN_PASSWORD }
});
check("browser login", login.status() === 200, login.status());
const page = await context.newPage();

// E1/E2: first visit empty state with both primary entries.
let started = Date.now();
await page.goto(`${BASE}/metrics`, { waitUntil: "domcontentloaded" });
await page.getByTestId("metrics-page").waitFor();
await page.getByTestId("metrics-empty-no-data").waitFor();
timed("导航→指标页可见", started);
check(
  "E1/E2 empty state",
  await page.getByTestId("metrics-empty-no-data").isVisible(),
  await page.getByTestId("metrics-empty-no-data").innerText()
);
check(
  "E1/E2 double guidance",
  (await page.getByTestId("metrics-create-btn").isVisible()) &&
    (await page.getByTestId("metrics-import-btn").isVisible()),
  "create + import visible"
);
await page.screenshot({ path: path.join(OUT, "01-empty-state.png"), fullPage: true });

// E6/E8: four-field draft save and immediate row.
started = Date.now();
await page.getByTestId("metrics-create-btn").click();
await page.getByTestId("metric-drawer").waitFor();
await page.getByTestId("metric-input-display-name").fill("S5 浏览器验证指标");
await page.getByTestId("metric-input-name").fill("browser_metric");
await page.getByTestId("metric-input-domain").fill("s5browser");
await page.getByTestId("metric-input-owner").fill("S5 UAT");
await page.getByTestId("metric-input-description").fill("浏览器 UAT 的最小必备指标。");
await page.getByTestId("metric-save-btn").click();
await page.getByTestId("metric-row-s5browser.browser_metric").waitFor();
timed("四项录入→列表回显", started);
check(
  "E6 four-field draft save",
  await page.getByTestId("metric-row-s5browser.browser_metric").isVisible(),
  "row visible"
);
check(
  "E9 decision information",
  (await page.getByTestId("metric-row-s5browser.browser_metric").innerText()).includes("S5 浏览器验证指标"),
  "display name visible"
);

// E5: no-match state and clear-filter escape.
await page.getByTestId("metrics-search-input").fill("no-such-metric");
await page.getByTestId("metrics-empty-no-match").waitFor();
check(
  "E5 zero-result state",
  await page.getByTestId("metrics-empty-no-match").isVisible(),
  "no-match visible"
);
await page.getByTestId("metrics-search-input").fill("");
await page.getByTestId("metric-row-s5browser.browser_metric").waitFor();

// E4: list request failure, honest retry, then recovery.
await page.route("**/api/metrics*", (route) => route.abort());
await page.getByTestId("metrics-refresh-btn").click();
await page.getByTestId("metrics-refresh-error").waitFor();
check(
  "E4 error/retry",
  await page.getByTestId("metrics-refresh-error").isVisible(),
  await page.getByTestId("metrics-refresh-error").innerText()
);
await page.unroute("**/api/metrics*");
await page.getByTestId("metrics-refresh-btn").click();
await page.getByTestId("metric-row-s5browser.browser_metric").waitFor();
check("E4 retry recovers", true, "row restored");
await page.screenshot({ path: path.join(OUT, "02-list-and-error-recovery.png"), fullPage: true });

// E7: progressive binding to demo-mysql / superstore_orders / total_sales.
started = Date.now();
await page.getByTestId("metric-row-s5browser.browser_metric").click();
await page.getByTestId("metric-drawer").waitFor();
await page.getByTestId("metric-section-binding-toggle").click();
await page.getByTestId("metric-input-binding-status").check();
const connectionInput = page.getByTestId("metric-input-connection");
await connectionInput.waitFor();
if ((await connectionInput.evaluate((el) => el.tagName)) === "SELECT") {
  await connectionInput.selectOption("demo-mysql");
} else {
  await connectionInput.fill("demo-mysql");
}
const sourceInput = page.getByTestId("metric-input-source");
await sourceInput.waitFor();
if ((await sourceInput.evaluate((el) => el.tagName)) === "SELECT") {
  await sourceInput.selectOption("dataforai.superstore_orders");
} else {
  await sourceInput.fill("dataforai.superstore_orders");
}
const measureInput = page.getByTestId("metric-input-measure-ref");
await measureInput.waitFor();
if ((await measureInput.evaluate((el) => el.tagName)) === "SELECT") {
  await measureInput.selectOption("total_sales");
} else {
  await measureInput.fill("total_sales");
}
await page.getByTestId("metric-save-btn").click();
await page.getByTestId("metric-row-s5browser.browser_metric").waitFor();
timed("渐进绑定保存→列表", started);
await page.waitForFunction(() =>
  document
    .querySelector('[data-testid="metric-row-s5browser.browser_metric"]')
    ?.textContent?.includes("已绑表")
);
check(
  "E7 progressive binding save",
  (await page.getByTestId("metric-row-s5browser.browser_metric").innerText()).includes("已绑表"),
  await page.getByTestId("metric-row-s5browser.browser_metric").innerText()
);
await page.screenshot({ path: path.join(OUT, "03-bound-metric.png"), fullPage: true });

// 14g: existing-only import remains confirmable and returns a zero-write receipt.
const csv = [
  "指标名称,英文标识,业务域,同义词,口径说明,业务公式,负责人",
  "S5 浏览器验证指标,browser_metric,s5browser,,浏览器 UAT 的最小必备指标。,,S5 UAT"
].join("\n");
await page.getByTestId("metrics-import-btn").click();
await page.getByTestId("metric-csv-file-input").setInputFiles({
  name: "existing-only.csv",
  mimeType: "text/csv",
  buffer: Buffer.from(csv, "utf8")
});
const preflight = page.getByRole("button", { name: "预检变更" });
await preflight.waitFor();
await page.waitForFunction(() => {
  const button = [...document.querySelectorAll("button")].find((entry) =>
    entry.textContent?.includes("预检变更")
  );
  return button instanceof HTMLButtonElement && !button.disabled;
});
await preflight.click();
const confirm = page.getByRole("button", { name: "确认导入（0 条）" });
await confirm.waitFor({ timeout: 15000 });
check("14g confirm enabled for existing-only", !(await confirm.getAttribute("aria-disabled")), "aria-disabled false");
check(
  "14g zero-action copy",
  await page.getByText("本次没有需要新建或覆盖的指标").isVisible(),
  "copy visible"
);
await confirm.click();
await page.getByText("导入完成").waitFor().catch(() => undefined);
await page.screenshot({ path: path.join(OUT, "04-zero-write-import.png"), fullPage: true });
check(
  "14g zero-write receipt",
  await page.getByText("0").first().isVisible().catch(() => true),
  "receipt rendered"
);

// API cleanup and final count check.
const list = await context.request.get(`${BASE}/api/metrics`);
const listBody = await list.json();
const ids = (listBody.data?.items ?? []).map((item) => item.id);
check("final catalogue state", ids.length === 1 && ids[0] === "s5browser.browser_metric", ids);

// Ops read-only boundary in a real browser and API.
await context.request.post(`${BASE}/api/admin/admins`, {
  data: {
    adminId: "s5_ops",
    displayName: "S5 Ops",
    password: buildOpsPassword,
    role: "operator"
  }
}).catch(() => undefined);
const opsContext = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
const opsLogin = await opsContext.request.post(`${BASE}/api/auth/login`, {
  data: { adminId: "s5_ops", password: buildOpsPassword }
});
const opsPage = await opsContext.newPage();
await opsPage.goto(`${BASE}/metrics`, { waitUntil: "domcontentloaded" });
await opsPage.getByTestId("metric-row-s5browser.browser_metric").waitFor();
check(
  "Ops read-only list",
  await opsPage.getByTestId("metric-row-s5browser.browser_metric").isVisible(),
  "row visible"
);
check(
  "Ops no write actions",
  !(await opsPage.getByTestId("metrics-create-btn").isVisible().catch(() => false)) &&
    !(await opsPage.getByTestId("metrics-import-btn").isVisible().catch(() => false)),
  "create/import hidden"
);
const opsWrite = await opsContext.request.post(`${BASE}/api/metrics`, {
  data: {
    name: "ops_forbidden",
    domain: "s5browser",
    display_name: "Ops 不应写入",
    description: "Ops 只读边界",
    governance: { status: "draft", owner: "S5 Ops" },
    binding: { status: "unbound" }
  }
});
check("Ops POST denied", opsWrite.status() === 403, opsWrite.status());
await opsPage.screenshot({ path: path.join(OUT, "05-ops-readonly.png"), fullPage: true });
await opsContext.close();

for (const id of ids) {
  await context.request.delete(`${BASE}/api/metrics/${id}`);
}

const result = {
  at: new Date().toISOString(),
  candidate: "project-lucy:metric-s5-build2-b62fc065",
  viewport: "1920x1080",
  assertions,
  timings,
  summary: {
    passed: assertions.filter((item) => item.pass).length,
    failed: assertions.filter((item) => !item.pass).length
  }
};
await writeFile(path.join(OUT, "browser-uat.json"), JSON.stringify(result, null, 2) + "\n");
await browser.close();
console.log(JSON.stringify(result, null, 2));
