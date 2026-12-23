# REQ-0307 隔离 Docker lean 纯 MCP UAT 跑次报告（2026-12-23）

| 项目 | 内容 |
|---|---|
| 套件 | `UAT-SUITE-REQ0307-QUERY-GUARDRAILS` |
| 关联需求 / Spec | `REQ-0307` · [Spec v1.0](../../../../../../specs/lucy-20261223-req0307-query-guardrails-input-classification-and-examples-spec.md) |
| 候选提交 / 镜像 | `0e6a73d994140b8aecd185dedf021bd4d04052b2`（PR #202 已合入 `main`）· `project-lucy:uat-v0441-0e6a73d9`（`gitDirty=false`，`v0.44.1`，KTX `0.16.0`） |
| 环境档位与卷 | Docker `lean`（隔离栈 `lucy-uat-0307-0309`，全新隔离卷，会话结束已 `down` 保卷） |
| 结论 | **PASS**（QG-R0、QG-01–QG-06 全部通过；功能合同收口，≠ 可上线） |

## 1. 用例执行结果

| 用例 ID | 实测观测 | 耗时 | 判定 |
|---|---|---|---|
| `QG-R0` | `/api/health` 返回 `lucyVersion="0.44.1"`、`gitSha=0e6a73d994140b8aecd185dedf021bd4d04052b2`、`gitDirty=false`；`reindex` + `reload` 后 `detailReadiness="ready"` | 2 ms | PASS |
| `QG-01` | `superstore_orders.nonexistent_dim_0307` 本地前置拦截：`reason="invalid_dimension_field"`、`feedback.category="input"`、`retryable=false`、`recovery.action="fix_input"`、`failureDimension="用法与语义"`；`access_log` 落盘 `error_category="validation_failed"` | 35 ms | PASS |
| `QG-02` | `superstore_orders.nonexistent_measure_0307` 本地前置拦截：`reason="invalid_measure_field"`、`feedback.category="input"`、`retryable=false`、`recovery.action="fix_input"`、`failureDimension="用法与语义"`；`access_log` 落盘 `error_category="validation_failed"` | 29 ms | PASS |
| `QG-03` | `measures: [{ name: "subq_bad", expr: "(SELECT COUNT(*) FROM superstore_orders)" }]` 本地前置拦截：`reason="measures_expr_subquery_forbidden"`、`feedback.category="input"`、`retryable=false`、`recovery.action="fix_input"`、`failureDimension="用法与语义"`；`access_log` 落盘 `error_category="validation_failed"` | 32 ms | PASS |
| `QG-04` | `superstore_orders.region`（`string`）叠加 `granularity: "month"` 本地前置拦截：`reason="granularity_type_mismatch"`、`feedback.category="input"`、`retryable=false`、`recovery.action="fix_input"`、`failureDimension="用法与语义"`；`access_log` 落盘 `error_category="validation_failed"` | 28 ms | PASS |
| `QG-05` | 宽权限多连接角色（`demo-mysql` + `lucy-ops`）传 `connectionId="demo-mysql"` 缺 `sourceName`：`reason="explicit_table_required"`、`feedback.category="input"`、`failureDimension="用法与语义"`；3 条 `examples` 严格仅含 `demo-mysql` 表（`superstore_orders`/`superstore_people`/`superstore_returns`，零 `lucy-ops` 混入），每条 `args` 均带 `{ connectionId, sourceName }`；原样重放 `examples[0].args` 成功返回 5 行 | 20 ms（拒绝）/ 44 ms（重放） | PASS |
| `QG-06` | 合法聚合对照（`superstore_orders.region` + `total_sales`）3 次热态连续成交（均返回 4 行）；定向单测 `req0307-query-guardrails.test.ts` 13/13 及全套相关单测 159/159 PASS | 289–335 ms | PASS |

## 2. MCP 局部计时对照（`mip local`）

| 计时项 | 场景 | 对照耗时 | 候选耗时 |
|---|---|---|---|
| MCP 计时 | 合法聚合对照（3 次热态）vs 本地护栏前置拦截与示例重放 | 289-335 ms | 20-44 ms |

## 3. 原始证据

- 实机纯 MCP 与审计 SQLite 采样：[`req0307-uat.json`](req0307-uat.json)
- 自动化单测：`webui/server/__tests__/req0307-query-guardrails.test.ts`（13/13 PASS，总计 10 套件 159/159 PASS）。
