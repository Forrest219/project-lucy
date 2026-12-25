#!/usr/bin/env node
/**
 * UAT-SUITE-GLOBAL-SHELL — 真实前台 Chrome 浏览器壳层、原语与多视口计时脚本（REQ-0214 2/4）。
 *
 * 检查项：
 *   1. 7 分组 / 28 入口 + /help 在 1920×1080、1440×900、1280×800 三视口下：
 *      - PageHeader 存在、唯一 H1（且 28 入口首屏 H1 === navigation.ts 侧栏名称）
 *      - 无重复同名末项面包屑（重点验证 /admin/ops-steps、/admin/tokens）
 *      - 无文档级横向溢出（scrollWidth <= innerWidth）
 *      - 页头可见动作 <= 3，且同一 action group 至多 1 个 primary
 *      - 分列记录 primaryReadyMs 与同窗口 apiDurationMs
 *   2. 5 个基准页（/admin/tokens、/catalog、/skills、/connections/enabled-tables、/admin/agents）：
 *      - Catalog 零 .pl-status-badge；StatusPill size="xs" 实测字号 >= 12px
 *      - 可触发浮层（new-agent-modal、revoke-token-dialog、renew-token-dialog、yaml-preview-drawer、skill-preflight）：
 *        role="dialog"、aria-modal="true"、焦点进入、Esc 关闭、关闭后焦点归还触发器
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const SIDEBAR_ROUTES = [
  { group: "运行状态", path: "/overview", label: "系统概览" },
  { group: "运行状态", path: "/ops/calls", label: "调用监控" },
  { group: "运行状态", path: "/admin/usage", label: "使用概况" },
  { group: "运行状态", path: "/admin/ops-steps", label: "运维步骤" },
  { group: "数据接入", path: "/connections", label: "连接概览" },
  { group: "数据接入", path: "/connections/enabled-tables", label: "启用表范围" },
  { group: "业务上下文", path: "/catalog", label: "语义资产" },
  { group: "业务上下文", path: "/wiki", label: "业务 Wiki" },
  { group: "业务上下文", path: "/skills", label: "业务 Skill" },
  { group: "业务上下文", path: "/metrics", label: "指标清单" },
  { group: "语义发布", path: "/publish/workbench", label: "发布工作台" },
  { group: "语义发布", path: "/publish/history", label: "发布记录" },
  { group: "质量评测", path: "/eval/cases", label: "评测用例" },
  { group: "质量评测", path: "/eval/runs", label: "运行历史" },
  { group: "质量评测", path: "/eval/monitor", label: "趋势监控" },
  { group: "质量评测", path: "/eval/field-questions", label: "现场提问" },
  { group: "质量评测", path: "/eval/security-candidates", label: "安全评测候选" },
  { group: "访问治理", path: "/admin/agents", label: "Agent" },
  { group: "访问治理", path: "/admin/tokens", label: "Token 凭据" },
  { group: "访问治理", path: "/admin/roles", label: "角色权限" },
  { group: "访问治理", path: "/admin/row-policies", label: "行权限视图" },
  { group: "访问治理", path: "/admin/access-map", label: "访问关系图" },
  { group: "访问治理", path: "/admin/audit", label: "访问日志" },
  { group: "访问治理", path: "/admin/mcp-playground", label: "MCP 调试台" },
  { group: "访问治理", path: "/admin/config-audit", label: "配置审计" },
  { group: "系统设置", path: "/admin/branding", label: "品牌外观" },
  { group: "系统设置", path: "/admin/accounts", label: "登录账户" },
  { group: "系统设置", path: "/admin/version", label: "版本信息" }
];

const EXTRA_SHELL_ROUTES = [
  { group: "帮助", path: "/help", label: "帮助手册", allowAnyH1: true }
];

const BENCHMARKS = [
  { path: "/admin/tokens", key: "tokens", overlayKind: "tokens-revoke" },
  { path: "/catalog", key: "catalog", overlayKind: "catalog-check" },
  { path: "/skills", key: "skills", overlayKind: "skills-preflight" },
  { path: "/connections/enabled-tables", key: "enabled-tables", overlayKind: "whitelist-drawer" },
  { path: "/admin/agents", key: "agents", overlayKind: "agents-new" }
];

const VIEWPORTS = [
  { name: "1920x1080", width: 1920, height: 1080 },
  { name: "1440x900", width: 1440, height: 900 },
  { name: "1280x800", width: 1280, height: 800 }
];

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) flags[key] = true;
    else {
      flags[key] = next;
      i += 1;
    }
  }
  return flags;
}

function readCredentials(flags) {
  const lines = readFileSync(String(flags.creds), "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return {
    url: (flags.webui ? String(flags.webui) : lines[0]).replace(/\/$/, ""),
    adminId: lines[1],
    password: lines[2]
  };
}

function loadPlaywright() {
  const req = createRequire(path.join(REPO_ROOT, "webui", "package.json"));
  return req("playwright");
}

async function collectRouteFacts(page) {
  return page.evaluate(() => {
    const header = document.querySelector('[data-testid="page-header"]');
    const h1s = [...document.querySelectorAll("h1")]
      .map((el) => (el.textContent ?? "").replace(/\s+/g, " ").trim())
      .filter(Boolean);
    const breadcrumbNode = header?.querySelector(".pl-breadcrumbs");
    const breadcrumbs = breadcrumbNode
      ? [...breadcrumbNode.querySelectorAll("li, a, span")]
          .map((el) => (el.textContent ?? "").replace(/\s+/g, " ").trim())
          .filter((t) => t && t !== "/")
      : [];
    const headerActions = header ? header.querySelector('[data-testid="page-header-actions"]') : null;
    const headerButtons = headerActions
      ? [...headerActions.querySelectorAll("button, a")].filter((el) => {
          const style = getComputedStyle(el);
          return style.display !== "none" && style.visibility !== "hidden" && el.getBoundingClientRect().width > 0;
        })
      : [];

    const actionGroups = [
      ...document.querySelectorAll(
        '[data-testid="page-header-actions"], .pl-dialog-actions, .pl-drawer-footer, .pl-floating-dock, [role="group"]'
      )
    ];
    const primaryViolations = [];
    for (const group of actionGroups) {
      const primaries = [...group.querySelectorAll(".pl-btn--primary")].filter((el) => {
        const style = getComputedStyle(el);
        return style.display !== "none" && style.visibility !== "hidden" && el.getBoundingClientRect().width > 0;
      });
      if (primaries.length > 1) {
        primaryViolations.push({ count: primaries.length, className: group.className });
      }
    }

    const overflowPx = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);

    const apiEntries = performance
      .getEntriesByType("resource")
      .filter((entry) => {
        try {
          const u = new URL(entry.name, location.origin);
          return u.pathname.startsWith("/api/");
        } catch {
          return false;
        }
      })
      .map((entry) => ({
        path: new URL(entry.name, location.origin).pathname,
        durationMs: Number(entry.duration.toFixed(1))
      }));

    const apiDurationMs = apiEntries.length > 0 ? Math.max(...apiEntries.map((e) => e.durationMs)) : null;

    const statusBadges = document.querySelectorAll(".pl-status-badge").length;
    const xsPills = [...document.querySelectorAll('[data-size="xs"]')].map((el) =>
      parseFloat(getComputedStyle(el).fontSize || "0")
    );

    return {
      hasPageHeader: Boolean(header),
      h1s,
      breadcrumbs,
      headerActionCount: headerButtons.length,
      primaryViolations,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      overflowPx,
      apiDurationMs,
      apiCount: apiEntries.length,
      statusBadges,
      xsPillMinFontPx: xsPills.length > 0 ? Math.min(...xsPills) : null
    };
  });
}

async function runOverlayCheck(page, kind, screenshotPath) {
  const result = {
    kind,
    status: "skipped",
    reason: null,
    dialogSelector: null,
    role: null,
    ariaModal: null,
    focusEntered: null,
    escClosed: null,
    focusReturned: null
  };

  let trigger = null;
  let dialogSelector = null;

  if (kind === "tokens-revoke") {
    trigger = page.locator('button[title="定向吊销"]').first();
    if ((await trigger.count()) === 0) {
      result.reason = "no revocable token row";
      return result;
    }
    dialogSelector = '[data-testid="revoke-token-dialog"]';
  } else if (kind === "tokens-renew") {
    trigger = page.locator('button[title="续期"]').first();
    if ((await trigger.count()) === 0) {
      result.reason = "no renewable token row";
      return result;
    }
    dialogSelector = '[data-testid="renew-token-dialog"]';
  } else if (kind === "agents-new") {
    trigger = page.getByRole("button", { name: "新建 Agent", exact: true }).first();
    if ((await trigger.count()) === 0) {
      result.reason = "no 新建 Agent button";
      return result;
    }
    dialogSelector = '[data-testid="new-agent-modal"]';
  } else if (kind === "whitelist-drawer") {
    const rowCheckbox = page.locator('[data-testid="pl-whitelist-table"] input[type="checkbox"]').first();
    if ((await rowCheckbox.count()) === 0) {
      result.reason = "no table row checkbox";
      return result;
    }
    await rowCheckbox.click();
    trigger = page.getByRole("button", { name: "预览 YAML", exact: true }).first();
    if ((await trigger.count()) === 0) {
      result.reason = "no 预览 YAML button";
      return result;
    }
    dialogSelector = '[data-testid="yaml-preview-drawer"]';
  } else if (kind === "skills-preflight") {
    const newBtn = page.getByRole("button", { name: "新建 Skill", exact: true }).first();
    if ((await newBtn.count()) === 0) {
      result.reason = "no 新建 Skill button";
      return result;
    }
    await newBtn.click();
    const nameInput = page.locator('[data-testid="skill-field-name"]').first();
    await nameInput.waitFor({ state: "visible", timeout: 5_000 });
    await nameInput.fill("uat_temp_skill");
    const titleInput = page.locator('[data-testid="skill-field-title"]').first();
    if ((await titleInput.count()) > 0) {
      await titleInput.fill("UAT 临时 Skill");
    }
    const contentInput = page.locator('[data-testid="skill-field-content"]').first();
    if ((await contentInput.count()) > 0) {
      await contentInput.fill("# UAT 临时 Skill\n\n仅用于验证 ModalDialog 焦点与 Esc 关闭。\n");
    }
    trigger = page.locator('[data-testid="skill-save"]').first();
    await trigger.waitFor({ state: "visible", timeout: 5_000 });
    dialogSelector = '[data-testid="skill-preflight"]';
  } else {
    return result;
  }

  result.dialogSelector = dialogSelector;
  await trigger.focus();
  await trigger.click();

  const dialog = page.locator(dialogSelector).first();
  await dialog.waitFor({ state: "visible", timeout: 10_000 });

  await page
    .waitForFunction(
      (sel) => {
        const node = document.querySelector(sel);
        const active = document.activeElement;
        return Boolean(node && active && node.contains(active));
      },
      dialogSelector,
      { timeout: 5_000 }
    )
    .catch(() => {});

  const state = await page.evaluate((sel) => {
    const node = document.querySelector(sel);
    const active = document.activeElement;
    return {
      role: node?.getAttribute("role") ?? null,
      ariaModal: node?.getAttribute("aria-modal") ?? null,
      focusEntered: Boolean(node && active && node.contains(active))
    };
  }, dialogSelector);

  result.role = state.role;
  result.ariaModal = state.ariaModal;
  result.focusEntered = state.focusEntered;

  if (screenshotPath) {
    await page.screenshot({ path: screenshotPath }).catch(() => {});
  }

  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden", timeout: 5_000 }).catch(() => {});
  const stillOpen = (await page.locator(dialogSelector).count()) > 0;
  result.escClosed = !stillOpen;

  if (result.escClosed) {
    const handle = await trigger.elementHandle().catch(() => null);
    if (handle) {
      await page
        .waitForFunction((target) => document.activeElement === target, handle, { timeout: 3_000 })
        .catch(() => {});
      result.focusReturned = await page.evaluate((target) => document.activeElement === target, handle);
    }
  }

  const ok =
    result.role === "dialog" &&
    result.ariaModal === "true" &&
    result.focusEntered === true &&
    result.escClosed === true &&
    result.focusReturned === true;
  result.status = ok ? "PASS" : "FAIL";
  return result;
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const creds = readCredentials(flags);
  const outDir = path.resolve(String(flags.out));
  const shotDir = path.join(outDir, "screenshots");
  mkdirSync(shotDir, { recursive: true });

  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({
    headless: false,
    channel: "chrome",
    args: ["--window-size=1920,1080", "--window-position=0,0"]
  });

  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const loginRes = await context.request.post(`${creds.url}/api/auth/login`, {
    data: { adminId: creds.adminId, password: creds.password }
  });
  if (!loginRes.ok()) {
    throw new Error(`Login failed: ${loginRes.status()}`);
  }

  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));

  const routeResults = [];
  const allRoutes = [...SIDEBAR_ROUTES, ...EXTRA_SHELL_ROUTES];

  for (const vp of VIEWPORTS) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    for (const route of allRoutes) {
      const start = performance.now();
      await page.goto(`${creds.url}${route.path}`, { waitUntil: "domcontentloaded", timeout: 25_000 });
      await page.locator('[data-testid="page-header"]').first().waitFor({ state: "visible", timeout: 20_000 });
      // Wait briefly for network/loading regions to settle cleanly for primaryReady timing
      await page
        .waitForFunction(() => !document.querySelector('[aria-busy="true"]'), null, { timeout: 8_000 })
        .catch(() => {});
      const primaryReadyMs = Number((performance.now() - start).toFixed(1));
      const facts = await collectRouteFacts(page);

      const h1Match = route.allowAnyH1 ? facts.h1s.length === 1 : facts.h1s.length === 1 && facts.h1s[0] === route.label;
      const breadcrumbDup =
        facts.breadcrumbs.length > 0 &&
        facts.h1s.length === 1 &&
        facts.breadcrumbs[facts.breadcrumbs.length - 1] === facts.h1s[0];
      const pass =
        facts.hasPageHeader &&
        h1Match &&
        !breadcrumbDup &&
        facts.overflowPx === 0 &&
        facts.headerActionCount <= 3 &&
        facts.primaryViolations.length === 0;

      routeResults.push({
        viewport: vp.name,
        path: route.path,
        label: route.label,
        primaryReadyMs,
        apiDurationMs: facts.apiDurationMs,
        hasPageHeader: facts.hasPageHeader,
        h1s: facts.h1s,
        breadcrumbDup,
        overflowPx: facts.overflowPx,
        headerActionCount: facts.headerActionCount,
        primaryViolations: facts.primaryViolations,
        statusBadges: facts.statusBadges,
        xsPillMinFontPx: facts.xsPillMinFontPx,
        status: pass ? "PASS" : "FAIL"
      });
    }
  }

  // Benchmark overlays check at 1440x900 and 1280x800
  const overlayResults = [];
  for (const vp of VIEWPORTS.slice(1)) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    for (const bench of BENCHMARKS) {
      await page.goto(`${creds.url}${bench.path}`, { waitUntil: "domcontentloaded", timeout: 25_000 });
      await page.locator('[data-testid="page-header"]').first().waitFor({ state: "visible", timeout: 20_000 });
      await page
        .waitForFunction(() => !document.querySelector('[aria-busy="true"]'), null, { timeout: 8_000 })
        .catch(() => {});
      await page.screenshot({ path: path.join(shotDir, `${bench.key}-${vp.name}.png`) });

      if (bench.key === "tokens") {
        overlayResults.push({
          viewport: vp.name,
          page: bench.path,
          ...(await runOverlayCheck(page, "tokens-revoke", path.join(shotDir, `tokens-revoke-${vp.name}.png`)))
        });
        overlayResults.push({
          viewport: vp.name,
          page: bench.path,
          ...(await runOverlayCheck(page, "tokens-renew", path.join(shotDir, `tokens-renew-${vp.name}.png`)))
        });
      } else if (bench.key === "agents") {
        overlayResults.push({
          viewport: vp.name,
          page: bench.path,
          ...(await runOverlayCheck(page, "agents-new", path.join(shotDir, `agents-new-${vp.name}.png`)))
        });
      } else if (bench.key === "enabled-tables") {
        overlayResults.push({
          viewport: vp.name,
          page: bench.path,
          ...(await runOverlayCheck(page, "whitelist-drawer", path.join(shotDir, `whitelist-drawer-${vp.name}.png`)))
        });
      } else if (bench.key === "skills") {
        overlayResults.push({
          viewport: vp.name,
          page: bench.path,
          ...(await runOverlayCheck(page, "skills-preflight", path.join(shotDir, `skills-preflight-${vp.name}.png`)))
        });
      }
    }
  }

  const versionRes = await context.request.get(`${creds.url}/api/version`);
  const versionData = await versionRes.json();

  await browser.close();

  const routeFails = routeResults.filter((r) => r.status !== "PASS");
  const overlayFails = overlayResults.filter((o) => o.status === "FAIL");
  const catalogRows = routeResults.filter((r) => r.path === "/catalog");
  const catalogBadgeViolations = catalogRows.filter((r) => r.statusBadges > 0);
  const xsFontViolations = routeResults.filter((r) => r.xsPillMinFontPx !== null && r.xsPillMinFontPx < 12);

  const summary = {
    executedAt: new Date().toISOString(),
    browserMode: "foreground (headless: false, Google Chrome)",
    version: versionData.data,
    totalRouteChecks: routeResults.length,
    routePassCount: routeResults.length - routeFails.length,
    routeFailCount: routeFails.length,
    overlayChecks: overlayResults.length,
    overlayPassCount: overlayResults.filter((o) => o.status === "PASS").length,
    overlayFailCount: overlayFails.length,
    overlaySkippedCount: overlayResults.filter((o) => o.status === "skipped").length,
    catalogBadgeViolations: catalogBadgeViolations.length,
    xsFontViolations: xsFontViolations.length,
    pageErrors
  };

  writeFileSync(
    path.join(outDir, "global-shell-uat.json"),
    JSON.stringify({ summary, routeResults, overlayResults }, null, 2)
  );

  console.log(JSON.stringify(summary, null, 2));
  if (routeFails.length > 0) {
    console.log("ROUTE FAILS:", JSON.stringify(routeFails, null, 2));
  }
  if (overlayFails.length > 0) {
    console.log("OVERLAY FAILS:", JSON.stringify(overlayFails, null, 2));
  }
  process.exit(routeFails.length > 0 || overlayFails.length > 0 || pageErrors.length > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(2);
});
