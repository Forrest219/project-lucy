# 系统间 MCP 查数接入指引（Python／Java）

> **用户可读正文的唯一入口是 `/help` 系统手册。**
> 本文件仅保留为工程内指针，避免与手册双份漂移。

| 读者入口 | 位置 |
|---|---|
| 系统手册（完整说明） | `/help/mcp-integration?section=mcp-python-java-integration`（`docs/SYSTEM_HANDBOOK.md` §4.6） |
| Python 参考客户端 | [`lucy_mcp_client.py`](./lucy_mcp_client.py)（`/api/help/guide/lucy_mcp_client.py`） |
| Java 参考客户端 | [`LucyMcpClient.java`](./LucyMcpClient.java)（`/api/help/guide/LucyMcpClient.java`） |
| 两种语言共用的四个查询 | [`integration-mcp-cases.json`](./integration-mcp-cases.json) |
| 两种语言共用的分片与核对参数 | [`integration-mcp-shards.json`](./integration-mcp-shards.json) |
| 协议与工具面 | `/help/mcp-integration?section=available-tools` |

**边界（不变）：** 非官方 SDK；数据面为 MCP HTTP + Agent Bearer；**不做** REST 查数 API。成形明细可不强制业务 `measures`（对齐 REQ-0124）；默认 `limit=100`，上限按身份分档：`interactive` 为 `1000`（`LUCY_QUERY_MAX_LIMIT`）、`integration` 为 `10000`（`LUCY_QUERY_INTEGRATION_MAX_LIMIT`），超限手动分片。

对应能力：REQ-0119（容量／背压／开发者水位）；示例面向 lucy ≥ 0.35.0。

系统手册 §4.6 提供完整说明、运维步骤和客户端／参数下载入口。下载同一组文件即可验证四个业务场景及单表／跨表分片合并。[双语言压力记录](../qa/uat/suites/integration-mcp-capacity/runs/2026-12-02-codex-imc-client-pressure.md)
