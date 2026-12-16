import { buildAdminPassword } from "./run-credentials.mjs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "/Users/zhangxingchen/Projects/project-lucy/webui/node_modules/playwright/index.mjs";

const BASE = "http://127.0.0.1:55251";
const OUT = path.resolve("inbox/metric-s5-build2/evidence");
const RES = path.resolve("inbox/metric-s5-build2/resources");
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
await context.request.post(`${BASE}/api/auth/login`, {
  data: { adminId: "s5b2_admin", password: buildAdminPassword }
});

const cases = [
  ["columns-64.xlsx", true],
  ["columns-65.xlsx", false],
  ["physical-rows-10000.xlsx", true],
  ["physical-rows-10001.xlsx", false],
  ["zip-entries-1000.xlsx", true],
  ["zip-entries-1001.xlsx", false],
  ["file-10mib.xlsx", true],
  ["file-10mib-plus-1.xlsx", false],
  ["expanded-50mib.xlsx", true],
  ["expanded-50mib-plus-1.xlsx", false],
  ["scan-nodes-640000.xlsx", true],
  ["scan-nodes-640001.xlsx", false]
];
const assertions = [];
for (const [file, expectAccept] of cases) {
  const page = await context.newPage();
  await page.goto(`${BASE}/metrics`, { waitUntil: "domcontentloaded" });
  await page.getByTestId("metrics-import-btn").click();
  await page.getByTestId("metric-csv-file-input").setInputFiles(path.join(RES, file));
  await page.waitForTimeout(1800);
  const dialog = await page.locator('[role=dialog]').innerText().catch(() => "");
  const rejected = /超过|超限|上限|结构损坏|不支持|无法|ZIP|条目|列|行/.test(dialog) && !/映射数据共 100 行/.test(dialog);
  const accepted = /映射数据共 100 行/.test(dialog);
  const pass = expectAccept ? accepted : rejected;
  assertions.push({ file, expectAccept, pass, excerpt: dialog.slice(0, 500) });
  await page.screenshot({ path: path.join(OUT, `resource-${file}.png`), fullPage: true });
  await page.close();
}
const result = {
  at: new Date().toISOString(),
  candidate: "project-lucy:metric-s5-build2-b62fc065",
  assertions,
  summary: { passed: assertions.filter((item) => item.pass).length, failed: assertions.filter((item) => !item.pass).length }
};
await writeFile(path.join(OUT, "browser-resources.json"), JSON.stringify(result, null, 2) + "\n");
await browser.close();
console.log(JSON.stringify(result, null, 2));
