/** REQ-0146 页面模块：/admin/version（版本信息）。也是 /overview 回访 spa-return 的中转页。 */
export default {
  id: "admin-version",
  navTo: "/admin/version",
  ready: { any: ['[data-testid="version-info"]', '[data-testid="version-info-error"]'] },
  empty: null
};
