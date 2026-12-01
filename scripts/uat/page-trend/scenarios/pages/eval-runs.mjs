/** REQ-0146 页面模块：/eval/runs（运行历史）。 */
export default {
  id: "eval-runs",
  navTo: "/eval/runs",
  ready: { any: ['[data-testid="eval-runs-grid-frame"]', '[data-testid="eval-runs-empty"]'] },
  empty: '[data-testid="eval-runs-empty"]'
};
