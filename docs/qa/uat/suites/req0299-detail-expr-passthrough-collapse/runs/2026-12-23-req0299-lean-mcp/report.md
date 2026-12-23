# REQ-0299 含未引用表达式列明细直查与回退折叠披露 — 隔离 Docker lean 纯 MCP UAT 跑次（2026-12-23）

| 元数据 | 内容 |
| --- | --- |
| 文档名称 | REQ-0299 隔离 Docker `lean` 纯 MCP UAT 跑次报告 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-23 |
| 撰写人 | Antigravity |
| 委托人 | xingchen |
| 基于材料 | [REQ-0299 Spec v1.0](../../../../../specs/lucy-20261222-req0299-detail-unreferenced-expr-passthrough-and-collapse-disclosure-spec.md) · [Plan v1.0](../../../../../plans/lucy-20261222-req0299-detail-unreferenced-expr-passthrough-and-collapse-disclosure-plan.md) |
| 适用范围 | REQ-0299 S3→S5 功能合同收口 |
| 输出位置 | `docs/qa/uat/suites/req0299-detail-expr-passthrough-collapse/runs/2026-12-23-req0299-lean-mcp/report.md` |

| 项 | 内容 |
| --- | --- |
| Suite | `UAT-SUITE-REQ0299-DETAIL-EXPR-PASSTHROUGH-COLLAPSE` |
| 栈 | 隔离 Compose `lucy-uat-0299-0294`（`docker-compose.demo.yml` + override，WebUI `55294`，MCP `57894`，MySQL `53394`） |
| 候选镜像 / git | `project-lucy:uat-v0441-707a0bf5` @ `707a0bf509fb27aed03fc8069df7cc5585562c04`（`lucyVersion=0.44.1`，`gitDirty=false`，KTX `0.16.0`） |
| MIP 分级 | `mip local`（纯 MCP 局部对照：`superstore_orders` 47ms、`req0299_dup_orders` 68–96ms，零回归） |
| 判定 | **PASS** |

## 用例结果

| 用例 | SC | 判定 | 实测耗时 | 证据要点 |
| --- | --- | --- | --- | --- |
| `DEP-01` | SC-01 | PASS | 96 ms | `executionAdapter="lucy_mysql_raw_detail"`，返回全部 5 行（`A, A, B, null, null`），`detailRowCollapse=null` |
| `DEP-02` | SC-02 | PASS | 68 ms | `limit=2` + `order_by amount ASC` 返回 `[["A",100],["A",100]]`（保留重复行首屏） |
| `DEP-03` | SC-03, SC-07 | PASS | 2154 ms | 选中派生列 `amount_yuan` 安全退回 KTX `GROUP BY`，HTTP 200，披露 `detailRowCollapse.rowsCollapsed=true`、`returnedGroups=3`、`collapsedGroupCount=1`、`rowCountColumn="_row_count"` 及每行计数 |
| `DEP-04` | SC-04, SC-05, SC-08 | PASS | 单测 23 ms | `detail-compile-source.test.ts` 15/15 + `detail-result-projection.test.ts` 7/7 全 PASS（含 Doris+MySQL Overlay 覆写、SQL 关键字派生列、Fail-Closed） |
| `DEP-05` | SC-06 | PASS | 352 ms | KTX 回退且 `grp='B'` 无重复折叠：HTTP 200，`rows=[["B","2.0000"]]`，`detailRowCollapse=null` |
| `DEP-06` | `mip local` | PASS | 47 ms | `superstore_orders`（含未引用 `order_year`）纯物理明细返回 5 行，`detailRowCollapse=null`，零错误 |

## MCP 计时（mip local 局部对照）

| 计时项 | 场景 | 对照耗时 | 候选耗时 |
| --- | --- | --- | --- |
| MCP 计时 | 纯物理明细直查（`superstore_orders` 对照 vs `req0299_dup_orders` 候选） | 47 ms | 68-96 ms |
| MCP 计时 | KTX `GROUP BY` 回退（无折叠 `DEP-05` 对照 vs 折叠披露 `DEP-03` 候选） | 352 ms | 2154 ms |

## 证据文件与清理

- 原始 JSON：[req0299-mcp-lean.json](./req0299-mcp-lean.json)
- 清理：已执行 `docker compose -p lucy-uat-0299-0294 down` 停止并清理隔离容器（保留 named volume）。
- 浏览器：不适用（本需求豁免交互合同，纯 MCP 路径，不触及 WebUI）。
