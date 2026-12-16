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

// 15e: corrupt file -> valid xlsx repair and successful import.
await page.getByTestId("metric-csv-file-input").setInputFiles({
  name: "corrupt.xlsx",
  mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  buffer: Buffer.from("not-an-ooxml-zip")
});
await page.waitForTimeout(800);
const corruptError = await page.locator('[role="alert"]').allTextContents();
check("15e corrupt file rejected", corruptError.some((text) => /xlsx|工作簿|ZIP|格式/.test(text)), corruptError);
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

// 15b: double click while commit is in flight must produce one request.
let commitCount = 0;
await page.route("**/api/metrics/import-csv", async (route) => {
  if (route.request().method() === "POST") {
    commitCount += 1;
    await new Promise((resolve) => setTimeout(resolve, 800));
  }
  await route.continue();
});
await confirm.click();
await confirm.click({ force: true }).catch(() => undefined);
await page.waitForTimeout(2500);
check("15b duplicate submit prevented", commitCount === 1, commitCount);
const list = await context.request.get(`${BASE}/api/metrics`);
const listBody = await list.json();
check("15e repaired import commits 100", (listBody.data?.items ?? []).length === 100, (listBody.data?.items ?? []).length);
await page.screenshot({ path: path.join(OUT, "11-repair-and-dedupe.png"), fullPage: true });

const result = {
  at: new Date().toISOString(),
  candidate: "project-lucy:metric-s5-build2-b62fc065",
  assertions,
  summary: { passed: assertions.filter((item) => item.pass).length, failed: assertions.filter((item) => !item.pass).length }
};
await writeFile(path.join(OUT, "browser-repair-dedupe.json"), JSON.stringify(result, null, 2) + "\n");
await browser.close();
console.log(JSON.stringify(result, null, 2));
