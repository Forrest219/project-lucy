/**
 * REQ-0146 写模块：write-role-create。
 * 新建一个 uat_wpt_ 角色（/admin/roles/new；业务问答预置工具默认已选），
 * 填表不计入，起点是审阅抽屉里的确认，再删除。
 */
export default {
  id: "write-role-create",
  async fixture() {
    // 角色每轮由 UI 新建；遗留对象由跑次开头的 removeLeftovers 清掉。
  },
  act: {
    async fill(ctx) {
    await ctx.goto("/admin/roles/new");
    await ctx.waitVisible("#role-id-input");
    await ctx.page.locator("#role-id-input").fill("uat_wpt_role");
    // 保存权限配置：发起 dryRun 预检并打开审阅抽屉（钟外）。
    await ctx.page.getByRole("button", { name: "保存权限配置", exact: true }).click();
    await ctx.waitVisible('[data-testid="role-permission-review-drawer"]');
    },
  // 有审阅抽屉时，计时起点是抽屉里的确认（D14）。
    commit: { select: '[data-testid="role-review-confirm"]' },
    ready: { any: ['[role="tablist"][aria-label="Role 权限编辑面"]'], gone: ['[data-testid="role-permission-review-drawer"]'] }
  },
  async cleanup(ctx) {
    const removed = await ctx.api("/api/admin/roles/uat_wpt_role", "DELETE", { dryRun: false });
    if (!removed.ok && removed.status !== 404) throw new Error(`角色删除失败：HTTP ${removed.status}`);
    // 读回：角色已不存在。
    const readback = await ctx.api("/api/admin/roles/uat_wpt_role");
    if (readback.ok) throw new Error("角色清理读回失败：uat_wpt_role 仍存在");
  }
};
