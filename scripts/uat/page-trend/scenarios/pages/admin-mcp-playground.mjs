/** REQ-0146 页面模块：/admin/mcp-playground（MCP 调试台）。 */
export default {
  id: "admin-mcp-playground",
  navTo: "/admin/mcp-playground",
  ready: { any: ['[data-testid="mcp-playground-connect"]'] },
  empty: null
};
