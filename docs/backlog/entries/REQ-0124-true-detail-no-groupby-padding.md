# REQ-0124：真明细拉数——禁止 group-by 技术填充

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec |
| 稳定 ID | `REQ-0124` |
| 类型 | `需求`（主路径语义缺陷修复／P1-89 增量修订） |
| 优先级 | `P0`（问数主路径：明细意图被伪造成交） |
| 阶段 | `S5`（[Spec v0.4](../../specs/lucy-20261128-true-detail-query-no-groupby-padding-spec.md) · [收口](../../reviews/2026-11-28-req0124-s5-closure-record.md)） |
| 目标版本 | `v0.35.0`（候选，待挑入范围单） |
| 授权边界 | **终稿决策点已由委托人决议锁死（D-DETAIL，2026-11-28）**；**开发优化已授权（2026-11-28）**——允许写／改 Spec·Plan·UAT 与决议锁死后的运行代码。单条入池本身历史口径仍写明：完整漏斗以 Spec 头部为准 |

## 来源与背景

- 2026-11-28 QDS 干净复跑 ST-02：明细臂经 `detailMode.technical_projection` 注入 `count(region)`，按 dimension 聚合，单次仅 1～4 行；累计远低于真拉数期望。
- 委托人正式决议：**明细意图下禁止用 group-by 字段填充**。

## 已裁定方向（D-DETAIL）

- 真明细不得静默变成聚合表。
- P1-89 D9(a)／OQ-4 技术投影**不再**作为明细主路径终态合同。
- 上游不能真明细时：显式失败或诚实降级，禁止伪造成交。

## 非目标

- 不改 KTX 源码（默认）；不取消 `limit`／容量背压（REQ-0119）；不重开写诚实 SC-01–10。

## 关联

- 决议：[docs/reviews/2026-11-28-qds-detail-and-budget-continuity-decisions.md](../../reviews/2026-11-28-qds-detail-and-budget-continuity-decisions.md)
- Spec：[docs/specs/lucy-20261128-true-detail-query-no-groupby-padding-spec.md](../../specs/lucy-20261128-true-detail-query-no-groupby-padding-spec.md)
- 差评：[docs/reviews/2026-11-28-req0124-0125-spec-gap-evaluation.md](../../reviews/2026-11-28-req0124-0125-spec-gap-evaluation.md)
- 修订对象：[P1-89 Spec §2.4／D9／OQ-4](../../specs/lucy-20261125-source-write-api-honesty-spec.md)
- 证据：[QDS r3-retry](../../qa/uat/suites/query-detail-stress/runs/2026-11-28-cursor-qds-r3-retry-fail.md)
