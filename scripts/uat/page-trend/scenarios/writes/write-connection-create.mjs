/**
 * REQ-0146 写模块：write-connection-create。
 * 新建一条 uat_wpt_ 连接（sqlite 驱动，不碰真实库），再删除。清理按 D14 等待
 * execution.reload.state 不为 running（不等待 reloadingConnections），并等本轮引起的
 * reload_required 结束。
 */
export default {
  id: "write-connection-create",
  async fixture(ctx) {
    // 连接夹具每轮由 UI 自建；这里只确保上一轮遗留已被清掉。
    const response = await ctx.api(`/api/connections/${encodeURIComponent("uat_wpt_conn")}`, "GET").catch(() => null);
    if (response?.ok) {
      const removed = await ctx.api(`/api/connections/uat_wpt_conn/remove`, "POST", { dryRun: false, deleteSecret: true, deleteAssets: true });
      if (!removed.ok) throw new Error(`遗留连接 uat_wpt_conn 删除失败：HTTP ${removed.status}`);
      await waitSettled(ctx);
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
    await ctx.page.locator('[data-testid="create-connection-id"]').fill("uat_wpt_conn");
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
    const removed = await ctx.api("/api/connections/uat_wpt_conn/remove", "POST", { dryRun: false, deleteSecret: true, deleteAssets: true });
    if (!removed.ok) throw new Error(`连接删除失败：HTTP ${removed.status}`);
    // 读回：连接已不存在。
    const readback = await ctx.api("/api/connections");
    if ((readback.body?.data ?? []).some((connection) => connection?.id === "uat_wpt_conn")) {
      throw new Error("连接清理读回失败：uat_wpt_conn 仍存在");
    }
    // 连接类：等待 execution.reload.state 不为 running，并等 reload_required 结束（D14）。
    await waitSettled(ctx);
  }
};

async function waitSettled(ctx) {
  const startedAt = Date.now();
  for (;;) {
    const status = await ctx.api("/api/admin/mcp-runtime/status").catch(() => null);
    const execution = status?.body?.data?.execution ?? status?.body?.execution;
    if (execution?.reload?.state !== "running" && execution?.activation !== "reload_required") return;
    if (Date.now() - startedAt > 60_000) {
      throw new Error(`EXECUTION_RELOAD_TIMEOUT：reload.state=${execution?.reload?.state} activation=${execution?.activation}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}
