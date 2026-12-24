# REQ-0291：`lucy_query` 过滤字段前置校验与非列过滤误用归因

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0291` |
| 类型 | `体验修复`（查询入参校验与失败可诊断性） |
| 优先级 | `P1`（待排期；不入既有核心分母） |
| 阶段 | `S5`（2026-12-24 确权 v0.2，[本地复验 PASS](../../qa/uat/suites/query-filter-field-validation/runs/2026-12-24-codex-lean/report.md)，功能合同已收口） |
| 目标版本 | `—`（待排期确认） |
| 授权边界 | 2026-12-24 开发授权已获得，限本合同后续补缺与复验。12 月 20 日原始授权待核，详见[裁定记录](../../reviews/2026-12-24-req0291-contract-review.md) |
| 历史交付 | [#175](https://github.com/Forrest219/project-lucy/pull/175) 已合入（`662110f1`），v0.44.0 起发布。原排期与实际发布分别记录 |
| 核对材料 | [时间线](../../reviews/2026-12-24-req0291-authorization-history.md) · [合同评审](../../reviews/2026-12-24-req0291-contract-review.md) · [历史证据](../../qa/uat/suites/query-filter-field-validation/evidence.md) |

## 来源与背景（入池时）

- 提出日期 / 来源：2026-12-18，客户实例现场故障与 MCP 对照复现（Nutstore `WIP@坚果云/lucy 升级相关/20-现场故障与取证/20261218-forrest-留存表过滤upstream_error/`，台账 `LUCY-028`；trace `trace_4a856143-297d-4642-8b8d-4e99a1216c24`，审计 ID `361368`；客户版本 Lucy `0.43.0` / `b6ee54b1` / KTX `0.16.0`）。
- 现象与一手实证：
  1. **非法过滤字段未前置校验**：调用方把语义 YAML 中定义在 `segments:` 下的 `valid_rows`（`install_day is not null`）或不存在的列 `install_date`（该表实际列为 `install_day`）放进 `filters[].field`，Lucy 未拦截，直接下发上游，2–6 秒后报 `upstream_error`（`error_category=upstream_failed`，权限侧 `policy_decision: allowed`）。同表当日审计样本失败 15 次、成功 1 次，失败样本均带非法过滤，唯一成功样本无过滤。
  2. **对照实验闭合因果**：同一度量／维度／连接下，带 `valid_rows` 过滤失败（R1、R5）；去掉过滤（R2，返回 2 行）、改用 `segments`（R3，返回 1 行）、过滤真实列 `install_day`（R4，正常生成 SQL，返回 0 行）均成功。语义配置本身无误（`valid_rows` 正确归属 segment），缺口在校验与回执。
  3. **确定性失败被提示重试**：MCP 回执只给通用文案「本次问询未能完成，失败原因尚未确认……请重试同一请求」，但这是确定性参数错误，重试不会成功；审计 `decision_reason` 仍记 `upstream_error`，污染故障率归因。失败调用不落生成 SQL，上游错误原文仅以 `[external_text bytes=333 sha256=…]` 脱敏占位，无法直接定位。
  4. **环境放大信号（待核实）**：客户实例 `/api/health` 显示 `dataQaInstructions: { source: "missing", length: 0 }`，即 MCP `initialize` 注入的数据问答指导缺失；调用方可能因此未收到「`filters` 用列、常用过滤优先 `segments`」的指导。

## 入池时的期望方向（现行范围见配对 Spec）

- 在 `lucy_query` 参数解析／护栏层对 `filters[].field` 做白名单校验：只接受当前 source 的物理／语义列（及已支持维度形态）；命中 segment 名时拒绝并提示改用 `segments`；不存在时返回可读错误并指引经 `lucy_read_source` / `lucy_catalog` 查可用列。
- 将确定性入参校验错误从 `upstream_error` 与重试建议中剥离，回执带稳定原因码（如 `invalid_filter_field`）、`retryable=false` 与修复建议，对齐 `REQ-0284` 的错误信封契约。
- 失败调用保留可用的诊断上下文（生成 SQL／归一化上游错误码），遵守脱敏与中性化边界。
- 核实客户现场 `dataQaInstructions=missing` 的部署/加载原因，确认是否为普遍缺失并补加载或告警。

## 非目标与边界

- 不修改语义层 YAML 定义（`valid_rows` 作为 segment 定义正确），不以放宽或改写语义配置兜底。
- 不修改下游 KTX 引擎源码；不放宽任何 ACL、行权限或字段暴露检查，也不把上游错误原文原样透出给未授权方（参见 `REQ-0233`、`REQ-0252`）。
- 与 `REQ-0279`（确定性字段/度量校验错误归因）和 `REQ-0284`（MCP 错误信封一致性）存在重叠面，本合同仅覆盖过滤字段及对应归因，不重复实现排序别名与错误信封主体。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 现场排查报告：`20-现场故障与取证/20261218-forrest-留存表过滤upstream_error/`（README、排查报告、原始审计／trace／版本健康证据）
- 协同条目：`REQ-0279`（确定性字段校验错误归因）· `REQ-0284`（排序维度别名与 MCP 错误信封一致性）· `REQ-0288`（上游查询错误分类、诊断与可观测归因）· `REQ-0252`（错误信封 `originLayer` 中性化）· `REQ-0233`（上游错误原文暴露边界）· `REQ-0247`（同类 333 字节占位与重试文案先例）
- 配对 Spec / Plan：[Spec](../../specs/lucy-20261224-query-filter-field-validation-spec.md) · [Plan](../../plans/lucy-20261224-query-filter-field-validation-plan.md) · [原联合设计](../../plans/lucy-20261220-req0291-0279-0284-unified-validation-envelope-plan.md)
