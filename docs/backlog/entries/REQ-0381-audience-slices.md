# REQ-0381 B2 同一模板按受众分别分发

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0381 |
| 类型 | 需求 · 中期储备 |
| 优先级 | P2（建议，不入既有核心分母） |
| 阶段 | S0｜无独立 Spec |
| 目标版本 | — |
| 授权边界 | 2026-12-31 确认随 [REQ-0373](REQ-0373-agent-app-hosting.md) 分批入池，仅记录任务与取舍。未排期、未确权，未授权开发、导航调整、UAT 或发布 |

## 来源与背景

- 任务　区域负责人共用一套版式，只应收到本区域的业务数据。见 [LUS-005 US-10～11](../../stories/LUS-005-agent-app-hosting.md#stories)。
- 证据　委托人确认的跨版本任务。[阶段 0 走查](../../design/design-2026-12-30-agent-app-hosting-decisions.md#walkthrough)只提供文件结构线索。尚无本项独立用户复演、使用规模或运行证据。
- 决定　依赖 B1-a。证明不了分区完整性时保留单份独立分发。达到[候选窗口条件](../../roadmap/lucy-20261230-agent-app-hosting-roadmap.md#windows)后复核用户证据，再决定是否独立开 Spec。

## 任务与依据

按区域重验完整内容与血缘，复用 B1-a 身份、审批和撤权，不靠页面筛选分权。沿用[愿景 §1、§5、§6](../../governance/vision.md)、[架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md)及 [ADJ-034](../../governance/arch-decisions.md)。既有纯 MCP 与本地成果继续可用，关联能力不自动授予访问权。

## 验收概要

- 正例　同一模板分别绑定华东和华南的裁剪快照与独立核准名单。
- 反例与恢复　切换或撤回华东不影响合法华南。即使默认隐藏，含他区明细的快照也不能交付。
- [复演 R10、R14、R18](../../stories/LUS-005-agent-app-hosting.md#replay) · [需求池](../README.md)
