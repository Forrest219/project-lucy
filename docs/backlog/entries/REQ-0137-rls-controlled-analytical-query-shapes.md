# REQ-0137：RLS 受保护表分析型查询形态受控扩展（独立安全变更）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0137` |
| 类型 | `需求`（安全边界变更；独立于性能优化） |
| 优先级 | `P1` |
| 阶段 | `S1`（2026-12-18 委托人明确放弃 `v0.43.1` 临时放开 `expr` 方案，批准挂入 `v0.44.0` 并按 RDS/Hive/Doris/StarRocks 近全量分析对齐起草独立安全 Spec／Plan；当日按第一轮对抗性评审修订 P0 阻断项、补全拒绝码一览与 Plan 文件面（`v0.3-draft`），随后按第二轮对抗性复核（R2-01–R2-03 + Q1–Q8）修订并升级至 `v0.4-draft` 推进至 S1；终稿未确权；未获安全 Owner 评审与运行代码开发授权） |
| 目标版本 | `v0.44.0`（独立安全边界变更；不入既有核心分母） |
| 授权边界 | **S1 草案 ≠ 终稿确权（S2） ≠ 开发授权（S3）**。未获委托人另发开发授权与安全 Owner 独立评审签字前禁止改运行代码 |
| 关联 Spec / Plan | [Spec](../../specs/lucy-20261218-rls-controlled-analytical-query-shapes-spec.md)（v0.4-draft） · [Plan](../../plans/lucy-20261218-rls-controlled-analytical-query-shapes-plan.md)（v0.4-draft） · [0.44 范围单](../../releases/v0.44.0-scope.md) |

## 来源与背景

- 提出日期／来源：2026-11-30／委托人（xingchen）；在 200 张核心表启用 RLS 且平均 >10 轮复杂分析追问场景下，现行 `Spec 99 / ADR §5.1`（`row-policy.ts`）对受保护表一刀切禁止 JOIN / OR 过滤树 / 复杂指标表达式（`measures[].expr`），导致高频 `row_policy_query_shape_forbidden` 与 `measures_expr_forbidden_on_scoped` 拒绝。
- 2026-12-18 核实与路线裁决：确认 `v0.43.0` 已通过 `REQ-0278` / `REQ-0282` 打通受限源 `lucy_read_source` 元数据主路径，但 `measures[].expr` 等查询形态仍按设计 fail-closed 拦截。委托人评估短期（`v0.43.1` 单独放开 `expr`）与长期方案后，明确选择在 `v0.44.0` 通过本条目走独立安全边界长期方案，并要求在 RDS、Hive、Doris、StarRocks 四类主力引擎下尽可能逼近 100% 分析能力对齐（Spec/Plan 升级至 `v0.2-draft`）。
- 该项为**安全边界变更**而非性能优化，直接影响已收口的 `UAT-SUITE-ROW-POLICY`（`UAT-ROW-04/05`）与 `BY-02/04/12` 断言，须独立治理。

## 期望方向（S1 草案范围）

- 坚持默认 fail-closed 语义与 0 跨行／0 跨表／0 隐藏列泄露不变量，围绕 RDS（MySQL/PG）、Hive、Doris、StarRocks 四引擎对受控分析形态做近全量白名单扩展：
  1. 经严格白名单 AST 解析与可见非隐藏列绑定校验的受控 `measures[].expr`（标准聚合、`APPROX_COUNT_DISTINCT`/`NDV`、聚合内 `CASE WHEN`/`IF`、安全四则比率及四引擎确定性只读日期/字符串/数值/`CAST` 纯函数）；
  2. Phase 0 证实上游外层 `AND` 括号隔离前提下的受控结构化 `OR/AND` 过滤树，以及受控字符串 `filters` 经 AST 解析归一化为结构化过滤树（绝不透传原始字符串）；
  3. 语义层显式声明的多表关联（模式 A：单受保护事实表 × 至多 2 张无行限维度表 `LEFT/INNER JOIN`；模式 B：至多 2 张受保护表显式 `INNER JOIN`，双重注入各自 canonical `FinalRows`）。
- 显式修订 `Spec 99 / ADR §5.1`，提供四组 Kill-Switch 一键回退开关，同步升级 `UAT-ROW-04/05` 合同并补齐越权对抗用例矩阵（SC-01–SC-16）。

## 受影响画像与强制安全补偿

- **P2 治理方安全敞口（`↓` 风险）**；P1 问数方 `↑`。
- 强制安全门禁：须完成 Phase 0 四引擎上游括号化实证、安全 Owner 独立评审签字、跑通全量越权对抗用例矩阵（0 跨行/跨表/隐藏列泄露）并同步升级 `UAT-SUITE-ROW-POLICY`，否则不得合入。

## 非目标与边界

- 不放开任意 raw SQL / 过滤树 `expr`/`sql`/`not` / 子查询 / `HAVING` / 窗口函数 / 未声明临时 JOIN / 超过 2 张受保护表 JOIN；不改 KTX；未获开发授权前不改运行代码。

## 关联

- 前序：[P1-72](../../specs/lucy-20261120-row-policy-automatic-enforcement-spec.md) · [REQ-0273](REQ-0273-row-policy-sql-conditions.md) · [REQ-0278](REQ-0278-row-policy-scoped-metadata-main-path.md) · [`UAT-SUITE-ROW-POLICY`](../../qa/uat/suites/row-policy-finance-scenario/suite.md)
- Spec 套件：[Spec](../../specs/lucy-20261218-rls-controlled-analytical-query-shapes-spec.md) · [Plan](../../plans/lucy-20261218-rls-controlled-analytical-query-shapes-plan.md) · [v0.44.0 范围单](../../releases/v0.44.0-scope.md)
- 常青需求池：[docs/backlog/README.md](../README.md)
