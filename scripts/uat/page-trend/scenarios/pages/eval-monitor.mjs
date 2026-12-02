/** REQ-0146 页面模块：/eval/monitor（趋势监控）。时间窗口 tab 按 D7 测量。 */
export default {
  id: "eval-monitor",
  navTo: "/eval/monitor",
  ready: { any: ['[data-testid="monitor-trend-chart"]', '[data-testid="monitor-trend-empty"]'] },
  empty: '[data-testid="monitor-trend-empty"]',
  tabs: ["时间窗口"]
};
