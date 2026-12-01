/**
 * REQ-0146 写模块：write-agent-create。
 * 新建一个 uat_wpt_ Agent（UI 弹窗，确认创建为提交点击），再删除。
 */
export default {
  id: "write-agent-create",
  async fixture() {
    // Agent 每轮由 UI 新建；遗留对象由跑次开头的 removeLeftovers 清掉。
  },
  act: {
    async fill(ctx) {
    await ctx.goto("/admin/agents");
    await ctx.waitVisible('[data-testid="agent-refresh"]');
    await ctx.page.getByRole("button", { name: "新建 Agent", exact: true }).first().click();
    await ctx.waitVisible('[data-testid="new-agent-modal"]');
    const inputs = ctx.page.locator('[data-testid="new-agent-modal"] input.pl-input');
    await inputs.nth(0).fill("uat_wpt_agent");
    await inputs.nth(1).fill("页面趋势写操作夹具");
    // 选一个非禁用的角色（夹具需要至少一个有效角色）。
    // 角色候选异步加载：等 loading 消失且至少一个可选项出现。
    await ctx.page.waitForFunction(
      () => !document.querySelector('[data-testid="agent-roles-loading"]'),
      { timeout: 10_000 }
    ).catch(() => {});
    await ctx.page.waitForFunction(
      () => document.querySelectorAll('[data-testid="agent-role-option"]:not([disabled])').length > 0,
      { timeout: 10_000 }
    );
    const option = ctx.page.locator('[data-testid="agent-role-option"]:not([disabled])').first();
    if ((await option.count()) === 0) throw new Error("缺可用角色：Agent 创建夹具需要一个有效角色");
    await option.click();
    await ctx.page.getByRole("button", { name: "下一步：预览配置" }).click();
    await ctx.waitVisible('[data-testid="new-agent-modal"]');
    },
    commit: { select: "xpath://div[@data-testid='new-agent-modal']//button[normalize-space()='确认创建']" },
    ready: { any: ['[data-testid="agent-list-section"]'], gone: ['[data-testid="new-agent-modal"]'] }
  },
  async cleanup(ctx) {
    const removed = await ctx.api("/api/admin/agents/uat_wpt_agent", "DELETE", { dryRun: false });
    if (!removed.ok && removed.status !== 404) throw new Error(`Agent 删除失败：HTTP ${removed.status}`);
    // 读回：Agent 已不存在。
    const readback = await ctx.api("/api/admin/agents/uat_wpt_agent");
    if (readback.ok) throw new Error("Agent 清理读回失败：uat_wpt_agent 仍存在");
  }
};
