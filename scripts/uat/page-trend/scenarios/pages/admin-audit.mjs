/** REQ-0146 页面模块：/admin/audit（访问日志）。访问日志视图 tab 按 D7 测量。 */
export default {
  id: "admin-audit",
  navTo: "/admin/audit",
  ready: { any: ['[data-testid="audit-view-tabs"]'] },
  empty: null,
  tabs: ["访问日志视图"]
};
