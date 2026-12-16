import { buildAdminPassword } from "./run-credentials.mjs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "/Users/zhangxingchen/Projects/project-lucy/webui/node_modules/playwright/index.mjs";

const BASE = "http://127.0.0.1:55251";
const OUT = path.resolve("inbox/metric-s5-build2/evidence");
const FILE = path.resolve("inbox/metric-s5-build2/resources-14b/duplicate-header.xlsx");
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
await context.request.post(`${BASE}/api/auth/login`, {
  data: { adminId: "s5b2_admin", password: buildAdminPassword }
});
const page = await context.newPage();
await page.goto(`${BASE}/metrics`, { waitUntil: "domcontentloaded" });
await page.getByTestId("metrics-import-btn").click();
await page.getByTestId("metric-csv-file-input").setInputFiles(FILE);

// After the 14B fix, duplicate/empty/merged headers are rejected before a
// mapping is produced: the structural error must surface immediately and both
// preflight and commit must stay unavailable so an invalid workbook can never
// be written.
await page.getByRole("alert").filter({ hasText: "表头重复" }).waitFor({ timeout: 15000 });
const alertText = await page.getByRole("alert").filter({ hasText: "表头重复" }).innerText();
const preflight = page.getByTestId("metric-csv-preview-btn");
const preflightDisabled = await preflight.isDisabled();
// No preview receipt means no commit action is ever offered.
const commitCount = await page.getByTestId("metric-csv-commit-btn").count();
const previewResultCount = await page.getByTestId("metric-csv-preview-result").count();

const dialog = await page.getByTestId("metric-import-modal").innerText();
const pass =
  /表头重复/.test(alertText) &&
  preflightDisabled &&
  commitCount === 0 &&
  previewResultCount === 0 &&
  /表头重复/.test(dialog);
const result = {
  at: new Date().toISOString(),
  candidate: "project-lucy:metric-s5-build2-b62fc065",
  assertions: [
    {
      id: "14b duplicate header rejected before mapping",
      pass,
      detail: { alertText, preflightDisabled, commitCount, previewResultCount },
      excerpt: dialog.slice(0, 900)
    }
  ],
  summary: { passed: pass ? 1 : 0, failed: pass ? 0 : 1 }
};
await page.screenshot({ path: path.join(OUT, "14b-duplicate-mapped.png"), fullPage: true });
await writeFile(path.join(OUT, "browser-14b-mapped.json"), JSON.stringify(result, null, 2) + "\n");
await browser.close();
console.log(JSON.stringify(result, null, 2));
