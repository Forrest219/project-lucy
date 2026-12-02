# REQ-0125：问询预算触顶不断用——上下文生命周期归 Agent

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec |
| 稳定 ID | `REQ-0125` |
| 类型 | `需求`（主路径可用性；补强 P1-74／REQ-0122） |
| 优先级 | `P0`（连续问答主路径断用） |
| 阶段 | `S5`（**功能合同已收口**；[收口记录](../../reviews/2026-11-28-req0125-s5-closure-record.md)；测试台 PASS；[Spec](../../specs/lucy-20261128-question-budget-continuity-agent-context-spec.md) · [Plan](../../plans/lucy-20261128-question-budget-continuity-auto-escape-plan.md)） |
| 目标版本 | `v0.35.0`（候选，待挑入范围单） |
| 授权边界 | **终稿决策点已由委托人决议锁死（D-BUDGET-CONT，2026-11-28）**；**开发优化已授权（2026-11-28）**——允许写／改 Spec·Plan·UAT 与决议锁死后的运行代码 |

## 来源与背景

- 2026-11-28 QDS ST-03：探针长会话无 `continue`／`begin` 逃生，约 60 次（`QUESTION_BUDGET_MAX_CALLS`）后稳态探针成功率 ≈0.27；同窗带逃生的 worker 仍高成交。
- 委托人正式决议：同问询进程预算超限**不能**让用户无法继续；连续问答是核心用户；**上下文是否超标／压缩由 Agent 决定，不是 Lucy MCP**。

## 已裁定方向（D-BUDGET-CONT）

- 触顶 ≠ 断用；必须有逃生或其他等价手段。
- 不得只靠「Agent 读了 initialize」作为唯一不断用保证。
- Lucy 不接管 Agent 上下文生命周期；runaway 保护可保留，但不得误伤合法连续问答。

## 非目标

- 不取消一切 runaway 保护（除非 Spec 另裁）；不把预算误报成 ACL；默认不改 KTX。

## 关联

- 决议：[docs/reviews/2026-11-28-qds-detail-and-budget-continuity-decisions.md](../../reviews/2026-11-28-qds-detail-and-budget-continuity-decisions.md)
- Spec：[docs/specs/lucy-20261128-question-budget-continuity-agent-context-spec.md](../../specs/lucy-20261128-question-budget-continuity-agent-context-spec.md)
- 差评：[docs/reviews/2026-11-28-req0124-0125-spec-gap-evaluation.md](../../reviews/2026-11-28-req0124-0125-spec-gap-evaluation.md)
- 补强对象：[P1-74](../../specs/lucy-20261122-question-budget-mainpath-escape-spec.md) · [REQ-0122](../../specs/lucy-20261126-question-budget-analyst-workflow-revision-spec.md)
- 证据：[QDS r3-retry](../../qa/uat/suites/query-detail-stress/runs/2026-11-28-cursor-qds-r3-retry-fail.md)
