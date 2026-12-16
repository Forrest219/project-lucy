import { buildAdminPassword } from "./run-credentials.mjs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "/Users/zhangxingchen/Projects/project-lucy/webui/node_modules/playwright/index.mjs";

const BASE = "http://127.0.0.1:55251";
const OUT = path.resolve("inbox/metric-s5-build2/evidence");
const RES = path.resolve("inbox/metric-s5-build1/resources-14b");
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
await context.request.post(`${BASE}/api/auth/login`, {
  data: { adminId: "s5b2_admin", password: buildAdminPassword }
});
const cases = [
  ["empty-header.xlsx", /表头|必填|空/],
  ["duplicate-header.xlsx", /重复/],
  ["missing-owner-header.xlsx", /负责人|必填/],
  ["merged-header.xlsx", /合并/],
  ["extra-column.xlsx", /额外列|忽略|映射/]
];
const assertions = [];
for (const [file, pattern] of cases) {
  const page = await context.newPage();
  await page.goto(`${BASE}/metrics`, { waitUntil: "domcontentloaded" });
  await page.getByTestId("metrics-import-btn").click();
  await page.getByTestId("metric-csv-file-input").setInputFiles(path.join(RES, file));
  await page.waitForTimeout(1500);
  const preflight = page.getByRole("button", { name: "预检变更" });
  if (await preflight.isEnabled().catch(() => false)) {
    await preflight.click();
    await page.waitForTimeout(1200);
  }
  const dialog = await page.locator('[role=dialog]').innerText().catch(() => "");
  const pass = pattern.test(dialog);
  assertions.push({ file, pass, excerpt: dialog.slice(0, 700) });
  await page.screenshot({ path: path.join(OUT, `14b-${file}.png`), fullPage: true });
  await page.close();
}
const result = { at: new Date().toISOString(), candidate: "project-lucy:metric-s5-build2-b62fc065", assertions, summary: { passed: assertions.filter((item) => item.pass).length, failed: assertions.filter((item) => !item.pass).length } };
await writeFile(path.join(OUT, "browser-14b.json"), JSON.stringify(result, null, 2) + "\n");
await browser.close();
console.log(JSON.stringify(result, null, 2));
