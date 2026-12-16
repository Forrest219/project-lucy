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

// 13a: product template download.
await page.getByTestId("metrics-import-btn").click();
const download = page.waitForEvent("download");
await page.getByRole("button", { name: "下载 Excel 模板" }).click();
const downloaded = await download;
check("13a template download", !!downloaded.suggestedFilename(), downloaded.suggestedFilename());

// 14a: corrupt/non-OOXML file.
await page.getByTestId("metric-csv-file-input").setInputFiles({
  name: "corrupt.xlsx",
  mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  buffer: Buffer.from("not-an-ooxml-zip")
});
await page.waitForTimeout(1500);
const errorText = await page.locator('[role="alert"]').allTextContents();
check("14a corrupt container rejected", errorText.some((text) => /xlsx|工作簿|ZIP|格式|解析/.test(text)), errorText);
await page.screenshot({ path: path.join(OUT, "08-corrupt-container.png"), fullPage: true });

// 14e: row errors (formula/type) must be located and block confirmation.
await page.getByTestId("metric-csv-file-input").setInputFiles(path.join(FIXTURES, "errors-and-valid.xlsx"));
const preflight = page.getByRole("button", { name: "预检变更" });
await preflight.waitFor();
await page.waitForFunction(() => {
  const button = [...document.querySelectorAll("button")].find((entry) => entry.textContent?.includes("预检变更"));
  return button instanceof HTMLButtonElement && !button.disabled;
});
await preflight.click();
await page.waitForTimeout(1500);
const dialogText = await page.locator('[role=dialog]').innerText();
check("14e row errors located", /行错误|公式|地址|CSV \/|工作表/.test(dialogText), dialogText.slice(0, 1200));
check("14e row errors block confirm", !(await page.getByRole("button", { name: /确认导入（\d+ 条）/ }).isEnabled().catch(() => false)), "confirm disabled");
await page.screenshot({ path: path.join(OUT, "09-row-errors.png"), fullPage: true });

// 14f: explicit partial import of the valid row.
await page.getByRole("checkbox", { name: /已查看全部行错误/ }).check();
await preflight.click();
const partialConfirm = page.getByRole("button", { name: "确认导入（1 条）" });
await partialConfirm.waitFor({ timeout: 15000 });
await partialConfirm.click();
await page.getByText("导入完成").waitFor({ timeout: 15000 }).catch(() => undefined);
const afterPartial = await context.request.get(`${BASE}/api/metrics`);
const afterPartialBody = await afterPartial.json();
check(
  "14f explicit partial import",
  (afterPartialBody.data?.items ?? []).length === 1,
  (afterPartialBody.data?.items ?? []).map((item) => item.id)
);
await page.screenshot({ path: path.join(OUT, "10-partial-import.png"), fullPage: true });

const result = {
  at: new Date().toISOString(),
  candidate: "project-lucy:metric-s5-build2-b62fc065",
  assertions,
  summary: { passed: assertions.filter((item) => item.pass).length, failed: assertions.filter((item) => !item.pass).length }
};
await writeFile(path.join(OUT, "browser-import-submatrix.json"), JSON.stringify(result, null, 2) + "\n");
await browser.close();
console.log(JSON.stringify(result, null, 2));
