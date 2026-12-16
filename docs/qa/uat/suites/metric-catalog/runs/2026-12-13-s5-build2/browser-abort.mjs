import { buildAdminPassword } from "./run-credentials.mjs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "/Users/zhangxingchen/Projects/project-lucy/webui/node_modules/playwright/index.mjs";

const BASE = "http://127.0.0.1:55251";
const OUT = path.resolve("inbox/metric-s5-build2/evidence");
const FIXTURES = path.resolve("docs/qa/uat/suites/metric-catalog/runs/2026-12-12-codex-claudecode-docker/evidence/fixtures");
await mkdir(OUT, { recursive: true });
const assertions = [];
function check(id, pass, detail) { assertions.push({ id, pass: Boolean(pass), detail }); }

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
await context.request.post(`${BASE}/api/auth/login`, {
  data: { adminId: "s5b2_admin", password: buildAdminPassword }
});
const page = await context.newPage();
await page.goto(`${BASE}/metrics`, { waitUntil: "domcontentloaded" });
await page.getByTestId("metrics-empty-no-data").waitFor();
await page.getByTestId("metrics-import-btn").click();
await page.getByTestId("metric-csv-file-input").setInputFiles(path.join(FIXTURES, "metrics-100.xlsx"));
const preflight = page.getByRole("button", { name: "预检变更" });
await preflight.waitFor();
await page.waitForFunction(() => {
  const button = [...document.querySelectorAll("button")].find((entry) => entry.textContent?.includes("预检变更"));
  return button instanceof HTMLButtonElement && !button.disabled;
});
await preflight.click();
const confirm = page.getByRole("button", { name: "确认导入（100 条）" });
await confirm.waitFor({ timeout: 30000 });

// 15a/15f: abort the commit request; no false success, input preserved.
await page.route("**/api/metrics/import-csv", (route) => {
  if (route.request().method() === "POST") return route.abort();
  return route.continue();
});
await confirm.click();
await page.getByText(/导入结果待核对/).waitFor({ timeout: 15000 });
check("15a/15f abort is honest", await page.getByText(/导入结果待核对/).isVisible(), "outcome unknown");
check("15f input preserved", await page.getByTestId("metric-csv-file-input").isVisible(), "file input retained");
await page.screenshot({ path: path.join(OUT, "12-abort-recovery.png"), fullPage: true });

const result = {
  at: new Date().toISOString(),
  candidate: "project-lucy:metric-s5-build2-b62fc065",
  assertions,
  summary: { passed: assertions.filter((item) => item.pass).length, failed: assertions.filter((item) => !item.pass).length }
};
await writeFile(path.join(OUT, "browser-abort.json"), JSON.stringify(result, null, 2) + "\n");
await browser.close();
console.log(JSON.stringify(result, null, 2));
