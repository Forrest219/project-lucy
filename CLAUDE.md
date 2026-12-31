# KTX Project — Claude Code Context

发布任务从[定版、打标到客户下载链接](docs/runbooks/lucy-release.md)进入，默认只读，按当次授权分阶段执行。

@AGENTS.md

开发治理总纲见 [`docs/governance/DEVELOPMENT.md`](docs/governance/DEVELOPMENT.md)。

数据问答指导已迁移至 Lucy MCP Proxy 的 `initialize` instructions 注入（内容来源 [`webui/config/data-qa-instructions.md`](webui/config/data-qa-instructions.md)，机制说明见 [`webui/docs/07-mcp-auth-proxy-spec.md`](webui/docs/07-mcp-auth-proxy-spec.md) §4.4）。任何走 `:7879`（Bearer token 鉴权）连接的客户端——Codex、Cursor、Claude Code（含本地仓库开发会话）——在 MCP session 建立时都会拿到该指导，不再依赖本文件。

本文件不再承载任何运行时数据问答规则；如发现又被写入查询优先级、表路由、指标口径等内容，视为回归。
