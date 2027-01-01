# REQ-0382 C2 数字反馈与应用交接

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0382 |
| 类型 | 需求 · 中期储备 |
| 优先级 | P2（建议，不入既有核心分母） |
| 阶段 | S0｜无独立 Spec |
| 目标版本 | — |
| 授权边界 | 2026-12-31 确认随 [REQ-0373](REQ-0373-agent-app-hosting.md) 分批入池，仅记录任务与取舍。未排期、未确权，未授权开发、导航调整、UAT 或发布 |

## 来源与背景

- 任务　负责人对上周看到的数字有疑问，原作者已离职。见 [LUS-005 US-08、12～15](../../stories/LUS-005-agent-app-hosting.md#stories)。
- 证据　委托人确认的跨版本任务。[阶段 0 走查](../../design/design-2026-12-30-agent-app-hosting-decisions.md#walkthrough)只提供文件结构线索。尚无本项独立用户复演、使用规模或运行证据。
- 决定　依赖 B1-a、C1。缺少合法接手人或来源授权时保持停发。达到[候选窗口条件](../../roadmap/lucy-20261230-agent-app-hosting-roadmap.md#windows)后复核用户证据，再决定是否独立开 Spec。

## 任务与依据

负责单应用的反馈和责任变更。复用 C1 版本链、B1-a 访问裁决，批量治理留给 F2。沿用[愿景 §1、§5、§6](../../governance/vision.md)、[架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md)及 [ADJ-034](../../governance/arch-decisions.md)。既有纯 MCP 与本地成果继续可用，关联能力不自动授予访问权。

## 验收概要

- 正例　反馈绑定当时修订、快照和来源。接手人按现权定位并选择继续、暂停或归档。
- 反例与恢复　V3 生效后仍能定位 V2。无明细权限只见脱敏线索，交接不转移旧凭据。
- [复演 R6～7](../../stories/LUS-005-agent-app-hosting.md#replay) · [需求池](../README.md)
