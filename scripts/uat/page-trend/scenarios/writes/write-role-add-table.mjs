/**
 * REQ-0146 写模块：write-role-add-table。
 * 自建 names 模式的 uat_wpt_ 角色（只授 lucy_catalog，不授表），预留一张未授权表。
 * 每轮在表页勾选该表 → 保存（审阅抽屉确认为计时起点）→ 保存后撤销并读回；
 * 跑次结束（teardown）删除夹具角色。不打开 template、目录绑定或 lucy_admin。
 *
 * F-07：DELETE 过的 roleId 永久墓碑化（ROLE_ID_RETIRED）→ 夹具角色用「每跑次唯一」
 * ID；基线只授 lucy_catalog（非 table-touching），创建时无需 allow.connections；
 * 每轮 UI 勾表后保存会自动带上该表的 connections。PATCH 键是服务端读取的 `patch`。
 * F-13：无论夹具角色是本跑次新建还是上次中断残留，都必须解析出 targetTable。
 */
import { WRITE_PREFIX } from "../../writes.mjs";

const ROLE_PREFIX = `${WRITE_PREFIX}role_addtable_`;
// 基线授 lucy_query（table-touching）：服务端判定「selector 有但解析出 0 source」
// 时拒绝保存——只有非 table-touching 工具的角色即使勾了表也解析不出 source（实测）。
// table-touching 工具又要求 connections 非空，因此夹具创建即带预留连接。
const FIXTURE_TOOLS = ["lucy_query"];

/** 在角色列表里找本模块前缀的既有夹具角色（roles 分页 pageSize 固定 50）。 */
async function findFixtureRole(ctx) {
  for (let page2 = 1; ; page2 += 1) {
    const roles = (await ctx.api(`/api/admin/roles?includeTemplates=false&page=${page2}`)).body?.data;
    const items = roles?.roles ?? [];
    const hit = items.find((role) => typeof role?.id === "string" && role.id.startsWith(ROLE_PREFIX));
    if (hit) return hit.id;
    const total = roles?.page?.total ?? 0;
    if (items.length === 0 || page2 * 50 >= total) return null;
  }
}

/** 预留一张未授权表：找一个候选连接与表；缺候选表记失败，不记 skip。 */
async function resolveTargetTable(ctx) {
  const connections = (await ctx.api("/api/connections")).body?.data?.connections ?? [];
  for (const connection of connections) {
    if (typeof connection?.id !== "string" || connection.id.startsWith(WRITE_PREFIX) || connection.id === "lucy-ops") continue;
    const tables = (await ctx.api(`/api/connections/${encodeURIComponent(connection.id)}/tables`)).body?.data?.tables ?? [];
    const logical = typeof tables[0] === "string" ? tables[0] : null; // 形如 schema.table
    if (!logical || !logical.includes(".")) continue;
    const [schema, name] = logical.split(".");
    ctx.targetTable = { connection: connection.id, schema, name };
    return;
  }
  throw new Error("缺候选表：没有可用于加表的连接与表");
}

export default {
  id: "write-role-add-table",
  async fixture(ctx) {
    // 先解析候选表（无论夹具角色是否已存在都要有 target，F-13；连接也供夹具基线用）。
    await resolveTargetTable(ctx);
    let roleId = await findFixtureRole(ctx);
    if (!roleId) {
      roleId = `${ROLE_PREFIX}${Date.now().toString(36)}`;
      const created = await ctx.api("/api/admin/roles", "POST", {
        dryRun: false,
        roleId,
        role: {
          permission_model_version: 2,
          allow: { tools: [...FIXTURE_TOOLS], connections: [ctx.targetTable.connection] }
        }
      });
      if (!created.ok) throw new Error(`夹具角色创建失败：HTTP ${created.status}`);
    }
    const detail = await ctx.api(`/api/admin/roles/${encodeURIComponent(roleId)}`);
    if (!detail.ok) throw new Error("夹具角色读回失败");
    ctx.fixtureRoleId = roleId;
    ctx.fixtureRole = detail.body?.data?.role ?? null;
  },
  act: {
    async fill(ctx) {
      if (!ctx.targetTable) throw new Error("缺候选表：没有可用于加表的连接与表");
      await ctx.goto(`/admin/roles/${encodeURIComponent(ctx.fixtureRoleId)}`);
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
    // 撤销：把角色 PATCH 回基线 payload（服务端读 patch 键，F-07）并读回。
    const patched = await ctx.api(`/api/admin/roles/${encodeURIComponent(ctx.fixtureRoleId)}`, "PATCH", {
      dryRun: false,
      patch: {
        permission_model_version: 2,
        allow: { tools: [...FIXTURE_TOOLS], connections: [ctx.targetTable.connection] }
      }
    });
    if (!patched.ok) throw new Error(`夹具角色撤销失败：HTTP ${patched.status}`);
    const readback = await ctx.api(`/api/admin/roles/${encodeURIComponent(ctx.fixtureRoleId)}`);
    const selectors = readback.body?.data?.role?.allow?.tableSelectors ?? [];
    if (selectors.length > 0) {
      throw new Error(`清理读回失败：tableSelectors 未恢复（${selectors.length} 条）`);
    }
  },
  async teardown(ctx) {
    // R-01：没有本模块夹具（fixture 未跑到或已销毁）时不发请求；销毁后清空键。
    if (!ctx.fixtureRoleId) return;
    // F-13：跑次结束删除夹具角色并读回（角色 ID 之后不可复用，下轮 fixture 会新建唯一 ID）。
    const roleId = ctx.fixtureRoleId;
    ctx.fixtureRoleId = null;
    const removed = await ctx.api(`/api/admin/roles/${encodeURIComponent(roleId)}`, "DELETE", { dryRun: false });
    if (!removed.ok && removed.status !== 404) throw new Error(`teardown 删除夹具角色失败：HTTP ${removed.status}`);
    const readback = await ctx.api(`/api/admin/roles/${encodeURIComponent(roleId)}`);
    if (readback.ok) throw new Error("teardown 读回失败：夹具角色仍存在");
  }
};
