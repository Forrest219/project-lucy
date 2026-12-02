/**
 * REQ-0146 写模块：write-role-create。
 * 每轮用唯一 ID 新建一个 uat_wpt_ 角色（/admin/roles/new），填表不计入，
 * 起点是审阅抽屉里的确认，再删除。
 *
 * F-07：服务端对含 table-touching 工具（lucy_query／lucy_freshness 等）的角色要求
 * 非空 allow.connections，且 DELETE 过的 roleId 永久墓碑化（ROLE_ID_RETIRED）。
 * 因此：每轮生成唯一 ID；工具只授 lucy_catalog（不在 table-touching 清单里），
 * 无需 connections。
 */
const ROLE_PREFIX = "uat_wpt_role_";
const SAFE_TOOL = "lucy_catalog";
let roleSeq = 0;

export default {
  id: "write-role-create",
  async fixture(ctx) {
    // 每轮唯一 ID：避免与墓碑化后的旧 ID 冲突；遗留对象由跑次开头的 removeLeftovers 清掉。
    roleSeq += 1;
    ctx.currentRoleId = `${ROLE_PREFIX}${Date.now().toString(36)}_${roleSeq}`;
  },
  act: {
    async fill(ctx) {
      await ctx.goto("/admin/roles/new");
      await ctx.waitVisible("#role-id-input");
      await ctx.page.locator("#role-id-input").fill(ctx.currentRoleId);
      // 工具页：清掉业务问答预置（含 table-touching 工具），只授 lucy_catalog。
      await ctx.page.locator('[role="tablist"][aria-label="Role 权限编辑面"] >> text=允许的 MCP 工具').click();
      await ctx.waitVisible('[data-testid="role-custom-tools"]');
      // 候选工具异步加载：等至少一个勾选框出现再操作（冒烟实测加载前 count=0）。
      await ctx.page.waitForFunction(
        () => document.querySelectorAll('[data-testid="role-custom-tools"] input[type="checkbox"]').length > 0,
        { timeout: 10_000 }
      );
      // 动态清空：每次重新查询，直到没有勾选项（候选列表可能仍在增量渲染）。
      for (;;) {
        const checked = ctx.page.locator('[data-testid="role-custom-tools"] input[type="checkbox"]:checked');
        if ((await checked.count()) === 0) break;
        await checked.nth(0).uncheck();
      }
      // 等清空后的重渲染稳定，再确认候选仍在。
      await ctx.page.waitForFunction(
        () => document.querySelectorAll('[data-testid="role-custom-tools"] input[type="checkbox"]').length > 0,
        { timeout: 10_000 }
      );
      const checked = ctx.page.locator('[data-testid="role-custom-tools"] input[type="checkbox"]:checked');
      const checkedCount = await checked.count();
      for (let index = 0; index < checkedCount; index += 1) {
        await checked.nth(0).uncheck();
      }
      // lucy_catalog 默认已在业务问答预置里勾选；label 锚定定位（accessible name
      // 在该 label 结构下不可靠，冒烟已验证）。
      const safeTool = ctx.page
        .locator('[data-testid="role-custom-tools"] label')
        .filter({ hasText: new RegExp(`^${SAFE_TOOL}$`) })
        .locator('input[type="checkbox"]');
      if ((await safeTool.count()) === 0) throw new Error(`缺候选工具：${SAFE_TOOL} 不在工具授权页`);
      await safeTool.check();
      // 保存权限配置：发起 dryRun 预检并打开审阅抽屉（钟外）。
      await ctx.page.getByRole("button", { name: "保存权限配置", exact: true }).click();
      await ctx.waitVisible('[data-testid="role-permission-review-drawer"]');
    },
    // 有审阅抽屉时，计时起点是抽屉里的确认（D14）。
    commit: { select: '[data-testid="role-review-confirm"]' },
    ready: { any: ['[role="tablist"][aria-label="Role 权限编辑面"]'], gone: ['[data-testid="role-permission-review-drawer"]'] }
  },
  async cleanup(ctx) {
    const roleId = ctx.currentRoleId;
    if (!roleId) throw new Error("清理失败：没有本轮角色 ID");
    const removed = await ctx.api(`/api/admin/roles/${encodeURIComponent(roleId)}`, "DELETE", { dryRun: false });
    if (!removed.ok && removed.status !== 404) throw new Error(`角色删除失败：HTTP ${removed.status}`);
    // 读回：角色已不存在。
    const readback = await ctx.api(`/api/admin/roles/${encodeURIComponent(roleId)}`);
    if (readback.ok) throw new Error(`角色清理读回失败：${roleId} 仍存在`);
  }
};
