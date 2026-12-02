/**
 * REQ-0146 写模块：write-role-add-tool。
 * 自建 uat_wpt_ 角色（基线只授 lucy_catalog），预留一个未授权 MCP 工具。
 * 每轮在工具页勾选该未授权工具 → 保存（审阅抽屉确认为计时起点）→ 撤销并读回；
 * 跑次结束（teardown）删除夹具角色。
 *
 * F-07：table-touching 工具（lucy_query／lucy_freshness 等，见服务端
 * isTableTouchingTool）会触发 allow.connections 必填；基线与目标工具都取
 * 非 table-touching 的可授予工具。DELETE 过的 roleId 永久墓碑化 → 每跑次唯一 ID。
 * PATCH 键是服务端读取的 `patch`。F-13：无论夹具角色是否已存在都解析 targetTool。
 */
import { WRITE_PREFIX } from "../../writes.mjs";

const ROLE_PREFIX = `${WRITE_PREFIX}role_addtool_`;
const FIXTURE_TOOLS = ["lucy_catalog"];
/** 与服务端 isTableTouchingTool 对齐的名单（webui/server/admin/roles.ts）。 */
const TABLE_TOUCHING_TOOLS = new Set([
  "sl_query",
  "sl_read_source",
  "sl_validate",
  "entity_details",
  "lucy_read_source",
  "lucy_query",
  "lucy_explain_query",
  "lucy_freshness"
]);
const PREFERRED_TARGETS = ["lucy_begin_question", "wiki_search", "wiki_read", "lucy_skill_search", "lucy_skill_read"];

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

async function resolveTargetTool(ctx) {
  const tools = (await ctx.api("/api/admin/mcp-tools")).body?.data?.tools ?? [];
  const granted = new Set(ctx.fixtureRole?.allow?.tools ?? FIXTURE_TOOLS);
  const candidate =
    PREFERRED_TARGETS.map((name) => tools.find((tool) => tool.name === name)).find(
      (tool) => tool && !tool.globalDenied && !granted.has(tool.name)
    ) ??
    tools.find(
      (tool) =>
        !tool.globalDenied &&
        !granted.has(tool.name) &&
        !TABLE_TOUCHING_TOOLS.has(tool.name) &&
        !tool.name.startsWith("lucy_ops_") &&
        !tool.name.startsWith("admin_") &&
        tool.name !== "sl_validate"
    );
  if (!candidate) throw new Error("缺候选工具：没有可预留的未授权 MCP 工具");
  ctx.targetTool = candidate.name;
}

export default {
  id: "write-role-add-tool",
  async fixture(ctx) {
    let roleId = await findFixtureRole(ctx);
    if (!roleId) {
      roleId = `${ROLE_PREFIX}${Date.now().toString(36)}`;
      const created = await ctx.api("/api/admin/roles", "POST", {
        dryRun: false,
        roleId,
        role: { permission_model_version: 2, allow: { tools: [...FIXTURE_TOOLS] } }
      });
      if (!created.ok) throw new Error(`夹具角色创建失败：HTTP ${created.status}`);
    }
    const detail = await ctx.api(`/api/admin/roles/${encodeURIComponent(roleId)}`);
    if (!detail.ok) throw new Error("夹具角色读回失败");
    ctx.fixtureRoleId = roleId;
    ctx.fixtureRole = detail.body?.data?.role ?? null;
    await resolveTargetTool(ctx);
  },
  act: {
    async fill(ctx) {
      if (!ctx.targetTool) throw new Error("缺候选工具：没有可预留的未授权 MCP 工具");
      await ctx.goto(`/admin/roles/${encodeURIComponent(ctx.fixtureRoleId)}`);
      await ctx.waitVisible('[role="tablist"][aria-label="Role 权限编辑面"]');
      await ctx.page.locator('[role="tablist"][aria-label="Role 权限编辑面"] >> text=允许的 MCP 工具').click();
      await ctx.waitVisible('[data-testid="role-custom-tools"]');
      // 候选工具异步加载：等至少一个勾选框出现再找目标工具。
      await ctx.page.waitForFunction(
        () => document.querySelectorAll('[data-testid="role-custom-tools"] input[type="checkbox"]').length > 0,
        { timeout: 10_000 }
      );
      // label 锚定定位：工具名以 notranslate span 渲染，accessible name 匹配不可靠。
      const target = ctx.page
        .locator('[data-testid="role-custom-tools"] label')
        .filter({ hasText: new RegExp(`^${ctx.targetTool}$`) })
        .locator('input[type="checkbox"]');
      if ((await target.count()) === 0) throw new Error(`缺候选工具：${ctx.targetTool} 不在工具授权页`);
      await target.check();
      await ctx.page.getByRole("button", { name: "保存权限配置", exact: true }).click();
      await ctx.waitVisible('[data-testid="role-permission-review-drawer"]');
    },
    // 有审阅抽屉时，计时起点是抽屉里的确认（D14）。
    commit: { select: '[data-testid="role-review-confirm"]' },
    ready: { any: ['[role="tablist"][aria-label="Role 权限编辑面"]'], gone: ['[data-testid="role-permission-review-drawer"]'] }
  },
  async cleanup(ctx) {
    const patched = await ctx.api(`/api/admin/roles/${encodeURIComponent(ctx.fixtureRoleId)}`, "PATCH", {
      dryRun: false,
      patch: { permission_model_version: 2, allow: { tools: [...FIXTURE_TOOLS] } }
    });
    if (!patched.ok) throw new Error(`夹具角色撤销失败：HTTP ${patched.status}`);
    const readback = await ctx.api(`/api/admin/roles/${encodeURIComponent(ctx.fixtureRoleId)}`);
    const tools = readback.body?.data?.role?.allow?.tools ?? [];
    if (tools.includes(ctx.targetTool)) {
      throw new Error(`清理读回失败：工具 ${ctx.targetTool} 未撤销`);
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
