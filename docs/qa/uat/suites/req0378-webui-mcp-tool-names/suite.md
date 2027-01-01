# UAT-SUITE-REQ0378-WEBUI-MCP-TOOL-NAMES

| 字段 | 内容 |
|---|---|
| 套件 ID | `UAT-SUITE-REQ0378-WEBUI-MCP-TOOL-NAMES` |
| 关联需求 | [REQ-0378](../../../../backlog/entries/REQ-0378-webui-mcp-tool-names.md) |
| 配对文档 | [Spec v0.5](../../../../specs/lucy-20270101-webui-mcp-tool-names-spec.md) · [Plan v0.5](../../../../plans/lucy-20270101-webui-mcp-tool-names-plan.md) · [用例](cases.md) · [夹具](fixtures.md) · [测试台](../../INDEX.md) |
| 验收面 | Docker `lean`（`2C/4Gi`）、纯 MCP（default + legacy）、API、前台浏览器（1440×900） |
| 性能基线 | `mip local`（若涉及共享审计写入或 ACL 热路径再按 Plan 评估 `mip linked`） |
| 当前判定 | **PASS**（2027-01-01 候选 `b49260bc7` 隔离 Docker `lean` `2C/4Gi` + 纯 MCP + 真实前台 Chrome `1440×900` 全量通过；详见[跑次报告](runs/2027-01-01-req0378-lean-docker-browser.md)；PR #368 待合入，≠ 功能合同收口，≠ 可上线） |

## 前置与原任务

来源为 2026-12-31 腾讯云 v0.45.1（`5ac67d73`）现场对照：固定 Agent `sim_monitor` 与时窗，三组默认 MCP 规范名（`data_query_run`、`data_catalog_list`、`data_schema_get`）检索均返回 0 条，对应执行名（`lucy_query`、`lucy_catalog`、`lucy_read_source`）合计 269 条（181 + 43 + 45）。详见[需求正文](../../../../backlog/entries/REQ-0378-webui-mcp-tool-names.md#可复验的现场对照)。

## 顺序与判定

按 [Plan v0.5](../../../../plans/lucy-20270101-webui-mcp-tool-names-plan.md#验收) 分两阶段执行：
1. **Day-0（约 5–10 分钟）**：纯 MCP 原凭据完成目录/结构/查数；双名检索命中同一历史事件；精确 `request` 模式区分新请求与未采集历史；旧角色开页/取消草稿哈希不变且保存载荷与升级前逐字节一致。
2. **完整回归（SC-01～SC-13、E1–E126）**：覆盖三模式检索与对账、监控合并排行与下钻、新旧库读写与中断重放、本地多端点隔离、14 条路由前台浏览器计时与截图、默认及 `X-MCP-Tool-Profile: legacy` 双模式纯 MCP 回归。

任一必做前提缺失记 `BLOCKED`，违约记 `FAIL`，全部达标方可记 `PASS`；首次失败必须保留，不得以切换模式或重试冲销。
