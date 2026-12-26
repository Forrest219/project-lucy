# 统一前置校验与错误信封 PR 设计单（`REQ-0291` + `REQ-0279` + `REQ-0284`）

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v0.1-draft |
| 日期 | 2026-12-20（Asia/Shanghai） |
| 关联条目 | `REQ-0291`（`LUCY-028`，P1）· `REQ-0279`（P1）· `REQ-0284`（P1，`S4.1` 已合入 `PR #160`） |
| 架构对齐 | MCP §6.1 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-10 |
| 状态 | S5｜仅镜像 REQ-0291 的现行独立合同。#175 已合入，`dddf0b2d` [UAT PASS](../qa/uat/suites/query-filter-field-validation/runs/2026-12-24-codex-lean/report.md)。下文保留 12 月 20 日联合设计原范围，其他需求状态各自登记 |
| 授权边界 | 委托人于 2026-12-24 确权 REQ-0291 v0.2，开发授权已获得，仅限该项后续补缺与复验。不改变 REQ-0279、REQ-0284 的授权 |
| REQ-0291 | [Spec](../specs/lucy-20261224-query-filter-field-validation-spec.md) · [Plan](../plans/lucy-20261224-query-filter-field-validation-plan.md) · [时间线](../reviews/2026-12-24-req0291-authorization-history.md) · [合同评审](../reviews/2026-12-24-req0291-contract-review.md) · [历史证据](../qa/uat/suites/query-filter-field-validation/evidence.md) |
| 验收 | §3 最小必测矩阵（`retryable=false`、查库前拦截、合法列对照与受限角色回归） |

> 创建日期：2026-12-20（Asia/Shanghai）
> 关联条目：`REQ-0291`（`LUCY-028`，P1）· `REQ-0279`（P1）· `REQ-0284`（P1，`S4.1` 已合入 `PR #160`）
> 裁定来源：委托人 2026-12-20 指令——**合并成一套前置校验 + 错误信封 PR**，避免重复修改 `lucy_query` 护栏与错误信封代码。

---

> **2026-12-24 补注**。过滤字段以[独立合同 v0.2](../specs/lucy-20261224-query-filter-field-validation-spec.md)为准。合法度量保留原有校验路径，仅在可见来源唯一且字段可判定时拦截，歧义沿用原权限与解析链。以下为原联合任务，不能据此扩大授权或替代独立验收。

## 1. 目标与边界

- **目标**：在一个内聚 PR 中打通 `lucy_query` 的确定性入参前置校验，并将所有确定性参数错误统一收敛到既有的 MCP 错误信封（`REQ-0284`）与非误导性反馈（`retryable=false`、不再污染 `upstream_error`）。
- **非目标**：
  - 不修改语义 YAML 定义（例如 `valid_rows` 作为 segment 定义是正确的）；
  - 不修改 KTX 源码，不放宽 ACL、行权限或字段暴露检查；
  - 不重复实现 `REQ-0284` 已合入 `main` 的排序维度别名逻辑（仅复用/对齐其错误信封）；
  - 不透出上游原始错误文本（遵守 `REQ-0233` / `REQ-0252` 脱敏与中性化边界）。

## 2. 合并范围（3 块最小改动）

1. **`filters[].field` 白名单前置校验（`REQ-0291`）**：
   - 在下发上游前，校验 `filters[].field` 是否为当前 source 可见的物理/语义列（或已支持维度形态）；
   - 命中 `segments` 中已定义名称（如 `valid_rows`）时，立即拦截并返回稳定原因码，明确提示改用 `segments` 参数；
   - 列名不存在（如 `install_date`，实际列为 `install_day`）时，立即拦截并指引调用 `lucy_read_source` / `lucy_catalog` 查询可用列。
2. **确定性字段校验错误归因（`REQ-0279`）**：
   - 确保上述确定性校验错误与行权限越界相关字段校验错误统一归类为输入/参数错误（不再落入 `upstream_error` / `upstream_failed`），避免污染上游故障率统计。
3. **统一错误信封收敛（对齐 `REQ-0284`）**：
   - 统一返回稳定原因码（建议如 `invalid_filter_field` / `filter_field_is_segment`）、`retryable: false` 与可执行修复建议；
   - 禁止在确定性失败回执中输出「请重试同一请求」。

## 3. 验收测试用例（最小必测矩阵与完成定义）

| 用例 | 输入 | 预期 |
|---|---|---|
| Segment 误用 | `filters: [{ field: "retention_summary_full.valid_rows", ... }]` | 查库前拦截；错误信封 `retryable=false`；提示改用 `segments`；审计不记 `upstream_error` |
| 不存在列名 | `filters: [{ field: "install_date", ... }]` | 查库前拦截；错误信封 `retryable=false`；指引 `lucy_read_source`；审计不记 `upstream_error` |
| 合法列对照 | `filters: [{ field: "install_day", ... }]` 或 `segments: ["valid_rows"]` | 正常放行编译执行（零回归） |
| 受限角色回归 | `row_access: scoped` 源上非法过滤与合法过滤 | 行权限 `forced_filters` 仍强制注入，未授权信息零泄露 |
| 单测与类型检查 | Node `v24.14.1` 定向 vitest + `npm run typecheck` | 全绿，exit 0 |

## 4. 开工前置与风险（原交接条件）

- **开工前置**：作为 Wave 4 Task CC-3 在独立分支 `feat/req0291-unified-validation-envelope` 实施（从 `main` 切出）；复用已合入的 `REQ-0284` 错误信封基座；运行验证使用 Node `v24.14.1`。
- **风险与边界**：不修改语义 YAML／KTX 源码，不放宽 ACL、行权限或字段暴露检查；确定性校验错误不得落入 `upstream_error` 统计，不返回上游原始错误文本。

## 5. 关联文档

- [REQ-0291 正文](../backlog/entries/REQ-0291-query-filter-field-validation-and-segment-misuse.md)
- [REQ-0279 正文](../backlog/entries/REQ-0279-row-policy-scope-explainability-and-field-error-attribution.md)
- [REQ-0284 Plan](lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-plan.md)
- [Wave 4 执行计划](lucy-20261220-wave4-execution-plan.md)
