/** REQ-0146 页面模块：/publish/history（发布记录）。 */
export default {
  id: "publish-history",
  navTo: "/publish/history",
  ready: { any: ['[data-testid="publish-history-filterbar"]'] },
  empty: null
};
