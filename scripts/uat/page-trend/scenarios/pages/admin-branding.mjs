/** REQ-0146 页面模块：/admin/branding（品牌外观）。 */
export default {
  id: "admin-branding",
  navTo: "/admin/branding",
  ready: { any: ['[data-testid="branding-text-section"]'] },
  empty: null
};
