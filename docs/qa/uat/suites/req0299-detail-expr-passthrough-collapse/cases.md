# UAT 用例清单：`UAT-SUITE-REQ0299-DETAIL-EXPR-PASSTHROUGH-COLLAPSE`

| 用例 ID | 映射 SC | 验收面 | 标题 | 预期结果 |
| --- | --- | --- | --- | --- |
| `DEP-01` | `SC-01` | `MCP` | 含未引用 `expr` 列的物理表查纯物理列（含重复行与 `NULL` 重复行） | 命中 `lucy_mysql_raw_detail` 原生直查，返回全部 5 行（`A, A, B, NULL, NULL`），`detailRowCollapse=null` |
| `DEP-02` | `SC-02` | `MCP` | 非唯一粒度 + `limit=2` + `order_by amount ASC` | 返回 `[['A', 100], ['A', 100]]`（保留重复首屏，不漏行） |
| `DEP-03` | `SC-03`, `SC-07` | `MCP` | 显式选中派生列 `amount_yuan` 触发 KTX `GROUP BY` 回退且发生折叠 | HTTP 200 不阻断，披露 `detailRowCollapse.rowsCollapsed=true`、`rowCountColumn="_row_count"` 及每行计数 |
| `DEP-04` | `SC-04`, `SC-05`, `SC-08` | `Unit` | Overlay 覆写物理列剔除、SQL 谓词关键字派生列识别、视图/segments 边界与 Fail-Closed | `detail-compile-source.test.ts` 15/15 + `detail-result-projection.test.ts` 7/7 全绿 |
| `DEP-05` | `SC-06` | `MCP` | KTX `GROUP BY` 回退且结果无折叠（`grp = 'B'`） | HTTP 200，`detailRowCollapse=null`，不附加 `_row_count` |
| `DEP-06` | `mip local` | `MCP` | `superstore_orders`（含未引用 `order_year` 派生列）纯物理明细局部对照 | HTTP 200，5 行正常返回，记录真实 MCP 延迟与成功计数 |
