/** REQ-0146 页面模块：/metrics（指标）。 */
export default {
  id: "metrics",
  navTo: "/metrics",
  ready: { any: ['[data-testid="metrics-table"]', '[data-testid="metrics-empty-no-data"]'] },
  empty: '[data-testid="metrics-empty-no-data"]'
};
