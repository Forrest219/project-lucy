/** REQ-0146 页面模块：/overview（系统概览，topLevelEntry）。 */
export default {
  id: "overview",
  navTo: "/overview",
  ready: { any: ['[data-testid="ops-service-health-summary"]', '[data-testid="ops-service-health-critical"]'] },
  empty: null
};
