/** REQ-0146 页面模块：/connections（连接概览）。 */
export default {
  id: "connections",
  navTo: "/connections",
  ready: { any: ['[data-testid^="connection-card-"]', '[data-testid="connections-empty-state"]'] },
  empty: '[data-testid="connections-empty-state"]'
};
