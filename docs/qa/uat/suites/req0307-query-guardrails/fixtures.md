# UAT-SUITE-REQ0307-QUERY-GUARDRAILS 夹具说明

- **环境档位**：Docker `lean`（隔离 Compose 项目 `lucy-uat-0307-0309`，端口 WebUI `55307`、MCP `57907`、MySQL `53307`，不触及本机既有 `compose` 卷）。
- **候选镜像**：`project-lucy:uat-v0441-0e6a73d9`（基于 `origin/main` `0e6a73d994140b8aecd185dedf021bd4d04052b2`，`gitDirty=false`，`lucyVersion="0.44.1"`，KTX `0.16.0`）。
- **角色与连接夹具**：
  - 宽权限角色 `uat_0307_0309_wide` 同时授权双连接：`demo-mysql`（`superstore_orders`、`superstore_returns`、`superstore_people`）与 `lucy-ops`（`ops_calls`、`ops_agents`），工具集 `data_catalog_list`、`data_schema_get`、`data_query_run`、`data_query_explain`。
  - 专用 Agent `uat_0307_0309_agent` 签发短期 Token，经纯 MCP `POST /mcp`（JSON-RPC 2.0 `initialize` + `tools/call`）执行。
- **生命周期**：验证完成后执行 `docker compose ... -p lucy-uat-0307-0309 down`（保留 named volume）。
