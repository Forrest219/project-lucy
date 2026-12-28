# docs/user-guide（冻结附件目录）

旧版静态帮助文档中心已迁移到 `/help`（正文 SSOT：`docs/SYSTEM_HANDBOOK.md`）。本目录不再承载产品帮助正文，只保留：

- 两张产品架构图源文件：`lucy-architecture-diagram.html`、`lucy-docs-flows.html`（`/api/help/diagrams/:id` 全屏图）。
- MCP 程序化接入附件：`lucy_mcp_client.py`、`LucyMcpClient.java`、`integration-mcp-cases.json`、`integration-mcp-shards.json`（`/api/help/guide/*`）。
- `integration-mcp-python-java.md` 工程内指针。

旧的 `/api/help/guide/*.html` 链接由服务端 302 重定向到对应的 `/help` 页面；不要再在本目录新增帮助正文页。帮助正文与导航变更统一修改 `docs/SYSTEM_HANDBOOK.md`、`webui/server/help.ts` 与 `webui/server/help-pages.ts`。
