/** REQ-0146 页面模块：/admin/accounts（登录账户）。 */
export default {
  id: "admin-accounts",
  navTo: "/admin/accounts",
  ready: { any: ['[data-testid="admin-accounts-grid-frame"]'] },
  empty: null
};
