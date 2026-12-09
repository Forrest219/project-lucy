#!/usr/bin/env node
// Exploration only: open a page in foreground Chrome 1920x1080 with the admin session, screenshot, list controls.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const require = createRequire(new URL("../../webui/package.json", import.meta.url));
const { chromium } = require("playwright");
const [route, shot] = process.argv.slice(2);
const port = process.env.LUCY_DEMO_WEBUI_HOST_PORT;
const [name, value] = readFileSync("/tmp/w1a-cookie", "utf8").split("=");
const browser = await chromium.launch({ headless: false, channel: "chrome" });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
await ctx.addCookies([{ name, value, domain: "127.0.0.1", path: "/" }]);
const page = await ctx.newPage();
await page.goto(`http://127.0.0.1:${port}${route}`, { waitUntil: "networkidle", timeout: 60000 });
for (const text of process.argv.slice(4)) {
  await page.getByText(text, { exact: false }).first().click();
  await page.waitForTimeout(800);
}
await page.screenshot({ path: shot });
const controls = await page.$$eval("button, a[role=tab], [role=tab], [role=checkbox], input[type=checkbox], [role=switch]", (els) =>
  els.map((e) => `${e.tagName.toLowerCase()}${e.getAttribute("role") ? "[" + e.getAttribute("role") + "]" : ""}: ${(e.innerText || e.getAttribute("aria-label") || e.getAttribute("name") || "").trim().replace(/\s+/g, " ").slice(0, 60)}`).filter((s) => !s.endsWith(": ")));
console.log(controls.slice(0, 80).join("\n"));
await browser.close();
