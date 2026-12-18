# REQ-0285：RLS 受保护表高阶分析形态扩展（`HAVING`、窗口函数与子查询终极边界）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0285` |
| 类型 | `需求`（独立安全边界变更；`REQ-0137` Phase 2 后续演进） |
| 优先级 | `P2`（`v0.44.x` 候选；不入 `v0.44.0` 范围单；不入既有核心分母） |
| 阶段 | `S1`（2026-12-18 委托人确认 `HAVING`、窗口函数与子查询先不进 `v0.44.0`，要求先起草 Spec 草案留待 `v0.44.x` 评估支持；当日按第一轮对抗性评审修订 P0 阻断项（`v0.3-draft`），随后按第二轮对抗性复核修订（R2-02/R2-03 + Q1–Q8 裁决，Gate A/B 改称 Phase 0E/0F）并升级至 `v0.4-draft`；暂不建 Plan；终稿未确权；未获安全 Owner 评审与开发授权） |
| 目标版本 | `v0.44.x`（待 `REQ-0137` 在 `v0.44.0` 落地后评估排期） |
| 授权边界 | **S1 草案 ≠ 终稿确权（S2） ≠ 开发授权（S3）**。未获委托人另发开发授权与安全 Owner 独立评审签字前禁止改运行代码 |
| 关联 Spec | [Spec](../../specs/lucy-20261218-rls-having-window-and-subquery-parity-spec.md)（v0.4-draft）；前置 [REQ-0137 Spec](../../specs/lucy-20261218-rls-controlled-analytical-query-shapes-spec.md)（v0.4-draft） |

## 来源与背景

- 提出日期／来源：2026-12-18／委托人（xingchen）；在 `REQ-0137`（`v0.44.0`）将行权限用户分析能力拉齐至 ~95%+ 后，针对剩余的 `HAVING`、窗口函数（`OVER`）与子查询三项高阶分析形态差距，委托人决定先不在 `v0.44.0` 强行纳入，但先沉淀一份独立的 `v0.44.x` 候选 Spec 草案以便后续评估推进。

## 期望方向（S1 草案范围）

- **Part A（`v0.44.x` 优先候选）**：在 Gate A 确认上游支持前提下，放行经白名单 AST 校验的结构化 `HAVING` 聚合后过滤。
- **Part B（`v0.44.x` 条件候选）**：在 Gate B 确认 RDS（MySQL 8/PG）、Hive、Doris、StarRocks 四引擎编译兼容前提下，放行受控单表窗口函数（`ROW_NUMBER`/`RANK`/`DENSE_RANK`/`SUM`/`AVG`/`COUNT`/`LAG`/`LEAD` + 受控 `OVER` 子句）。
- **Part C（架构红线与远期路径）**：重申 Proxy 层严禁放开自由子查询，并记录远期若追求 100.0% 无差别时在执行层/KTX 采用 `FROM (SELECT <visible_cols> FROM tbl WHERE <FinalRows>)` 派生表包裹的最小安全契约。

## 关联

- 前置：[REQ-0137](REQ-0137-rls-controlled-analytical-query-shapes.md) · [REQ-0137 Spec](../../specs/lucy-20261218-rls-controlled-analytical-query-shapes-spec.md)
- Spec 草案：[Spec](../../specs/lucy-20261218-rls-having-window-and-subquery-parity-spec.md)
- 常青需求池：[docs/backlog/README.md](../README.md)
