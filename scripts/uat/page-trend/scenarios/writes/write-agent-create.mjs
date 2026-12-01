/**
 * REQ-0146 写模块：write-agent-create。
 * 新建一个 uat_wpt_ Agent（UI 弹窗，确认创建为提交点击），再删除。
 *
 * 角色选择：不要用「第一个未 disabled」——规模水位里部分角色列表未标 invalid，
 * 但 dry-run 预览会因 catalog/row_policy 解析失败（如 uat_role_wide_3k），弹窗
 * 停在表单步，commit 的「确认创建」永远不出现。优先绑定稳定 demo 角色。
 */
const PREFERRED_ROLE_IDS = ["demo_readonly", "uat_role_small", "chatbi-analyst", "lucy_ops_reader"];
const COMMIT_SELECT = "xpath://div[@data-testid='new-agent-modal']//button[normalize-space()='确认创建']";

async function pickBindableRoleId(page) {
  return page.evaluate((preferred) => {
    const options = [...document.querySelectorAll('[data-testid="agent-role-option"]:not([disabled])')];
    const byId = new Map(options.map((el) => [el.getAttribute("data-role-id"), el]));
    for (const id of preferred) {
      if (byId.has(id)) return id;
    }
    const fallback = options.find((el) => {
      const id = el.getAttribute("data-role-id") || "";
      return id && !/wide|3k|scale/i.test(id);
    });
    return fallback?.getAttribute("data-role-id") || options[0]?.getAttribute("data-role-id") || null;
  }, PREFERRED_ROLE_IDS);
}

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
      // 角色候选异步加载：等 loading 消失且至少一个可选项出现。
      await ctx.page.waitForFunction(
        () => !document.querySelector('[data-testid="agent-roles-loading"]'),
        { timeout: 10_000 }
      ).catch(() => {});
      await ctx.page.waitForFunction(
        () => document.querySelectorAll('[data-testid="agent-role-option"]:not([disabled])').length > 0,
        { timeout: 10_000 }
      );
      const roleId = await pickBindableRoleId(ctx.page);
      if (!roleId) throw new Error("缺可用角色：Agent 创建夹具需要一个有效角色");
      const option = ctx.page.locator(`[data-testid="agent-role-option"][data-role-id="${roleId}"]:not([disabled])`);
      if ((await option.count()) === 0) throw new Error(`缺可用角色：找不到 ${roleId}`);
      await option.click();
      await ctx.page.getByRole("button", { name: "下一步：预览配置" }).click();
      // 预览是异步 dry-run：必须等到「确认创建」出现；若停在表单步并弹出 notice，直接失败。
      await ctx.page.waitForFunction(
        () => {
          const notice = document.querySelector('[data-testid="agent-create-save-notice"]');
          if (notice?.textContent?.trim()) return "NOTICE";
          const btn = document.evaluate(
            "//div[@data-testid='new-agent-modal']//button[normalize-space()='确认创建']",
            document,
            null,
            XPathResult.FIRST_ORDERED_NODE_TYPE,
            null
          ).singleNodeValue;
          return btn ? "READY" : false;
        },
        { timeout: 20_000 }
      ).then(async (handle) => {
        const state = await handle.jsonValue();
        if (state === "NOTICE") {
          const text = await ctx.page.locator('[data-testid="agent-create-save-notice"]').innerText();
          throw new Error(`Agent 预览失败：${text.trim()}`);
        }
      });
    },
    commit: { select: COMMIT_SELECT },
    // 创建成功后 UI 关闭弹窗并 navigate 到 /admin/agents/:id?tab=tokens，
    // 列表页的 agent-list-section 不再存在；以详情加载/Token 区为就绪信号。
    ready: {
      any: [
        '[data-testid="agent-detail-read-loading"]',
        '[data-testid="agent-token-list"]',
        '[data-testid="agent-detail-mcp-playground"]'
      ],
      gone: ['[data-testid="new-agent-modal"]']
    }
  },
  async cleanup(ctx) {
    const removed = await ctx.api("/api/admin/agents/uat_wpt_agent", "DELETE", { dryRun: false });
    if (!removed.ok && removed.status !== 404) throw new Error(`Agent 删除失败：HTTP ${removed.status}`);
    // 读回：Agent 已不存在。
    const readback = await ctx.api("/api/admin/agents/uat_wpt_agent");
    if (readback.ok) throw new Error("Agent 清理读回失败：uat_wpt_agent 仍存在");
  }
};
