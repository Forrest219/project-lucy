/**
 * REQ-0146 写模块：write-role-add-tool。
 * 自建 names 模式的 uat_wpt_ 角色（基线只授一个工具），预留一个未授权 MCP 工具。
 * 每轮在工具页勾选该未授权工具 → 保存（审阅抽屉确认为计时起点）→ 撤销并读回。
 */
export const ROLE_ID = "uat_wpt_role_addtool";
const FIXTURE_TOOLS = ["lucy_freshness"];

export default {
  id: "write-role-add-tool",
  async fixture(ctx) {
    const readback = await ctx.api(`/api/admin/roles/${ROLE_ID}`);
    if (readback.ok) {
      ctx.fixtureRole = readback.body?.data?.role ?? null;
      if (!ctx.fixtureRole) throw new Error("夹具角色读取失败");
      return;
    }
    const created = await ctx.api("/api/admin/roles", "POST", {
      dryRun: false,
      roleId: ROLE_ID,
      role: { permission_model_version: 2, allow: { tools: [...FIXTURE_TOOLS] } }
    });
    if (!created.ok) throw new Error(`夹具角色创建失败：HTTP ${created.status}`);
    const detail = await ctx.api(`/api/admin/roles/${ROLE_ID}`);
    if (!detail.ok) throw new Error("夹具角色读回失败");
    ctx.fixtureRole = detail.body?.data?.role ?? null;

    // 预留一个未授权 MCP 工具：从 /api/admin/mcp-tools 的可授予候选里选一个未授权的。
    const tools = (await ctx.api("/api/admin/mcp-tools")).body?.data?.tools ?? [];
    const granted = new Set(ctx.fixtureRole?.allow?.tools ?? FIXTURE_TOOLS);
    const candidate = tools.find(
      (tool) =>
        !tool.globalDenied &&
        !granted.has(tool.name) &&
        !["sl_validate", "lucy_ops_*"].includes(tool.name) &&
        !tool.name.startsWith("lucy_ops_") &&
        !tool.name.startsWith("admin_")
    );
    if (!candidate) throw new Error("缺候选工具：没有可预留的未授权 MCP 工具");
    ctx.targetTool = candidate.name;
  },
  act: {
    async fill(ctx) {
    if (!ctx.targetTool) throw new Error("缺候选工具：没有可预留的未授权 MCP 工具");
    await ctx.goto(`/admin/roles/${ROLE_ID}`);
    await ctx.waitVisible('[role="tablist"][aria-label="Role 权限编辑面"]');
    await ctx.page.locator('[role="tablist"][aria-label="Role 权限编辑面"] >> text=允许的 MCP 工具').click();
    await ctx.waitVisible('[data-testid="role-custom-tools"]');
    const checkbox = ctx.page.locator(`[data-testid="role-custom-tools"] input[type="checkbox"]`).first();
    // 按工具名找未授权的那个勾选框。
    const target = ctx.page.getByRole("checkbox", { name: ctx.targetTool, exact: true });
    if ((await target.count()) === 0) throw new Error(`缺候选工具：${ctx.targetTool} 不在工具授权页`);
    await target.check();
    void checkbox;
    await ctx.page.getByRole("button", { name: "保存权限配置", exact: true }).click();
    await ctx.waitVisible('[data-testid="role-permission-review-drawer"]');
    },
  // 有审阅抽屉时，计时起点是抽屉里的确认（D14）。
    commit: { select: '[data-testid="role-review-confirm"]' },
    ready: { any: ['[role="tablist"][aria-label="Role 权限编辑面"]'], gone: ['[data-testid="role-permission-review-drawer"]'] }
  },
  async cleanup(ctx) {
    const patched = await ctx.api(`/api/admin/roles/${ROLE_ID}`, "PATCH", {
      dryRun: false,
      payload: { permission_model_version: 2, allow: { tools: [...FIXTURE_TOOLS] } }
    });
    if (!patched.ok) throw new Error(`夹具角色撤销失败：HTTP ${patched.status}`);
    const readback = await ctx.api(`/api/admin/roles/${ROLE_ID}`);
    const tools = readback.body?.data?.role?.allow?.tools ?? [];
    if (tools.includes(ctx.targetTool)) {
      throw new Error(`清理读回失败：工具 ${ctx.targetTool} 未撤销`);
    }
  }
};
