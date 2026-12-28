import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

// REQ-0342 UI contract only. Use synthetic monitor responses, never a live session.
const examples = JSON.parse(readFileSync("server/modules/data-modeling/__tests__/monitor.v1.examples.json", "utf8"));
const example = (name: string) => examples.find((row: { case: string }) => row.case === name).body.data;
const product = { ...example("F05.unknown"), publication: { state: "published", batch_id: null } };
const run = example("F01.run");
const prefix = "/api/admin/data-modeling/observe";
const actions = ["product.read", "run.read", "log.read", "events.read"];
const lease = { leaseId: "ui-fixture", leaseMs: 4800, localActions: ["staging.read"] };
const pages = {
  "/products": { title: "数据产品", ready: "区域订单统计" },
  "/products/p012": { title: "产品详情", ready: "版本与计划" },
  "/runs": { title: "加工运行", ready: "定位失败步骤" },
  "/runs/r_2800": { title: "运行详情", ready: "唯一性检查失败" }
};

function payload(path: string) {
  if (path === "/scope") return { actions };
  if (path === "/products/p012") return product;
  if (path === "/runs/r_2800") return run;
  if (path.endsWith("/logs")) return example("F01.second");
  if (path !== "/products" && path !== "/runs") throw new Error("Unexpected fixture route " + path);
  const products = path === "/products";
  return {
    items: products ? [product] : [run], snapshot_id: "snap",
    publication_counts: products ? { staged: 0, published: 1 } : undefined,
    summary: { complete: true, total: 1, counts: products
      ? { fresh: 0, stale_warn: 0, stale_error: 0, unknown: 1 }
      : { failed: 1, running: 0, queued: 0, cancelled: 0, skipped: 0, succeeded: 0, unknown: 0 } }
  };
}

test.use({ timezoneId: "Asia/Shanghai" });
for (const [path, { title, ready }] of Object.entries(pages)) {
  test(`modeling header and recovery: ${title}`, async ({ page }, testInfo) => {
    let fail = false;
    const requestTimes: number[] = [];
    page.on("requestfinished", request => {
      if (new URL(request.url()).pathname === prefix + path) requestTimes.push(request.timing().responseEnd);
    });
    await page.route("**/api/**", async route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === "/api/auth/status") return route.fulfill({ json: { ok: true,
        data: { mode: "open", authEnabled: false, me: null, dataModelingEnabled: true } } });
      if (!pathname.startsWith(prefix + "/")) return route.fulfill({ json: { ok: true, data: {} } });
      const key = pathname.slice(prefix.length);
      if (key === "/capabilities") return route.fulfill({ json: { ...lease, enabled: true, actions } });
      if (fail && key === path) return route.fulfill({ status: 503, json: { error: { retry_after_seconds: 1 } } });
      const now = new Date().toISOString();
      return route.fulfill({ json: {
        ...lease, schema_version: "monitor.v1", request_id: "fixture", result: "PASS", error: null,
        data: payload(key), observed_at: now,
        page: ["/products", "/runs"].includes(key) || key.endsWith("/logs") ? { has_more: false, next_cursor: null } : null,
        sources: [{ source_kind: "worker", collected_at: now, availability: "available" }]
      } });
    });
    await page.bringToFront();
    await page.goto("/modeling" + path, { waitUntil: "domcontentloaded" });
    const main = page.getByRole("main");
    const header = main.getByTestId("page-header");
    await expect(main.getByText(ready, { exact: false }).first()).toBeVisible();
    const timing = await page.evaluate(async () => {
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      return { visibleMs: Math.round(performance.now()), focused: document.hasFocus() && !document.hidden };
    });
    if (process.env.LUCY_UI_SHOTS) expect(timing.focused).toBe(true);
    console.log(title, { ...timing, fixtureApiMs: requestTimes[0] });
    const verifyHeader = async () => {
      await expect(header.getByRole("heading", { level: 1 })).toContainText(title);
      await expect(header.getByTestId("page-header-badges")).toHaveCount(0);
      await expect(header).not.toContainText(/Asia\/Shanghai|UTC|GMT|观测于|查看加工运行|查看数据产品/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    };
    await verifyHeader();
    await expect(main.getByText(/观测于/)).toContainText(/GMT\+8/);
    if (path === "/products" || path === "/runs") {
      await expect(main.locator(".pl-metric-card strong button")).toHaveCount(0);
      await expect(main.locator(".pl-metric-card")).toHaveCount(4);
    }
    if (path === "/runs") {
      await expect(main.getByText("时间", { exact: true })).toBeVisible();
      await main.getByLabel("时间范围").selectOption("custom");
      await expect(main.getByLabel("开始时间")).toBeVisible();
      await main.getByRole("button", { name: "清空筛选" }).click();
      await expect(main.getByLabel("时间范围")).toHaveValue("24h");
    }
    if (path === "/products") {
      const group = main.getByRole("group", { name: "消费发布" });
      await group.getByRole("button", { name: /待审批/ }).click();
      await expect(main.getByTestId("empty-state")).toHaveAttribute("data-kind", "no-match");
      await group.getByRole("button", { name: "全部状态" }).click();
      await expect(main.getByText(ready, { exact: false }).first()).toBeVisible();
    }
    if (process.env.LUCY_UI_SHOTS) await page.screenshot({ path: testInfo.outputPath("success.png"), fullPage: true });
    fail = true;
    await header.getByRole("button", { name: /刷新/ }).click();
    await expect(main.getByRole("alert")).toContainText("来源暂不可用");
    await verifyHeader();
    await expect(main.getByText(/观测于/)).toHaveCount(0);
    if (process.env.LUCY_UI_SHOTS) await page.screenshot({ path: testInfo.outputPath("failure.png"), fullPage: true });
    fail = false;
    await main.getByRole("button", { name: "重新读取" }).click();
    await expect(main.getByText(ready, { exact: false }).first()).toBeVisible();
    await verifyHeader();
    if (path === "/products" || path === "/runs") {
      const row = main.getByRole("link", { name: "详情 →", exact: true });
      await row.focus();
      await row.press("Enter");
      const back = header.getByRole("button", { name: /返回/ });
      await expect(back).toBeVisible();
      await back.click();
      await expect(row).toBeFocused();
    }
  });
}
