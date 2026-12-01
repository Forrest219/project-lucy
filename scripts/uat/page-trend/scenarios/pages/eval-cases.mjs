/** REQ-0146 页面模块：/eval/cases（评测用例）。 */
export default {
  id: "eval-cases",
  navTo: "/eval/cases",
  ready: { any: ['[data-testid="eval-cases-grid-frame"]', '[data-testid="eval-cases-no-domain"]'] },
  empty: '[data-testid="eval-cases-no-domain"]'
};
