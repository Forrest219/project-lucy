import { writeFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, "../../../../../../..");
const WEB = "http://127.0.0.1:55176";
const CONN = "slow-mysql";
const SCHEMA = "slow_gauge";
const require = createRequire(path.join(REPO, "webui/package.json"));
const { chromium } = require("@playwright/test");
const out = path.join(__dirname, "ltp07.json");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const login = await fetch(`${WEB}/api/auth/login`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ adminId: "xingchen", password: "LucyDemo2026!" })
});
const cookies = (login.headers.getSetCookie?.() ?? []).map((raw) => {
  const [nv] = raw.split(";");
  const eq = nv.indexOf("=");
  return { name: nv.slice(0, eq), value: nv.slice(eq + 1), domain: "127.0.0.1", path: "/" };
});

const browser = await chromium.launch({ headless: false, channel: "chrome" });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
await ctx.addCookies(cookies);
const page = await ctx.newPage();
await page.route(/\/api\/connections\/slow-mysql\/live-tables/, async (route) => {
  await route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      ok: true,
      data: {
        status: "error",
        connectionId: CONN,
        schema: SCHEMA,
        tables: [],
        fetchedAt: new Date().toISOString(),
        cached: false,
        reason: "CONNECTION_FAILED",
        wireProtocol: "mysql",
        servedFrom: "live"
      }
    })
  });
});
await page.goto(`${WEB}/connections`, { waitUntil: "domcontentloaded" });
await page.waitForSelector(`[data-testid="live-table-list-toggle-${CONN}-${SCHEMA}"]`, {
  timeout: 120_000
});
const toggle = page.getByTestId(`live-table-list-toggle-${CONN}-${SCHEMA}`);
await toggle.scrollIntoViewIfNeeded();
if ((await toggle.getAttribute("aria-expanded")) === "true") await toggle.click();
await toggle.click();
await page.waitForFunction(
  ({ conn, schema }) => {
    const panel = document.querySelector(`[data-testid="live-table-list-${conn}-${schema}"]`);
    if (!panel) return false;
    const t = panel.innerText || "";
    return t.length > 0 && !/读取中/.test(t);
  },
  { conn: CONN, schema: SCHEMA },
  { timeout: 30_000 }
);
const panel = await page.getByTestId(`live-table-list-${CONN}-${SCHEMA}`).innerText();
const result = {
  panel,
  pass: /无法连接数据库/.test(panel) && !/读取中/.test(panel)
};
writeFileSync(out, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result));
await page.screenshot({ path: path.join(__dirname, "ltp07.png") });
await browser.close();
process.exit(result.pass ? 0 : 1);
