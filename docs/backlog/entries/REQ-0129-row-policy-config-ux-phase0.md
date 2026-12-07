# REQ-0129：行权限配置体验 Phase 0（双预览／视图按人默认／模板空态／工具诚实）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec |
| 稳定 ID | `REQ-0129` |
| 类型 | `需求`（WebUI 治理体验；呈现修订） |
| 优先级 | `P1` |
| 阶段 | `S4`（A／B／C／D 已落地；SC-01–SC-10 组件测通过；≠ 功能合同收口／UAT／可上线；任务向导主路径另条） |
| 目标版本 | `v0.40.0`（2026-12-06 与池行同步，见 [0.35 遗留处置单](../../roadmap/lucy-20261206-stalled-intermediate-stage-triage.md)） |
| 授权边界 | **入池 ≠ 可上线**。本条 Phase 0 已获开发授权；**不改** FinalRows／forced_filters／拒绝码／导航 IA |

## 来源与背景

- 提出日期／来源：2026-11-28／委托人（xingchen）；用户反馈行权限页面难懂。
- 审阅：[docs/reviews/2026-11-28-row-policy-ux-functional-review.md](../../reviews/2026-11-28-row-policy-ux-functional-review.md) — 运行时拦截可信；治理台心智过重。
- Phase 0 切片：A 双预览／并集警示；B 视图默认隐藏全部行 Agent；C 模板选择器空态；D 工具展示对齐 `row_policy_requires_wrapped_tool`。
- **不在本条**：任务向导「谁→表→取值」——已开 [REQ-0130](REQ-0130-row-policy-setup-wizard.md)。

## 期望方向（非实现承诺以外的叙述）

- 治理方编辑本 Role 时先看到「本角色条件」，并集「全部行」须带放宽警示。
- 按表反查默认突出受限 Agent，不铺开全部行噪声。
- 模板列表加载中不得伪装成「没有模板」。
- scoped 源上未包装工具不得呈现为可成功取数。

## 非目标与边界

- 不改 ACL／行权限编译／强制谓词注入语义。
- 不改一级／二级导航 IA。
- 不含取值存在性（P1-29／`S5.defer`）与编译门禁（P1-2）。

## 关联

- Spec：[docs/specs/lucy-20261128-row-policy-config-ux-phase0-spec.md](../../specs/lucy-20261128-row-policy-config-ux-phase0-spec.md)
- Plan：[docs/plans/lucy-20261128-row-policy-config-ux-phase0-plan.md](../../plans/lucy-20261128-row-policy-config-ux-phase0-plan.md)
- 审阅：[docs/reviews/2026-11-28-row-policy-ux-functional-review.md](../../reviews/2026-11-28-row-policy-ux-functional-review.md)
- 常青需求池：[docs/backlog/README.md](../README.md)
