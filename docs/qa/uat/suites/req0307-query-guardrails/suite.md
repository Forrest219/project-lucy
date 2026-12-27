# UAT-SUITE-REQ0307-QUERY-GUARDRAILS

| 字段 | 内容 |
|---|---|
| 套件 ID | `UAT-SUITE-REQ0307-QUERY-GUARDRAILS` |
| 关联需求 | [REQ-0307](../../../../backlog/entries/REQ-0307-query-guardrails-input-classification-and-examples.md) |
| 配对 Spec | [REQ-0307 Spec](../../../../specs/lucy-20261223-req0307-query-guardrails-input-classification-and-examples-spec.md)（v1.0） |
| 必做环境 | Docker `lean`（隔离栈 `lucy-uat-0307-0309`，MySQL 8.4 + 纯 MCP `data_query_run` + `mip local` 对照）；纯后端/MCP 路径，豁免前台浏览器 |
| 验收面 | `mcp`（`strict`，`mip local`） |
| 目标范围 | SC-01–SC-06：本地查询护栏前置拦截（`invalid_dimension_field`、`invalid_measure_field`、`measures_expr_subquery_forbidden`、`granularity_type_mismatch`）、`feedback.category="input"` / `retryable=false` / `recovery.action="fix_input"` / 审计 `validation_failed` 与 `"用法与语义"` 一致性、`explicit_table_required:<empty>` 按 `connectionId` 过滤且可原样重放的 `examples`、以及合法查询主路径零回归 |
| 关联文件 | [cases.md](cases.md) · [fixtures.md](fixtures.md) |
