/** REQ-0146 页面模块：/admin/usage（使用概况）。时间窗口与使用视图 tab 按 D7 测量。 */
export default {
  id: "admin-usage",
  navTo: "/admin/usage",
  ready: { any: ['[data-testid="governance-usage-view"]', '[data-testid="governance-popular-tables"]'] },
  empty: null,
  tabs: ["时间窗口", "使用视图"]
};
