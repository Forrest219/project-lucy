/** REQ-0146 页面模块：/ops/calls（调用监控）。时间窗口 tab 按 D7 测量。 */
export default {
  id: "ops-calls",
  navTo: "/ops/calls",
  ready: { any: ['[data-testid="call-monitor-kpis"]', '[data-testid="call-monitor-empty"]'] },
  empty: '[data-testid="call-monitor-empty"]',
  tabs: ["时间窗口"]
};
