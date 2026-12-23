# REQ-0307 S5 功能合同收口记录（2026-12-23）

| 字段 | 内容 |
|---|---|
| 需求 ID | [REQ-0307](../backlog/entries/REQ-0307-query-guardrails-input-classification-and-examples.md) |
| Spec / Plan | [Spec v1.0](../specs/lucy-20261223-req0307-query-guardrails-input-classification-and-examples-spec.md) · [Plan v1.0](../plans/lucy-20261223-req0307-query-guardrails-input-classification-and-examples-plan.md) |
| S2 独立终审 | [2026-12-23 REQ-0307 S2 评审](../reviews/2026-12-23-req0307-s2-review.md) |
| 代码合入提交 | PR #202 `787ce5373443b774267f3afbc0af0c116c6f1c47`（验证基线 `origin/main` `0e6a73d994140b8aecd185dedf021bd4d04052b2`） |
| UAT 套件与跑次 | `UAT-SUITE-REQ0307-QUERY-GUARDRAILS` · [2026-12-23 跑次报告](../qa/uat/suites/req0307-query-guardrails/runs/2026-12-23-req0307-lean-mcp/report.md) |
| 结论 | **S5｜功能合同已收口（PASS）**；≠ 可上线；≠ 替代 Release Gate |

## 收口依据

1. **隔离 Docker `lean` 实机纯 MCP 验证全通过**（镜像 `project-lucy:uat-v0441-0e6a73d9`，`gitDirty=false`）：
   - SC-01 / SC-02：`invalid_dimension_field`（35 ms）、`invalid_measure_field`（29 ms）、`measures_expr_subquery_forbidden`（32 ms）、`granularity_type_mismatch`（28 ms）均在本地护栏前置拦截，统一返回 `feedback.category="input"`、`retryable=false`、`recovery.action="fix_input"`、`failureDimension="用法与语义"`，审计 `access_log` 落盘 `error_category="validation_failed"`。
   - SC-04 / SC-05：宽权限双连接角色（`demo-mysql` + `lucy-ops`）触发 `explicit_table_required:<empty>` 时返回 `failureDimension="用法与语义"`，`examples` 严格仅含 `demo-mysql` 候选来源且每条携带 `{ connectionId, sourceName }`；原样重放 `examples[0].args` 44 ms 成功返回 5 行。
   - SC-03 / SC-06：合法聚合对照 3 次热态连续成交（289–335 ms，返回 4 行），`req0307-query-guardrails.test.ts` 13/13 与 10 套件 159/159 回归全绿。
2. **交互合同豁免**：纯服务端 MCP Proxy 变更，不触及 WebUI，免前台浏览器验证。
3. **环境清理**：隔离栈 `lucy-uat-0307-0309` 已执行 `docker compose ... down`（保留 named volume）。
