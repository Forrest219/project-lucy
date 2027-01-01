# REQ-0385 · 受治理原始明细单次查询

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文 |
| 稳定 ID | REQ-0385 |
| 类型 | 需求 |
| 优先级 | P1，下一独立交付候选，尚未挂车 |
| 目标版本 | —（0.48.0 候选） · [2027-01-02 规划](../README.md#plan-046-0102) |
| 阶段 | S1 |
| 授权边界 | 2026-12-31 委托人批准按用户结果拆分和调整 0.46.0 范围。仅修订文档及三台账，未授权开发、运行验证、发布或交付。 |

## 任务与决定

- 任务　财务核查一组异常订单时，需要两笔投影相同的原始行仍可区分。可控范围内核查不应要求来源能做稳定分页。
- 证据　[既有双端对照](../../qa/uat/suites/integration-mcp-capacity/runs/2026-12-02-codex-imc-client-pressure.md)。已有 [REQ-0267](REQ-0267-mysql-detail-duplicate-preservation.md) 提供两列与五列均为 12 行的原行反例。真实局部核查需求频率待证。
- 决定　继续设计。合法单次查询不丢行，粒度不可证时停止，截断不得视作全量。若局部核查本身无用，重新评估独立交付。

## 独立边界

不提供明细分页或取全保证，不要求 F6。保留授权范围、撤权、逐次审计、资源限制及合法纯 MCP。各自取得独立复审、开发授权及本项验收证据。功能收口不承诺上线。

[LUS-003](../../stories/LUS-003-programmatic-data-consumption.md) · [交付路线图](../../roadmap/lucy-20261229-rest-semantic-api-roadmap.md) · [需求台拆分裁定](../README.md#req0198-split) · [Spec](../../specs/lucy-20261231-rest-semantic-detail-spec.md) · [Plan](../../plans/lucy-20261231-rest-semantic-detail-plan.md) · [UAT](../../qa/uat/suites/rest-semantic-detail/suite.md)

同一故事下的交付顺序为 [REQ-0198 受治理语义指标 API](../../specs/lucy-20261206-governed-semantic-data-api-spec.md) · [REQ-0385 受治理原始明细单次查询](../../specs/lucy-20261231-rest-semantic-detail-spec.md) · [REQ-0386 受控明细分页与批量对账](../../specs/lucy-20261231-rest-semantic-paging-spec.md)。

历史来源为 [REQ-0198](REQ-0198-governed-semantic-data-api.md) 原 Phase 1，2026-12-31 批准独立拆出。原项确权不转移。
