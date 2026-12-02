/** REQ-0146 页面模块：/admin/tokens（Token 凭据）。 */
export default {
  id: "admin-tokens",
  navTo: "/admin/tokens",
  ready: { any: ['[data-testid="token-kpis"]', '[data-testid="tokens-empty"]'] },
  empty: '[data-testid="tokens-empty"]'
};
