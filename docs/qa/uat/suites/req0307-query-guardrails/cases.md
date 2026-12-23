# UAT-SUITE-REQ0307-QUERY-GUARDRAILS 用例清单

| 用例 ID | 对应 Spec | 场景 | 通过标准 |
|---|---|---|---|
| `QG-R0` | 前置 | 候选镜像与健康校验 | `/api/health` 返回 `lucyVersion="0.44.1"`、`gitSha=0e6a73d99...`、`gitDirty=false`，`reindex` + `reload` 后 `detailReadiness="ready"` |
| `QG-01` | SC-01 | 不存在的 `dimensions[].field` 前置拦截 | `isError=true`，`reason="invalid_dimension_field"`，`feedback.category="input"`，`retryable=false`，`recovery.action="fix_input"`，`failureDimension="用法与语义"`，审计 `error_category="validation_failed"` |
| `QG-02` | SC-01 | 不存在的 `measures` 名称前置拦截 | `isError=true`，`reason="invalid_measure_field"`，`feedback.category="input"`，`retryable=false`，`recovery.action="fix_input"`，`failureDimension="用法与语义"`，审计 `error_category="validation_failed"` |
| `QG-03` | SC-01 | `measures[].expr` 子查询（`SELECT`）前置拦截 | `isError=true`，`reason="measures_expr_subquery_forbidden"`，`feedback.category="input"`，`retryable=false`，`recovery.action="fix_input"`，`failureDimension="用法与语义"`，审计 `error_category="validation_failed"` |
| `QG-04` | SC-02 | 非时间列叠加 `granularity`（`granularity_type_mismatch`） | `isError=true`，`reason="granularity_type_mismatch"`，`feedback.category="input"`，`retryable=false`，`recovery.action="fix_input"`，`failureDimension="用法与语义"`，审计 `error_category="validation_failed"` |
| `QG-05` | SC-04 / SC-05 | 宽权限多连接角色缺 `sourceName` 触发 `explicit_table_required:<empty>` | `reason="explicit_table_required"`，`feedback.category="input"`，`failureDimension="用法与语义"`；`examples` 仅含 `connectionId="demo-mysql"` 来源（零跨连接泄露），每条 `args` 含 `{ connectionId, sourceName }`，原样重放 `examples[0].args` 成功返回数据 |
| `QG-06` | SC-03 / SC-06 | 合法聚合查询对照（`mip local`）与自动化回归 | 3 次热态合法聚合均成交返回 4 行（`Central South`/`East`/`Northeast` 等）；`req0307-query-guardrails.test.ts` 13/13 与关联单测全绿 |
