import { buildAdminPassword } from "./run-credentials.mjs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "/Users/zhangxingchen/Projects/project-lucy/webui/node_modules/playwright/index.mjs";

const BASE = "http://127.0.0.1:55251";
const OUT = path.resolve("inbox/metric-s5-build2/evidence");
const XLSX = path.resolve(
  "docs/qa/uat/suites/metric-catalog/runs/2026-12-12-codex-claudecode-docker/evidence/fixtures/metrics-100.xlsx"
);

await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
await context.request.post(`${BASE}/api/auth/login`, {
  data: { adminId: "s5b2_admin", password: buildAdminPassword }
});
const page = await context.newPage();
const started = Date.now();
await page.goto(`${BASE}/metrics`, { waitUntil: "domcontentloaded" });
await page.getByTestId("metrics-empty-no-data").waitFor();
await page.getByTestId("metrics-import-btn").click();
await page.getByTestId("metric-csv-file-input").setInputFiles(XLSX);
const preflight = page.getByRole("button", { name: "预检变更" });
await preflight.waitFor();
await page.waitForFunction(() => {
  const button = [...document.querySelectorAll("button")].find((entry) =>
    entry.textContent?.includes("预检变更")
  );
  return button instanceof HTMLButtonElement && !button.disabled;
});
const mappingMs = Date.now() - started;
await preflight.click();
const confirm = page.getByRole("button", { name: "确认导入（100 条）" });
await confirm.waitFor({ timeout: 30000 });
await confirm.click();
await page.getByText("导入完成").waitFor({ timeout: 30000 }).catch(() => undefined);
const commitMs = Date.now() - started;
const list = await context.request.get(`${BASE}/api/metrics`);
const body = await list.json();
const ids = (body.data?.items ?? []).map((item) => item.id);
await page.screenshot({ path: path.join(OUT, "06-native-xlsx-100.png"), fullPage: true });
const result = {
  at: new Date().toISOString(),
  candidate: "project-lucy:metric-s5-build2-b62fc065",
  fixture: XLSX,
  mappingMs,
  commitMs,
  count: ids.length,
  sample: ids.slice(0, 3),
  pass: ids.length === 100
};
for (const id of ids) {
  await context.request.delete(`${BASE}/api/metrics/${id}`);
}
await writeFile(path.join(OUT, "browser-xlsx.json"), JSON.stringify(result, null, 2) + "\n");
await browser.close();
console.log(JSON.stringify(result, null, 2));
