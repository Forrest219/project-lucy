# REQ-0372 隔离 Docker lean 纯 MCP UAT 跑次报告（2026-12-30）

| 项目 | 内容 |
|---|---|
| 套件 | `UAT-SUITE-REQ0372-STRING-FILTER-PREFIX-AND-BETWEEN` |
| 关联需求 / Spec / Plan | `REQ-0372` · [Spec v1.0](../../../../../../specs/lucy-20261230-string-filter-prefix-and-between-contract-spec.md) · [Plan v1.0](../../../../../../plans/lucy-20261230-string-filter-prefix-and-between-contract-plan.md) |
| 候选提交 / 镜像 | `95e8cb0a8e009e649de63973e8178b0a3577e9ae`（分支 `docs/req0372-string-filter-prefix-and-between`，含 `5c31caad9` 与 UAT 首轮实测发现的 `field-exposure` 三段词法兼容补丁 `95e8cb0a8`）· `project-lucy:uat-req0372-95e8cb0a8`（`sha256:4cdca76b1efde463ffa204ad6506b1a8e6dfcd9f7b52a2ebbd0c539f79a7a40d`，`gitDirty=false`，`v0.45.1`，KTX `0.16.0`） |
| 环境档位与卷 | Docker `lean`（`2C/4Gi`，`nanoCpus=2000000000` / `memoryBytes=4294967296`，隔离栈 `-p lucy-uat-372`，独立合成 schema `dm.dm_uid_info_i_d`，会话结束已执行 `docker compose ... -p lucy-uat-372 down` 并保留 named volume，`docker ps` 零残留） |
| 结论 | **PASS**（SC-01～SC-11 全量达标：Docker `lean` 实栈 10/10 PASS + 跨方言与精确字节注入自动化单测全绿；功能合同收口，≠ 可上线，≠ 替代 Release Gate） |

## 1. 证据等级分列

- **隔离 Docker `lean`（`2C/4Gi`）实栈纯 MCP + 审计 SQLite 实测**：覆盖 `UAT-372-01`～`UAT-372-09`、`UAT-372-10`（KTX 普通聚合、RLS 行受限、`field_exposure` 裁剪与 MySQL 原生明细直查）及 `UAT-372-11`（`mip local` 局部热态对照）。各组均独立发起 MCP `initialize`（独立 `Mcp-Session-Id`）避免会话串扰。
- **组件 / 单元测试证据（不冒充外部集群 live 实跑）**：覆盖 `UAT-372-10` 中 Doris 冻结明细（`detail-fetch-filters.ts`，含 `partitionKey` 负控）与 Hive 行权限（`hive/row-policy.ts`）、口径绑定防绕过与维护重验（`caliber-binding.ts` / `runSemanticReadRevalidation`），以及 `UAT-372-07`/`08` 中非 333 bytes 原始 JSON/SSE/非 JSON/`HTTP >= 400` 上游故障注入精确字节哈希对账与 `io-sql-a3-paths.test.ts` 回归。

## 2. 隔离 Docker `lean` 实栈执行结果（10/10 PASS）

| 用例 ID | 合同 | 实测观测 | 耗时 | 判定 |
|---|---|---|---|---|
| `UAT-372-01` | SC-01 | `metric_get` 对 Role、匹配三段 `measure_ref` 与 `legacyAllow` 均返回原大小写规范 `source="dm_uid_info_i_d"` 与 `query_measure_ref="dm_uid_info_i_d.cn_spend_yuan"`；直接调用 `data_query_run` 单次成交（`2100`）；错 schema / `unbound` 不吐 `binding`；未授权与不存在回执去除 `traceId` 后字节一致；通过 Admin API `PATCH /api/admin/roles/uat372_revocable` 撤权后立即拒绝 | 391 ms | PASS |
| `UAT-372-02` | SC-02 | 带合法 `dm.dm_uid_info_i_d.` 的 `BETWEEN` 字符串过滤（`1400`）、复合 `AND/OR` 过滤（iOS 计数 `3`）、字面量 `'other_schema.other_table.x'` + `/* bad.src.col */` 注释（`200`）及转义反斜杠 `'abc\\'`（`300`）全部准确成交，字面量与注释零误判 | 382 ms | PASS |
| `UAT-372-03` | SC-03 | 错误 schema 3 段前缀与 4 段前缀均零上游本地拦截：审计 `decision_reason="invalid_arguments:lucy_query:field_reference_format_unsupported"`，回执 `reason="invalid_arguments"`、`retryable=false`、`feedback.category="input"`；改为 `dm_uid_info_i_d.<col>` 重试成交（`200`） | 12 ms | PASS |
| `UAT-372-04` | SC-04 | 顶层单字符串非法列本地拦为 `invalid_filter_field`；数组内 segment 名拦为 `filter_field_is_segment`；已声明大写列 `REGION_CODE = 'CN'` 放行成交（`1100`）；大小写别名 `DT` 通过 `guardFilterFields` 大小写不敏感校验后触发 KTX 0.16.0 实机编译错并经 G4 先净化再细化返回 `reason="upstream_filter_compile_error"`、`failureCategory="input"`、`retryable=false`；带空格函数 `LEFT (dm_uid_info_i_d.dt, 7) = '2026-12'` 放行成交（`2100`） | 20 ms | PASS |
| `UAT-372-05` | SC-05 | 经正式 API 发布裁剪 `field_exposure` 台账隐藏 `margin_secret` 后：合法 3 段 `dm.dm_uid_info_i_d.*` 在裁剪模式下照常成交（`200`），隐藏列 3 段引用拦为 `field_not_exposed`；RLS 受限身份字符串过滤拦为 `filters_string_forbidden_on_scoped`，隐藏列与不存在列不可区分（`hiddenSameAsGhost=true`、`hiddenMaskedDiff=true`），常规查询（`1000`）、`op=between`（`900`）与顶层 `or`+`between`（`600`）均叠加行策略返回精确授权行集；深度 4 树拦为 `filters_tree_unsafe_on_scoped`，含单引号恶意值拦为 `filters_literal_unsafe_on_scoped` | 368 ms | PASS |
| `UAT-372-06` | SC-06 | `tools/list` 暴露 `filters[].op` 完整 21 项枚举（含 `between`/`=`/`>=`/`<=`/`eq`/`gte`/`lte`/`in`/`contains`）；`op=between` 聚合真值 `1400` 与 `>=`/`<=` 对照 `1400` 一致；坏边界（单元素）本地拦为 `filters_between_bounds_invalid` 并附中文指引；`not_between` 本地拦为 `filters_op_unsupported` | 384 ms | PASS |
| `UAT-372-07-08-live` | SC-07 / SC-08 | 实机触发 KTX 上游错误：审计 `access_log` 落盘 `error_detail_replaced=1`、`error_detail="[external_text bytes=198 sha256=b4180bd9eca529a9ca9663b854a26379b94a5ce2ae02679abd79e2ed1585b099]"`（改写前真实上游载荷，不再为 333 bytes 兜底文案）、`sql_missing_reason="upstream_no_sql"`；回执含 `reason="upstream_query_error"`、`failureCategory="unknown"`、`retryable=true`、`traceId` 且零原文泄露（编译错归类 `upstream_filter_compile_error` 同步由 `UAT-372-04` 实机与单测矩阵验证） | 445 ms | PASS |
| `UAT-372-09` | SC-09 | `data_query_explain` 对合法复合字符串过滤返回 `allowed=true` 与 `filter_diagnostics`（`hasStringFilters=true`、`normalizedSchemaPrefixCount=2`、`warnings=[string_filter_passthrough_risk]`）；非受保护非法列与 `run` 同码拦为 `invalid_filter_field`；纯结构化 `op=between` 返回 `expandedBetweenCount=1`、`warnings=[]`；RLS 受限表保持 `allowed=true` + `executionPath.wouldDeny=true` | 21 ms | PASS |
| `UAT-372-10-detail` | SC-10（Docker 实栈） | MySQL 8.4 原生明细直查携带 `op=between`（`["2026-12-23", "2026-12-29"]`）准确返回 4 条明细行 | 352 ms | PASS |
| `UAT-372-11` | SC-11 | 3 次热态结构化 `>=`/`<=` 对照（`339–393 ms`）与 3 次热态 `op=between`（`342–385 ms`）真值均为 `1400`，耗时无退化、零新增错误 | 365 ms | PASS |

> **实机 UAT 捕获并闭环的真实缺陷**：首轮 Docker `lean` 实跑在发布裁剪 `field_exposure` 台账后暴露 `webui/server/proxy/field-exposure.ts` 仍以 2 段正则提取字段且不识别合法 3 段 `schema.source.col`，导致合法 `dm.` 查询在开启字段裁剪时误报 `field_not_exposed`。已于提交 `95e8cb0a8` 改用 `scanDottedIdentifiers` 词法识别并补 2 条回归单测，重打镜像 `project-lucy:uat-req0372-95e8cb0a8` 复测 `UAT-372-05` 及全量 10/10 PASS。

## 3. MCP 局部计时对照（`mip local`）

| 计时项 | 场景 | 对照耗时 | 候选耗时 |
|---|---|---|---|
| MCP 计时 | 合法聚合对照（`>=`/`<=` 3 次热态）vs `op=between` 展开（3 次热态） | 339-393 ms | 342-385 ms |

## 4. 组件与自动化回归证据（跨方言与字节级故障注入）

- `webui/server/__tests__/req0372-unit.test.ts`（19/19 PASS）：覆盖 G0 规范来源、G1/G2 词法扫描、G3 字符串过滤护栏、G5 `op=between` 展开/坏边界/深度与字面量校验、Doris 冻结明细（`detail-fetch-filters.ts` 含 `partitionKey` 负控）、Hive 行权限（`hive/row-policy.ts`）、口径绑定与 `field-exposure` 三段词法兼容。
- `webui/server/__tests__/req0372-mcp-proxy.test.ts`（5/5 PASS）：覆盖 HTTP 200 非 333 bytes JSON/SSE/非 JSON 错误体改写前 SHA-256 精确对账、`HTTP >= 400` 前缀保留、白名单 `upstream_filter_compile_error` 先净化再细化与 `timeout`/权限不误归类、`data_query_explain` 完整诊断矩阵。
- 回归全集：`tsc --noEmit` 0 错误；`io-sql-a3-paths.test.ts`、全部 8 套 `field-exposure*` 及既有 13 套代理/护栏/RLS/指标回归套件（共 397+ 测试）全绿。

## 5. 环境清场记录

- 2026-12-30 执行 `docker compose -f deploy/compose/docker-compose.demo.yml -f deploy/compose/docker-compose.customer-stability.yml -f .../uat372-override.yml -p lucy-uat-372 down`（未加 `-v`，保留 named volume）：`lucy-uat-372-lucy-1`、`lucy-uat-372-demo-db-1`、`lucy-uat-372-lucy-data-init-1` 及网络 `lucy-uat-372_default` 均已移除；`docker ps --filter name=lucy-uat-372` 为空。

## 6. 原始证据

- 脱敏实机纯 MCP 与审计 SQLite 采样：[`req0372-uat.json`](req0372-uat.json)
