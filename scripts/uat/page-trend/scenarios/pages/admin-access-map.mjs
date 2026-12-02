/** REQ-0146 页面模块：/admin/access-map（访问关系图）。统计窗口与视图 tab 按 D7 测量。 */
export default {
  id: "admin-access-map",
  navTo: "/admin/access-map",
  ready: {
    any: [
      '[data-testid="access-map-view-map"]',
      '[data-testid="access-map-error"]',
      '[data-testid="access-map-table-access-unavailable"]'
    ]
  },
  empty: '[data-testid="access-map-empty"]',
  tabs: ["统计窗口", "访问关系图视图"]
};
