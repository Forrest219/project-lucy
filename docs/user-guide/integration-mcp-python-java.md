# 系统间 MCP 查数接入指引（Python／Java）

> **用户可读正文已迁到帮助中心 HTML。**  
> 本文件保留为工程内指针，避免与帮助页双份漂移。

| 读者入口 | 位置 |
|---|---|
| 帮助文档中心（完整示例） | [`integration-mcp-python-java.html`](./integration-mcp-python-java.html) |
| 两种语言共用的四个查询 | [`integration-mcp-cases.json`](./integration-mcp-cases.json) |
| 两种语言共用的分片与核对参数 | [`integration-mcp-shards.json`](./integration-mcp-shards.json) |
| WebUI 系统帮助（摘要） | `/help?section=mcp-python-java-integration`（`SYSTEM_HANDBOOK` §4.6） |
| 协议与工具面 | [`mcp-reference.html`](./mcp-reference.html) |

**边界（不变）：** 非官方 SDK；数据面为 MCP HTTP + Agent Bearer；**不做** REST 查数 API。成形明细可不强制业务 `measures`（对齐 REQ-0124）；默认 `limit=100`，上限按身份分档：`interactive` 为 `1000`（`LUCY_QUERY_MAX_LIMIT`）、`integration` 为 `10000`（`LUCY_QUERY_INTEGRATION_MAX_LIMIT`），超限手动分片。

对应能力：REQ-0119（容量／背压／开发者水位）；示例面向 lucy ≥ 0.35.0。

系统帮助 §4.6 提供直接打开完整指引、运维步骤和下载客户端与参数的入口。下载同一组文件即可验证四个业务场景及单表／跨表分片合并。[双语言压力记录](../qa/uat/suites/integration-mcp-capacity/runs/2026-12-02-codex-imc-client-pressure.md)
