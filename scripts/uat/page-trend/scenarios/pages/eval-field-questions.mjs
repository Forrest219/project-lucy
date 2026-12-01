/** REQ-0146 页面模块：/eval/field-questions（现场提问）。 */
export default {
  id: "eval-field-questions",
  navTo: "/eval/field-questions",
  ready: { any: ['[data-testid="field-questions-grid-frame"]', '[data-testid="field-questions-empty"]'] },
  empty: '[data-testid="field-questions-empty"]'
};
