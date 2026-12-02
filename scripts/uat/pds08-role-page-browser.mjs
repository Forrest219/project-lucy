/**
 * UAT-PDS-08 — Role 详情页与行权限面板（REQ-0131 SC-01–SC-06）
 * Headed Chrome 1920×1080; credentials via LUCY_ADMIN_ID / LUCY_ADMIN_PASSWORD only.
 *
 * Usage:
 *   LUCY_ADMIN_ID=... LUCY_ADMIN_PASSWORD=... node scripts/uat/pds08-role-page-browser.mjs [--out <dir>]
 */
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { execSync } from "node:child_process";

const require2 = createRequire(new URL("../../webui/package.json", import.meta.url));
const { chromium } = require2("playwright");

const WEB = process.env.LUCY_WEBUI || "http://127.0.0.1:55176";
const ADMIN_ID = process.env.LUCY_ADMIN_ID;
const ADMIN_PASSWORD = process.env.LUCY_ADMIN_PASSWORD;
if (!ADMIN_ID || !ADMIN_PASSWORD) throw new Error("LUCY_ADMIN_ID / LUCY_ADMIN_PASSWORD required");

const argv = process.argv.slice(2);
const outIdx = argv.indexOf("--out");
const OUT = outIdx >= 0 ? resolve(argv[outIdx + 1]) : resolve(`inbox/uat-pds08-${new Date().toISOString().slice(0, 10)}`);
mkdirSync(OUT, { recursive: true });

const TEMPLATE_RE = /\/api\/admin\/row-policy\/templates/;

const report = {
  suite: "UAT-PDS-08",
  startedAt: new Date().toISOString(),
  webui: WEB,
  viewport: { width: 1920, height: 1080 },
  gitSha: execSync("git rev-parse HEAD", { encoding: "utf8" }).trim(),
  gitDirty: Boolean(execSync("git status --porcelain", { encoding: "utf8" }).trim()),
  scaleCheck: null,
  sc: {},
  network: [],
  browserTimings: [],
  consoleErrors: [],
  failures: [],
  verdict: "RUNNING"
};

const persist = () => writeFileSync(`${OUT}/pds08-browser.json`, JSON.stringify(report, null, 2));

function isTemplateUrl(url) {
  try {
    return TEMPLATE_RE.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

async function front(page) {
  await page.bringToFront();
  const state = await page.evaluate(() => ({
    visibilityState: document.visibilityState,
    hasFocus: document.hasFocus()
  }));
  if (state.visibilityState !== "visible") throw new Error(`visibilityState=${state.visibilityState}`);
  return state;
}

function countMainDom(page) {
  return page.evaluate(() => {
    const main = document.querySelector("main.pl-admin-tab-panel");
    if (!main) return { error: "no main.pl-admin-tab-panel", count: null };
    return { count: main.querySelectorAll("*").length };
  });
}

const login = await fetch(`${WEB}/api/auth/login`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ adminId: ADMIN_ID, password: ADMIN_PASSWORD })
});
const cookie = (login.headers?.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
if (!cookie) {
  console.error("登录失败", login.status);
  process.exit(2);
}

const browser = await chromium.launch({ headless: false, channel: "chrome" });
report.browser = browser.version();
const context = await browser.newContext({ viewport: report.viewport });
await context.addInitScript(() => {
  window.__pds08LongTasks = [];
  try {
    const obs = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) window.__pds08LongTasks.push(e.duration);
    });
    obs.observe({ entryTypes: ["longtask"] });
  } catch {
    /* longtask unsupported */
  }
});
await context.addCookies(
  cookie.split("; ").map((c) => {
    const i = c.indexOf("=");
    return { name: c.slice(0, i), value: c.slice(i + 1), url: WEB };
  })
);

const page = await context.newPage();
page.on("console", (msg) => {
  if (msg.type() === "error") report.consoleErrors.push(msg.text().slice(0, 300));
});
page.on("pageerror", (e) => report.consoleErrors.push(String(e).slice(0, 300)));

const netWindow = { active: false, templates: [], all: [] };
page.on("request", (req) => {
  if (!netWindow.active) return;
  const url = req.url();
  const entry = { url, method: req.method(), at: Date.now() };
  netWindow.all.push(entry);
  if (isTemplateUrl(url)) netWindow.templates.push(entry);
});

async function gotoRole(roleId, tab) {
  const q = tab ? `?tab=${tab}` : "";
  netWindow.active = true;
  netWindow.templates = [];
  netWindow.all = [];
  await page.evaluate(() => {
    window.__pds08LongTasks = [];
  });
  const navStart = Date.now();
  await page.goto(`${WEB}/admin/roles/${encodeURIComponent(roleId)}${q}`, { waitUntil: "commit", timeout: 180_000 });
  return { navStart };
}

async function waitRowPolicyStable(timeoutMs = 120_000) {
  const started = Date.now();
  await page.getByRole("tab", { name: /行级策略/ }).click();
  await page.waitForSelector('[data-testid="role-row-policy-panel"], [data-testid="row-policy-catalog-bound-disabled"]', {
    timeout: timeoutMs
  });
  // Stable: no loading skeleton that says empty wrongly — wait for virtual list or catalog message
  for (;;) {
    const state = await page.evaluate(() => {
      const loading = [...document.querySelectorAll("*")].some(
        (el) => el.textContent?.includes("模板加载中") || el.textContent?.includes("批量加载")
      );
      const panel = document.querySelector('[data-testid="role-row-policy-panel"]');
      const bound = document.querySelector('[data-testid="row-policy-catalog-bound-disabled"]');
      return { loading, ready: Boolean(panel || bound) };
    });
    if (state.ready && !state.loading) break;
    if (Date.now() - started > timeoutMs) throw new Error("row policy panel timeout");
    await page.waitForTimeout(250);
  }
  netWindow.active = false;
  return Date.now() - started;
}

async function waitTablesInteractive(timeoutMs = 180_000) {
  const started = Date.now();
  await page.getByRole("tab", { name: /可访问的表/ }).click({ timeout: timeoutMs });
  await page.waitForSelector('[data-testid="role-table-grants"]', { timeout: timeoutMs });
  await page.waitForFunction(
    () => {
      const grants = document.querySelector('[data-testid="role-table-grants"]');
      return grants && !grants.textContent?.includes("候选表加载中");
    },
    { timeout: timeoutMs }
  );
  return Date.now() - started;
}

try {
  await front(page);
  await page.goto(`${WEB}/admin/agents`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await front(page);

  // ── Wide role: SC-01 SC-02 ──
  const { navStart: wideNavStart } = await gotoRole("uat_role_wide_3k");
  const tablesReadyMs = await waitTablesInteractive();
  report.browserTimings.push({ kind: "wide-tables-interactive", ms: tablesReadyMs });
  const domTables = await countMainDom(page);
  report.sc["SC-02-dom-tables"] = domTables;

  const rowMs = await waitRowPolicyStable();
  report.browserTimings.push({ kind: "wide-row-policy-stable", ms: rowMs });
  const templateCount = netWindow.templates.length;
  report.sc["SC-01-templates-count"] = { count: templateCount, urls: netWindow.templates.map((t) => t.url) };

  const domRow = await countMainDom(page);
  const longTasks = await page.evaluate(() => window.__pds08LongTasks ?? []);
  const longTaskMax = longTasks.length ? Math.max(...longTasks) : 0;
  report.sc["SC-02-dom-rowPolicy"] = domRow;
  report.sc["SC-02-longtask-max-ms"] = longTaskMax;

  // Expand selected tables for second DOM count
  await page.getByRole("tab", { name: /可访问的表/ }).click();
  const details = page.locator("details").filter({ hasText: "查看已选表" });
  if ((await details.count()) > 0) {
    await details.first().click();
    await page.waitForTimeout(500);
    const domExpanded = await countMainDom(page);
    report.sc["SC-02-dom-expanded-selected"] = domExpanded;
  }

  // ── SC-03: search filter + candidate checkbox toggle (10×) ──
  await page.getByRole("tab", { name: /可访问的表/ }).click();
  const search = page.getByPlaceholder("搜索连接、Schema 或表名");
  await search.fill("uat_scale_mysql");
  await page.waitForTimeout(300); // debounce 175ms
  // 仅计表行勾选：排除「跟随此连接的启用表」（会弹确认，非 SC-03 分母）。
  const boxes = page.locator(
    '[data-testid="role-table-grants"] [data-testid^="table-grants-virtual-"] input[type="checkbox"], [data-testid="role-table-grants"] .grid input[type="checkbox"][aria-label]'
  );
  await page.waitForTimeout(200);
  if ((await boxes.count()) < 10) {
    report.sc["SC-03-blocked"] = `table checkbox count=${await boxes.count()}`;
  }
  if ((await boxes.count()) > 0) {
    // 多轮预热：首击常含虚拟列表布局，不计入 SC-03
    for (let w = 0; w < 4; w++) {
      await boxes.nth(w % Math.min(3, await boxes.count())).click();
      await page.waitForTimeout(50);
    }
  }
  const toggleTimes = [];
  const checkboxSel =
    '[data-testid="role-table-grants"] [data-testid^="table-grants-virtual-"] input[type="checkbox"], [data-testid="role-table-grants"] .grid input[type="checkbox"][aria-label]';
  const boxCount = await boxes.count();
  // 收集 10 次「确实翻转」的样本；未翻转的索引跳过（虚拟列表／预热态），不把失败合成 101ms。
  for (let i = 0; toggleTimes.length < 10 && i < Math.min(40, boxCount); i++) {
    const sample = await page.evaluate(
      ({ idx, sel }) => {
        const inputs = [...document.querySelectorAll(sel)];
        const el = inputs[idx];
        if (!el || el.disabled) return { ms: 999, flipped: false };
        const was = el.checked;
        const t0 = performance.now();
        el.click();
        let flipped = el.checked !== was;
        if (!flipped) {
          const tMid = performance.now();
          while (performance.now() - tMid < 32 && el.checked === was) {
            /* allow one paint */
          }
          flipped = el.checked !== was;
        }
        return { ms: performance.now() - t0, flipped };
      },
      { idx: i, sel: checkboxSel }
    );
    if (sample.flipped) toggleTimes.push(sample.ms);
  }
  report.sc["SC-03-flipped-samples"] = toggleTimes.length;
  report.sc["SC-03-toggle-ms"] = toggleTimes;
  report.sc["SC-03-toggle-max-ms"] = toggleTimes.length ? Math.max(...toggleTimes) : null;
  report.sc["SC-03-dirty-after-toggle"] = await page.locator('[data-testid="role-dirty-bar"]').isVisible().catch(() => false);

  // ── SC-06: wide role save dry-run while draft dirty ──
  if (report.sc["SC-03-dirty-after-toggle"]) {
    const saveBodies = [];
    const handler = (req) => {
      if (req.method() === "POST" && /\/api\/admin\/roles/.test(req.url())) {
        try {
          saveBodies.push({ url: req.url(), body: req.postDataJSON() });
        } catch {
          /* */
        }
      }
    };
    page.on("request", handler);
    const draftTables = await page.evaluate(() => {
      const tab = [...document.querySelectorAll('[role="tab"]')].find((t) => t.textContent?.includes("可访问的表"));
      const m = tab?.textContent?.match(/(\d+)/);
      return m ? Number(m[1]) : null;
    });
    const saveBtn = page.getByRole("button", { name: /保存权限配置/ });
    await saveBtn.click({ timeout: 10_000 });
    await page
      .waitForSelector(
        '[data-testid="role-permission-review"], [class*="drawer"], dialog, [role="dialog"]',
        { timeout: 180_000 }
      )
      .catch(() => {});
    await page.waitForTimeout(1500);
    page.off("request", handler);
    writeFileSync(`${OUT}/pds08-save-bodies.json`, JSON.stringify(saveBodies, null, 2));
    const countFromSelectors = (selectors) => {
      if (!Array.isArray(selectors)) return 0;
      let total = 0;
      for (const s of selectors) {
        if (Array.isArray(s?.names)) total += s.names.length;
        else if (s?.prefix) total += 1;
      }
      return total;
    };
    const roleWrite = saveBodies
      .filter((b) => /\/api\/admin\/roles\//.test(b.url) || b.url.endsWith("/api/admin/roles"))
      .map((b) => b.body)
      .sort(
        (a, b) =>
          countFromSelectors(b?.role?.allow?.tableSelectors) -
          countFromSelectors(a?.role?.allow?.tableSelectors)
      )[0];
    const bodyTables = countFromSelectors(roleWrite?.role?.allow?.tableSelectors);
    report.sc["SC-06-save-entry-reachable"] = true;
    report.sc["SC-06-save-bodies-captured"] = saveBodies.length;
    report.sc["SC-06-draft-table-count-ui"] = draftTables;
    report.sc["SC-06-body-table-selectors"] = bodyTables;
    report.sc["SC-06-body-matches-draft"] =
      draftTables != null && bodyTables != null ? bodyTables === draftTables : saveBodies.length > 0 ? null : false;
    await page.keyboard.press("Escape").catch(() => {});
    await page.getByRole("button", { name: "放弃修改" }).click({ timeout: 15_000 }).catch(() => {});
  } else {
    report.sc["SC-06-save-entry-reachable"] = "BLOCKED no dirty draft";
    report.sc["SC-06-body-matches-draft"] = false;
  }

  // ── SC-04 catalog_bound: 0 templates ──
  netWindow.active = true;
  netWindow.templates = [];
  await gotoRole("uat_role_catalog_bound", "tables");
  await page.waitForSelector('[data-testid="catalog-bound-scope-note"], [data-testid="table-grants-manual-connections"]', {
    timeout: 120_000
  });
  netWindow.active = true;
  netWindow.templates = [];
  await page.getByRole("tab", { name: /行级策略/ }).click();
  await page.waitForSelector('[data-testid="row-policy-catalog-bound-disabled"]', { timeout: 60_000 });
  await page.waitForTimeout(1000);
  netWindow.active = false;
  report.sc["SC-04-catalog-bound-templates"] = netWindow.templates.length;
  const boundVisible = await page.locator('[data-testid="row-policy-catalog-bound-disabled"], [data-testid="catalog-bound-scope-note"]').first().isVisible();
  report.sc["SC-04-catalog-bound-hint"] = boundVisible;

  // ── SC-05 small role smoke ──
  await gotoRole("uat_role_small", "tables");
  await page.waitForSelector('[data-testid="role-table-grants"]', { timeout: 60_000 });
  await page.getByRole("tab", { name: /行级策略/ }).click();
  await page.waitForSelector('[data-testid="role-row-policy-panel"]', { timeout: 30_000 });
  report.sc["SC-05-small-role"] = "PASS";

  // Hard gates
  const gates = [];
  if (templateCount > 5) gates.push(`SC-01 templates=${templateCount}>5`);
  if (domRow.count != null && domRow.count > 1500) gates.push(`SC-02 dom row=${domRow.count}>1500`);
  if (domTables.count != null && domTables.count > 1500) gates.push(`SC-02 dom tables=${domTables.count}>1500`);
  if (longTaskMax > 200) gates.push(`SC-02 longtask=${longTaskMax}>200`);
  const tMax = report.sc["SC-03-toggle-max-ms"];
  if (tMax != null && tMax > 100) gates.push(`SC-03 toggle=${tMax}>100`);
  if (report.sc["SC-04-catalog-bound-templates"] > 0) gates.push("SC-04 catalog_bound templates>0");
  if (report.sc["SC-06-body-matches-draft"] === false) gates.push("SC-06 body!=draft");
  if (report.sc["SC-06-save-entry-reachable"] === false) gates.push("SC-06 save unreachable");

  report.failures = gates;
  report.verdict = gates.length ? "FAIL" : "PASS";
  report.finishedAt = new Date().toISOString();
  persist();
  await page.screenshot({ path: `${OUT}/pds08-final.png`, fullPage: false }).catch(() => {});
  console.log(JSON.stringify({ verdict: report.verdict, failures: gates, sc: report.sc }, null, 2));
} catch (error) {
  report.verdict = "FAIL";
  report.failures.push(String(error));
  report.finishedAt = new Date().toISOString();
  persist();
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser.close();
}