/** REQ-0342 加工运行。只在列表、无数据或筛选空态就绪后计时。 */
const empty = 'xpath://section[.//h1[normalize-space()="加工运行"]]//*[@data-testid="empty-state" and (@data-kind="no-data" or @data-kind="no-match")]';
export default {
  id: "modeling-runs",
  navTo: "/modeling/runs",
  ready: { any: ['[role="region"][aria-label="加工运行"] table.pl-data-grid', empty] },
  empty
};
