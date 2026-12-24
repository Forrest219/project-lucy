# REQ-0312：企业价值核心指标体系（首批 8 项）与 `lucy-ops` 数据面扩展

## 元信息

| 字段 | 值 |
| --- | --- |
| 稳定 ID | `REQ-0312` |
| 类型 | 需求（数据面与可观测性扩展） |
| 优先级 | `P1`（含前置缺陷 `LUCY-042` 与 `X-01` 依赖） |
| 阶段 | `S4.1` |
| 来源 | 2026-12-23 委托人批准首批 8 项 Lucy 企业价值核心指标，并对 `lucy-ops` 支撑度完成源码级逐列评估 |
| 目标环境 | Lucy Server / MCP `lucy-ops`（无 WebUI 新页面或导航 IA 变更） |
| Spec | [企业价值核心指标体系与 `lucy-ops` 数据面扩展 Spec](../../specs/lucy-20261223-req0312-enterprise-value-kpi-and-lucy-ops-extension-spec.md)（`v0.3` 终稿） |
| Plan | [企业价值核心指标体系与 `lucy-ops` 数据面扩展 Plan](../../plans/lucy-20261223-req0312-enterprise-value-kpi-and-lucy-ops-extension-plan.md)（`v0.3` 终稿） |
| 终审记录 | [REQ-0312 S2 终审记录](../../reviews/2026-12-24-req0312-v03-s2-final-review.md) |
| 实现 CR | [REQ-0312 实现自 CR](../../reviews/2026-12-24-req0312-implementation-cr.md) |
| UAT 套件 | [`UAT-SUITE-ENTERPRISE-VALUE-KPI-LUCY-OPS`](../../qa/uat/suites/enterprise-value-kpi-lucy-ops/suite.md) |
| 关联缺陷 | `LUCY-042`（P1，`data_query_run` 未传顶层 `sourceName` 绕过 `lucy-ops` 治理快照重建与过滤）、`X-01`（P0，HTTP `GET` 404 误计入 `defaultUsageConditionSql()`） |

## 来源与背景

为量化 Lucy 在企业内部的真实渗透率、业务消费深度、数据资产 ROI 与安全可靠性，委托人已批准首批 **8 项企业价值核心指标**：

1. **M1 · 有效 DAU / MAU 及粘性比（DAU/MAU）**（区分交互型真人与集成型系统）
2. **M2 · 交互用户次月留存率（M2 Retention）**
3. **M3 · 有效业务问询量（周 / 月趋势与总量）**
4. **M4 · 查数成功率（及端到端单次问询解决率）**
5. **M5 · 数据资产激活率（分母覆盖全部已启用可查询表）**
6. **M6 · 高频表语义覆盖率（全量 + Top 20% 高频消费表）**
7. **M7 · 权限治理健康度（越权拦截 + 冗余/孤儿授权率）**
8. **M8 · 查数 P95 时延与服务可用率**

## 现状事实（源码逐列评估结论）

对照 `webui/server/ops-evidence/contract.ts`、`governance-snapshot.ts`、`proxy/audit.ts` 及 12 份 `lucy-ops` 语义 YAML（基线 `c7a2b4c55`）：

- **直接支撑（2 项，依赖前置缺陷修复）**：M4（查数成功率，`ops_calls` 已有 `tool`/`outcome`/`decision_reason`，依赖 `X-01` 清噪）、M7（权限治理健康度，`ops_map_meta` 已有 `denied_calls`/`grant_paths`/`orphan_grants`，依赖 `LUCY-042` 修复）。
- **部分支撑（4 项，缺列或聚合能力）**：
  - M1 / M2：`access_log` 基表已有 `call_access_class`，但 `ops_calls` 视图与 `ops_agents` 未透出，无法拆分 `interactive` / `integration`；`ops_calls.call_day` 仅提供 UTC 日历日；单表语义查询无法一次 SQL 计算跨月留存率。
  - M3：`ops_question_kpi_agents.real_question_count` 仅含窗口汇总无日/周维度，需暴露 `conversation_turns` 为 `ops_inquiries` 视图。
  - M5：`ops_table_adoption` 仅覆盖已授权表人口，不含「已启用但尚未授权」的可查询表。
- **当前不支撑（2 项，缺数据源或算子）**：
  - M6：`lucy-ops` 12 张表中无任何表记录「语义定义覆盖状态」（`ops_map_meta.coverage_ratio` 为访问图谱覆盖率而非语义覆盖率）。
  - M8：SQLite 无内置 `PERCENTILE_CONT`，`ops_calls.yaml` 仅提供 `sum(duration_ms)`；服务 5xx 可用率不在 `audit.sqlite` 内，须由外部探活/网关日志承载。

## 目标与范围边界

- **范围内**：修复 `LUCY-042` 治理源解析缺口；扩展 `ops_calls` 视图列；新增 `ops_inquiries` 视图与 3 张 W2 治理物化表（`ops_semantic_coverage`、`ops_latency_daily`、`ops_monthly_retention`）；同步扩展 `lucy-ops` 语义层 YAML、Manifest、新装模板表选择器（存量遵守 D22，由 Owner 显式扩权）和运维问数 Skill。
- **范围外**：不新增或修改 WebUI 导航/页面；不把外部网关 5xx 可用率强塞进 `audit.sqlite`；`X-01`（HTTP `GET` 404 分类剔除）作为前置独立缺陷跟踪，本条验收需记录其前置状态。

## v0.3 交付约束

按 Spec §3–5 统一指标、访问授权及快照版本。EVKO-01–15 全部必测，当前 NOT RUN。保留 [v0.2 终审历史](../../reviews/2026-12-24-req0312-s2-final-review.md)。2026-12-24 已获 S3 开发授权；T1–T4 代码与自 CR 已交付，阶段 S4.1；Docker／UAT 实跑仍未授权。
