# REQ-0130：行权限配置任务向导（谁→表→取值，一键落库）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec |
| 稳定 ID | `REQ-0130` |
| 类型 | `需求`（WebUI 治理主路径；编排写入） |
| 优先级 | `P1` |
| 阶段 | `S5.func`（功能合同已收口；见 [2026-11-29 收口记录](../../reviews/2026-11-29-req0130-s5-closure-record.md) 与 2026-12-07 lean 浏览器冒烟；≠ 可上线） |
| 目标版本 | `v0.40.0`（2026-12-06 与池行同步，见 [0.35 遗留处置单](../../roadmap/lucy-20261206-stalled-intermediate-stage-triage.md)） |
| 授权边界 | **入池 ≠ 可上线**。本条已获开发授权。**不改**导航 IA；**不改** FinalRows／forced_filters 代数；取值硬存在性仍归 P1-29 |

## 来源与背景

- 提出日期／来源：2026-11-28／委托人（xingchen）；承接 [审阅](../../reviews/2026-11-28-row-policy-ux-functional-review.md)「任务向导主路径」。
- 前序：[REQ-0129](REQ-0129-row-policy-config-ux-phase0.md) Phase 0 呈现修订（S4）。
- 设计定稿：[docs/design/design-2026-11-28-row-policy-setup-wizard.md](../../design/design-2026-11-28-row-policy-setup-wizard.md)

## 期望方向

- 单一入口完成「谁（已有 Agent）→ 哪张表 → 哪些取值」。
- 默认生成专用 Role + scoped 谓词，并将该 Agent 角色集合**替换**为仅此 Role，避开全部行 Role 并集撞车。
- 服务端编排 dryRun-first；半成功须可诊断／可补偿。

## 非目标与边界

- 不新增侧栏二级菜单（入口挂在行权限视图 CTA）。
- 不在向导内新建 Agent。
- 不实现 P1-29 取值硬门禁（distinct 为尽力辅助）。
- 不改运行时行权限拦截语义。

## 关联

- Spec：[docs/specs/lucy-20261128-row-policy-setup-wizard-spec.md](../../specs/lucy-20261128-row-policy-setup-wizard-spec.md)
- Plan：[docs/plans/lucy-20261128-row-policy-setup-wizard-plan.md](../../plans/lucy-20261128-row-policy-setup-wizard-plan.md)
- 设计：[docs/design/design-2026-11-28-row-policy-setup-wizard.md](../../design/design-2026-11-28-row-policy-setup-wizard.md)
- 审阅：[docs/reviews/2026-11-28-row-policy-ux-functional-review.md](../../reviews/2026-11-28-row-policy-ux-functional-review.md)
- 常青需求池：[docs/backlog/README.md](../README.md)
