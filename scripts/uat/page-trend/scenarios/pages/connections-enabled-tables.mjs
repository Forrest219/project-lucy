/** REQ-0146 页面模块：/connections/enabled-tables（启用表范围）。 */
export default {
  id: "connections-enabled-tables",
  navTo: "/connections/enabled-tables",
  ready: { any: ['[data-testid="pl-whitelist-filter-area"]', '[data-testid="enabled-tables-empty"]'] },
  empty: '[data-testid="enabled-tables-empty"]'
};
