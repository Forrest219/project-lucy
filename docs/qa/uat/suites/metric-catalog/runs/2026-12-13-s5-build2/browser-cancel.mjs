import { buildAdminPassword } from "./run-credentials.mjs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "/Users/zhangxingchen/Projects/project-lucy/webui/node_modules/playwright/index.mjs";

const BASE = "http://127.0.0.1:55251";
const OUT = path.resolve("inbox/metric-s5-build2/evidence");
const FILE = path.resolve("inbox/metric-s5-build2/resources/file-10mib.xlsx");
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
await context.request.post(`${BASE}/api/auth/login`, {
  data: { adminId: "s5b2_admin", password: buildAdminPassword }
});
const page = await context.newPage();
await page.goto(`${BASE}/metrics`, { waitUntil: "domcontentloaded" });
await page.getByTestId("metrics-empty-no-data").waitFor();
await page.getByTestId("metrics-import-btn").click();
await page.getByTestId("metric-csv-file-input").setInputFiles(FILE);
const cancel = page.getByRole("button", { name: "取消", exact: true });
await cancel.click({ timeout: 5000 });
await page.waitForTimeout(1500);
const list = await context.request.get(`${BASE}/api/metrics`);
const body = await list.json();
const assertions = [{
  id: "15c cancel leaves zero writes",
  pass: (body.data?.items ?? []).length === 0,
  detail: (body.data?.items ?? []).length
}, {
  id: "15c cancel closes modal",
  pass: !(await page.locator('[role=dialog]').isVisible().catch(() => false)),
  detail: "dialog closed"
}];
const result = { at: new Date().toISOString(), candidate: "project-lucy:metric-s5-build2-b62fc065", assertions, summary: { passed: assertions.filter((item) => item.pass).length, failed: assertions.filter((item) => !item.pass).length } };
await writeFile(path.join(OUT, "browser-cancel.json"), JSON.stringify(result, null, 2) + "\n");
await browser.close();
console.log(JSON.stringify(result, null, 2));
