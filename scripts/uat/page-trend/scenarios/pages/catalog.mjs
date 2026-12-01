/** REQ-0146 页面模块：/catalog（语义资产）。详情=第一条表的语义表编辑（在线编辑 tablist）。 */
export default {
  id: "catalog",
  navTo: "/catalog",
  ready: { any: ['[data-testid="catalog-table"]', '[data-testid="catalog-empty-state"]'] },
  empty: '[data-testid="catalog-empty-state"]',
  details: {
    tablistSource: "webui/src/pages/TableEditor.tsx::在线编辑",
    open: async (page) => {
      const link = page.locator('a[data-testid^="catalog-row-edit-"]').first();
      if ((await link.count()) === 0) return false;
      await link.click();
      return true;
    },
    ready: { any: ['[role="tablist"][aria-label="在线编辑"]'] },
    empty: null,
    tabs: ["在线编辑"],
    tabSelects: {
      overview: "xpath://div[@role='tablist'][@aria-label='在线编辑']//button[normalize-space()='基础语义']",
      columns: "xpath://div[@role='tablist'][@aria-label='在线编辑']//button[starts-with(normalize-space(),'字段')]",
      measures: "xpath://div[@role='tablist'][@aria-label='在线编辑']//button[starts-with(normalize-space(),'指标')]",
      segments: "xpath://div[@role='tablist'][@aria-label='在线编辑']//button[starts-with(normalize-space(),'分群')]",
      joins: "xpath://div[@role='tablist'][@aria-label='在线编辑']//button[starts-with(normalize-space(),'关联')]"
    }
  }
};
