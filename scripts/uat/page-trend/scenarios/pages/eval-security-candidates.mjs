/** REQ-0146 页面模块：/eval/security-candidates（安全评测候选）。 */
export default {
  id: "eval-security-candidates",
  navTo: "/eval/security-candidates",
  ready: {
    any: [
      { xpath: "//section[./div[contains(normalize-space(.), '个候选')]]" },
      '[data-testid="security-candidates-empty"]'
    ]
  },
  empty: '[data-testid="security-candidates-empty"]'
};
