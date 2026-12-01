/** REQ-0146 页面模块：/admin/agents（Agent）。统计时间窗 tab 按 D7 测量；详情=第一条 Agent 的详情 tablist。 */
export default {
  id: "admin-agents",
  navTo: "/admin/agents",
  ready: { any: ['[data-testid="agent-metric-grid"]', '[data-testid="agent-list-section"]'] },
  empty: null,
  tabs: ["统计时间窗"],
  details: {
    tablistSource: "webui/src/pages/admin/AgentDetail.tsx::agent-detail-tabbar",
    open: async (page) => {
      const link = page.locator('[data-testid^="agent-name-link-"]').first();
      if ((await link.count()) === 0) return false;
      await link.click();
      return true;
    },
    ready: { any: ['#tab-info'] },
    empty: null,
    tabs: ["agent-detail-tabbar"],
    tabSelects: {
      info: "#tab-info",
      tokens: "#tab-tokens",
      permissions: "#tab-permissions",
      diff: "#tab-diff"
    },
    tabPanels: {
      info: "#tab-panel-info",
      tokens: "#tab-panel-tokens",
      permissions: "#tab-panel-permissions",
      diff: "#tab-panel-diff"
    }
  }
};
