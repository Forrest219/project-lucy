# UAT-SUITE-REQ0299-DETAIL-EXPR-PASSTHROUGH-COLLAPSE

## 套件元信息

| 字段 | 值 |
| --- | --- |
| 套件 ID | `UAT-SUITE-REQ0299-DETAIL-EXPR-PASSTHROUGH-COLLAPSE` |
| 覆盖需求 | `REQ-0299` |
| 对应 Spec | [REQ-0299 Spec](../../../specs/lucy-20261222-req0299-detail-unreferenced-expr-passthrough-and-collapse-disclosure-spec.md) |
| 对应 Plan | [REQ-0299 Plan](../../../plans/lucy-20261222-req0299-detail-unreferenced-expr-passthrough-and-collapse-disclosure-plan.md) |
| 验收面 | `suite-faces.json`：`faces=[mcp]`、`tier=strict`、`mip local`（纯 MCP 局部对照） |
| 依赖夹具 | [fixtures.md](./fixtures.md) |
| 用例清单 | [cases.md](./cases.md)（`DEP-01`–`DEP-06`） |
| 当前状态 | **PASS**（2026-12-23，隔离 Docker `lean` 纯 MCP 实测 + 22/22 专项单测 PASS，[跑次](runs/2026-12-23-req0299-lean-mcp/report.md)） |

## 验收目标

1. 验证含未引用派生表达式列（`expr`）的 MySQL 物理表明细在纯 MCP `data_query_run` 下命中原生无分组直查（`lucy_mysql_raw_detail`），完整保留重复行与 `NULL` 重复行且 `limit=2` 首屏无错位（`SC-01`、`SC-02`）。
2. 验证查询显式选中派生表达式列时安全回退至 KTX `GROUP BY`，存在物理行折叠时保持 HTTP 200 并显式披露 `detailRowCollapse.rowsCollapsed === true` 与 `_row_count`；无折叠时零打扰不附带折叠告警（`SC-03`、`SC-06`、`SC-07`）。
3. 结合 `detail-compile-source.test.ts`（15/15）与 `detail-result-projection.test.ts`（7/7）覆盖 Doris/MySQL Overlay 覆写物理列、SQL 过滤引用派生列、复杂视图与直查异常 Fail-Closed（`SC-04`、`SC-05`、`SC-08`）。
