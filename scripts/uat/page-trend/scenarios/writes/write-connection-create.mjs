/**
 * REQ-0146 写模块：write-connection-create。
 * 新建一条 uat_wpt_ 连接（sqlite 驱动，不碰真实库），再删除。清理按 D14 等待
 * execution.reload.state 不为 running（不等待 reloadingConnections），并等本轮引起的
 * reload_required 结束。
 */
import { waitExecutionSettled, WRITE_PREFIX } from "../../writes.mjs";

export const CONNECTION_ID = `${WRITE_PREFIX}conn`;

export default {
  id: "write-connection-create",
  async fixture(ctx) {
    // 连接夹具每轮由 UI 自建；这里只确保上一轮遗留已被清掉。
    // F-06：/api/connections 返回 data.connections；单查路由不存在，用列表判断。
    const connections = (await ctx.api("/api/connections")).body?.data?.connections ?? [];
    if (connections.some((connection) => connection?.id === CONNECTION_ID)) {
      const removed = await ctx.api(`/api/connections/${CONNECTION_ID}/remove`, "POST", { dryRun: false, deleteSecret: true, deleteAssets: true });
      if (!removed.ok) throw new Error(`遗留连接 ${CONNECTION_ID} 删除失败：HTTP ${removed.status}`);
      await waitExecutionSettled(ctx);
    }
  },
  act: {
    async fill(ctx) {
      await ctx.goto("/connections");
      await ctx.waitVisible('[data-testid="create-connection-btn"], [data-testid="create-connection-empty-btn"]');
      const opened = await ctx.page
        .locator('[data-testid="create-connection-btn"]')
        .first()
        .isVisible()
        .catch(() => false);
      await (opened
        ? ctx.page.locator('[data-testid="create-connection-btn"]').first().click()
        : ctx.page.locator('[data-testid="create-connection-empty-btn"]').first().click());
      await ctx.waitVisible('[data-testid="create-connection-drawer"]');
      await ctx.page.locator('[data-testid="create-connection-id"]').fill(CONNECTION_ID);
      await ctx.page.locator('[data-testid="create-connection-driver"]').selectOption("sqlite");
      await ctx.page.locator('[data-testid="create-connection-database"]').fill("uat-wpt-fixture.db");
      // 进入提交步（预览按钮把抽屉切到 submit 步）。
      await ctx.page.locator('[data-testid="create-connection-preview-btn"]').click();
      await ctx.waitVisible('[data-testid="create-connection-confirm-btn"]');
    },
    commit: { select: '[data-testid="create-connection-confirm-btn"]' },
    ready: { any: ['[data-testid="create-connection-success"]'] }
  },
  async cleanup(ctx) {
    const removed = await ctx.api(`/api/connections/${CONNECTION_ID}/remove`, "POST", { dryRun: false, deleteSecret: true, deleteAssets: true });
    if (!removed.ok) throw new Error(`连接删除失败：HTTP ${removed.status}`);
    // 读回：连接已不存在（F-06：读 data.connections）。
    const readback = await ctx.api("/api/connections");
    if ((readback.body?.data?.connections ?? []).some((connection) => connection?.id === CONNECTION_ID)) {
      throw new Error(`连接清理读回失败：${CONNECTION_ID} 仍存在`);
    }
    // 连接类：等待 execution.reload.state 不为 running，并等 reload_required 结束（D14）。
    await waitExecutionSettled(ctx);
  }
};
