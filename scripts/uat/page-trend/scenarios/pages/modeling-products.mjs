/** REQ-0342 数据产品。只在列表或筛选空态就绪后计时。 */
const empty = 'xpath://section[.//h1[normalize-space()="数据产品"]]//*[normalize-space(text())="没有匹配的记录"]';
export default {
  id: "modeling-products",
  navTo: "/modeling/products",
  ready: { any: ['[role="region"][aria-label="数据产品"] table.pl-data-grid', empty] },
  empty
};
