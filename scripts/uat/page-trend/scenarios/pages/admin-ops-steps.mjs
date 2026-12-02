/** REQ-0146 页面模块：/admin/ops-steps（运维步骤）。 */
export default {
  id: "admin-ops-steps",
  navTo: "/admin/ops-steps",
  ready: { any: ['[data-testid="ops-steps-list-total"]', '[data-testid="ops-steps-refresh-error"]'] },
  empty: null
};
