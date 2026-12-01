/**
 * REQ-0146 写模块：write-role-add-table。
 * 自建 names 模式的 uat_wpt_ 角色（只授工具，不授表），预留一张未授权表。
 * 每轮在表页勾选该表 → 保存（审阅抽屉确认为计时起点）→ 保存后撤销并读回。
 * 不打开 template、目录绑定或 lucy_admin。
 */
export const ROLE_ID = "uat_wpt_role_addtable";
const FIXTURE_TOOLS = ["lucy_query"];

export default {
  id: "write-role-add-table",
  async fixture(ctx) {
    // 读回/确保 names 模式夹具角色存在；记录基线 payload 供清理恢复。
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

    // 预留一张未授权表：找一个候选连接与表；缺候选表记失败，不记 skip。
    const connections = (await ctx.api("/api/connections")).body?.data ?? [];
    for (const connection of connections) {
      if (typeof connection?.id !== "string" || connection.id.startsWith("uat_wpt_") || connection.id === "lucy-ops") continue;
      const tables = (await ctx.api(`/api/connections/${encodeURIComponent(connection.id)}/tables`)).body?.data?.tables ?? [];
      const logical = typeof tables[0] === "string" ? tables[0] : null; // 形如 schema.table
      if (!logical || !logical.includes(".")) continue;
      const [schema, name] = logical.split(".");
      ctx.targetTable = { connection: connection.id, schema, name };
      return;
    }
    throw new Error("缺候选表：没有可用于加表的连接与表");
  },
  act: {
    async fill(ctx) {
    if (!ctx.targetTable) throw new Error("缺候选表：没有可用于加表的连接与表");
    await ctx.goto(`/admin/roles/${ROLE_ID}`);
    await ctx.waitVisible('[role="tablist"][aria-label="Role 权限编辑面"]');
    // 切到可访问的表页并确认 names 模式（单表勾选只在 names 模式）。
    await ctx.page.locator('[role="tablist"][aria-label="Role 权限编辑面"] >> text=可访问的表').click();
    await ctx.waitVisible('[data-testid="table-grants-tree"], [data-testid="table-grants-manual-connections"]');
    const card = ctx.page.locator(`[data-testid="table-grants-connection-card-${ctx.targetTable.connection}"]`);
    if ((await card.count()) === 0) throw new Error(`缺候选表：连接 ${ctx.targetTable.connection} 未出现在授权树`);
    const checkbox = card.locator(`input[type="checkbox"][aria-label="${ctx.targetTable.name}"]`).first();
    if ((await checkbox.count()) === 0) throw new Error(`缺候选表：${ctx.targetTable.schema}.${ctx.targetTable.name} 不在授权树`);
    await checkbox.check();
    await ctx.page.getByRole("button", { name: "保存权限配置", exact: true }).click();
    await ctx.waitVisible('[data-testid="role-permission-review-drawer"]');
    },
  // 有审阅抽屉时，计时起点是抽屉里的确认（D14）；填表时间不计入。
    commit: { select: '[data-testid="role-review-confirm"]' },
    ready: { any: ['[role="tablist"][aria-label="Role 权限编辑面"]'], gone: ['[data-testid="role-permission-review-drawer"]'] }
  },
  async cleanup(ctx) {
    // 撤销：把角色 PATCH 回基线 payload 并读回。
    const patched = await ctx.api(`/api/admin/roles/${ROLE_ID}`, "PATCH", {
      dryRun: false,
      payload: { description: undefined, permission_model_version: 2, allow: { tools: [...FIXTURE_TOOLS] } }
    });
    if (!patched.ok) throw new Error(`夹具角色撤销失败：HTTP ${patched.status}`);
    const readback = await ctx.api(`/api/admin/roles/${ROLE_ID}`);
    const selectors = readback.body?.data?.role?.allow?.tableSelectors ?? [];
    if (selectors.length > 0) {
      throw new Error(`清理读回失败：tableSelectors 未恢复（${selectors.length} 条）`);
    }
  }
};
