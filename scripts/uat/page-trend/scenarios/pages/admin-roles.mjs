/** REQ-0146 页面模块：/admin/roles（角色权限）。详情=第一条角色的权限编辑面 tablist（tabsFor 按 tab 键）。 */
export default {
  id: "admin-roles",
  navTo: "/admin/roles",
  ready: { any: ['[data-testid="role-metric-grid"]'] },
  empty: null,
  details: {
    tablistSource: "webui/src/pages/admin/RoleDetail.tsx::Role 权限编辑面",
    open: async (page) => {
      const link = page
        .locator('[data-testid="role-list-table"] a:not([href*="?"])')
        .first();
      if ((await link.count()) === 0) return false;
      await link.click();
      return true;
    },
    ready: { any: ['[role="tablist"][aria-label="Role 权限编辑面"]'] },
    empty: null,
    tabs: ["Role 权限编辑面"],
    tabSelects: {
      overview: "xpath://div[@role='tablist'][@aria-label='Role 权限编辑面']//button[normalize-space()='概览']",
      tables: "xpath://div[@role='tablist'][@aria-label='Role 权限编辑面']//button[starts-with(normalize-space(),'可访问的表')]",
      tools: "xpath://div[@role='tablist'][@aria-label='Role 权限编辑面']//button[starts-with(normalize-space(),'允许的 MCP 工具')]",
      rowPolicy: "xpath://div[@role='tablist'][@aria-label='Role 权限编辑面']//button[starts-with(normalize-space(),'行级策略')]",
      usage: "xpath://div[@role='tablist'][@aria-label='Role 权限编辑面']//button[normalize-space()='使用情况']"
    }
  }
};
