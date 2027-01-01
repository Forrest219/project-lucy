# REQ-0384 D2 作者离线时定时更新

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0384 |
| 类型 | 需求 · 中期储备 |
| 优先级 | P2（建议，不入既有核心分母） |
| 阶段 | S0｜无独立 Spec |
| 目标版本 | — |
| 授权边界 | 2026-12-31 确认随 [REQ-0373](REQ-0373-agent-app-hosting.md) 分批入池，仅记录任务与取舍。未排期、未确权，未授权开发、导航调整、UAT 或发布 |

## 来源与背景

- 任务　作者关机后，业务负责人希望晨会前看到当日完整数据。见 [LUS-005 US-05、07、13、16～18](../../stories/LUS-005-agent-app-hosting.md#stories)。
- 证据　委托人确认的跨版本任务。[阶段 0 走查](../../design/design-2026-12-30-agent-app-hosting-decisions.md#walkthrough)只提供文件结构线索。尚无本项独立用户复演、使用规模或运行证据。
- 决定　依赖 D1。复访或自动更新价值未证实时保留 D1 手动入口。达到[候选窗口条件](../../roadmap/lucy-20261230-agent-app-hosting-roadmap.md#windows)后复核用户证据，再决定是否独立开 Spec。

## 任务与依据

负责运行身份、调度、配额和恢复。无人值守分发策略必须另行核准，禁止继承作者登录凭据。沿用[愿景 §1、§5、§6](../../governance/vision.md)、[架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md)及 [ADJ-034](../../governance/arch-decisions.md)。既有纯 MCP 与本地成果继续可用，关联能力不自动授予访问权。

## 验收概要

- 正例　在独立运行授权下按计划触发 D1，显示最近完整批次、过期与失败原因。
- 反例与恢复　运行身份失效停止执行及受影响分发，重试或重启不重复生效，任务成功不能替代业务水位。
- [复演 R4、R5、R7、R15、R20](../../stories/LUS-005-agent-app-hosting.md#replay) · [需求池](../README.md)
