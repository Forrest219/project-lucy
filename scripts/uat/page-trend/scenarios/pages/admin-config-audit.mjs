/** REQ-0146 页面模块：/admin/config-audit（配置审计）。 */
export default {
  id: "admin-config-audit",
  navTo: "/admin/config-audit",
  ready: { any: ['[data-testid="config-audit-grid-frame"]'] },
  empty: null
};
