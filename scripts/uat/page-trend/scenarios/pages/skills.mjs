/** REQ-0146 页面模块：/skills（业务 Skill）。 */
export default {
  id: "skills",
  navTo: "/skills",
  ready: { any: ['[data-testid="skills-table"]', '[data-testid="skills-empty"]'] },
  empty: '[data-testid="skills-empty"]'
};
