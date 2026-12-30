# REQ-0372 S5 功能合同收口记录（2026-12-30）

| 字段 | 内容 |
|---|---|
| 需求 ID | [REQ-0372](../backlog/entries/REQ-0372-string-filter-prefix-and-between-contract.md) |
| Spec / Plan | [Spec v1.0](../specs/lucy-20261230-string-filter-prefix-and-between-contract-spec.md) · [Plan v1.0](../plans/lucy-20261230-string-filter-prefix-and-between-contract-plan.md) |
| S2 独立终审 | [2026-12-30 REQ-0372 S2 独立对抗终审](../reviews/2026-12-30-req0372-s2-independent-review.md) |
| 候选提交 | 分支 `docs/req0372-string-filter-prefix-and-between`：`5c31caad9`（G0–G5 主实现）+ `95e8cb0a8e009e649de63973e8178b0a3577e9ae`（实机 UAT 暴露的 `field-exposure` 三段词法兼容修复） |
| UAT 套件与跑次 | `UAT-SUITE-REQ0372-STRING-FILTER-PREFIX-AND-BETWEEN` · [2026-12-30 跑次报告](../qa/uat/suites/req0372-string-filter-prefix-and-between/runs/2026-12-30-req0372-lean-mcp/report.md) |
| 结论 | **S5｜功能合同已收口（PASS）**；≠ 可上线；≠ 替代 Release Gate |

## 收口依据

1. **隔离 Docker `lean`（`2C/4Gi`）实机纯 MCP 验证 10/10 PASS**（镜像 `project-lucy:uat-req0372-95e8cb0a8`，`gitDirty=false`，`v0.45.1`，KTX `0.16.0`）：
   - SC-01（`UAT-372-01`）：`metric_get` 对 Role、匹配三段 `measure_ref` 与 `legacyAllow` 均返回原大小写规范 `source="dm_uid_info_i_d"` 与 `query_measure_ref="dm_uid_info_i_d.cn_spend_yuan"`，直调 `data_query_run` 单次成交（`2100`）；错 schema / `unbound` / 未授权零侧信道，Admin API 撤权即时生效。
   - SC-02 / SC-03 / SC-04（`UAT-372-02`～`04`）：合法 `dm.dm_uid_info_i_d.` 复合 `BETWEEN`/`AND`/`OR` 与字面量/转义反斜杠/注释均准确规范化且零误判；非法 3/4 段前缀本地拦截（`invalid_arguments:lucy_query:field_reference_format_unsupported`）；顶层单字符串非法列与 segment 误用本地拦截，大写列与带空格函数放行，大写别名 `DT` 实机命中 G4 返回 `upstream_filter_compile_error`（`failureCategory="input"`、`retryable=false`）。
   - SC-05（`UAT-372-05`）：发布裁剪 `field_exposure` 台账后合法 3 段前缀仍可用（`200`）、隐藏列 3 段拦截（`field_not_exposed`）；RLS 受限身份字符串过滤拦截、隐藏列不可区分、`op=between` 与 `or` 臂叠加行策略精确成交（`900`/`600`）、深度 4 树与注入字面量按既定码拦截。
   - SC-06 / SC-07 / SC-08 / SC-09 / SC-10（`UAT-372-06`～`10`）：`tools/list` 暴露 21 项 `op` 枚举，`op=between` 与 `>=`/`<=` 真值一致（`1400`），坏边界与 `not_between` 本地拦截；实机 KTX 上游错误审计落盘改写前真实载荷摘要（`bytes=198` + SHA-256，`sql_missing_reason="upstream_no_sql"`）与安全错误码信封；`data_query_explain` 返回 `filter_diagnostics` 且保持 RLS `wouldDeny=true`；MySQL 原生明细直查 `op=between` 准确返回 4 行。
   - SC-11（`UAT-372-11`，`mip local`）：3 次热态 `>=`/`<=` 对照 `339–393 ms` vs `op=between` `342–385 ms`，耗时无退化；自动化回归单测（`req0372-unit.test.ts` 19/19、`req0372-mcp-proxy.test.ts` 5/5、8 套 `field-exposure*`、13 套代理/护栏/RLS/指标回归）与 `tsc --noEmit` 全绿。
2. **证据等级边界**：Doris 冻结明细（`detail-fetch-filters.ts`）与 Hive 行权限（`hive/row-policy.ts`）以及精确字节级故障注入矩阵按组件/单测证据等级收口，不冒充外部集群 live 实跑；WebUI 不触及，豁免前台浏览器验证。
3. **环境清理**：隔离栈 `lucy-uat-372` 已执行 `docker compose ... down`（保留 named volume），`docker ps` 零残留。
