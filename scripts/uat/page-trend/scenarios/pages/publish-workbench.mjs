/** REQ-0146 页面模块：/publish/workbench（发布工作台）。 */
export default {
  id: "publish-workbench",
  navTo: "/publish/workbench",
  ready: { any: ['[data-testid="workbench-pending-panel"]'] },
  empty: '[data-testid="workbench-empty-state"]'
};
