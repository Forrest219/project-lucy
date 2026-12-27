# REQ-0176 配置助手 C1b：语义发布 MCP

| 元数据 | 内容 |
|---|---|
| 稳定 ID | `REQ-0176` |
| 类型 | 需求 |
| 优先级 | P1（建议，不入既有核心分母） |
| 阶段 | **S5**（终稿已确权 v0.3；2026-12-25 Batch 3 独立对抗评审通过，报告见 `docs/reviews/2026-12-25-req0176-s2-independent-review.md`） |
| 目标版本 | `v0.45.0` |
| 授权边界 | 2026-12-27 委托人批准整体开发、隔离验收及集成，以 S5 为目标。开发授权已获得，[§3 开发前置复核通过](../../reviews/2026-12-27-req0176-publish-service-review.md)，双名发布已集成。导航、客户环境和发布不在本次范围 |

## 来源与目标

经 MCP 做语义批量发布／索引；整批阻断；D8 批次交接。

## 期望结果

获授权的助手通过 `gov_semantic_publish`（兼容 `ops_semantic_publish`）预演和提交已交接批次。两个名称共用授权、幂等记录与批次状态，发布及索引结果可查回。

## 关联

- [REQ-0182](REQ-0182-ops-full-config-assistant-mcp.md)
- [Spec](../../specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md) · [Plan](../../plans/lucy-20261203-ops-config-assistant-semantic-publish-plan.md)
- [UAT](../../qa/uat/suites/ops-config-assistant-semantic-publish/suite.md)

## 2026-12-12 套件优化

按委托人批准纳入[MCP P0／P1套件优化](../../reviews/2026-12-12-mcp-p0-p1-spec-suite-optimization.md)，本次仅修订Spec／Plan并标记v0.45.0计划；Spec头部仍为S0，终稿与运行开发授权不由本次文档授权代替，未执行UAT。原历史记录只说明当时范围。
