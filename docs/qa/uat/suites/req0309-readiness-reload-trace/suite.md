# UAT-SUITE-REQ0309-READINESS-RELOAD-TRACE

| 字段 | 内容 |
|---|---|
| 套件 ID | `UAT-SUITE-REQ0309-READINESS-RELOAD-TRACE` |
| 关联需求 | [REQ-0309](../../../../backlog/entries/REQ-0309-detail-readiness-reload-cache-and-trace-parity.md) |
| 配对 Spec | [REQ-0309 Spec](../../../../specs/lucy-20261223-req0309-detail-readiness-reload-cache-and-trace-parity-spec.md)（v1.0） |
| 必做环境 | Docker `lean`（隔离栈 `lucy-uat-0307-0309`，Admin API + 纯 MCP `data_query_run` + SQLite `trace_events` 核验）；纯后端路径，豁免前台浏览器 |
| 验收面 | `api`、`mcp`（`strict`，`mip exempt`） |
| 目标范围 | SC-01–SC-05：`POST /api/admin/mcp-runtime/reload` 成功收尾同步刷新 `detailReadiness` 缓存（无需修改 `webui/server/index.ts`）、单源受阻计数与 `blockedReasonCodes` 校准、`field_exposure_unavailable` 本地拒绝路径在 `mcp_tools_call` trace 中附着结构化 `detailExecution` 且公开回执零泄露 |
| 关联文件 | [cases.md](cases.md) · [fixtures.md](fixtures.md) |
