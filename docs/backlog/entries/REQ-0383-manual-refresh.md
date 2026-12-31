# REQ-0383 D1 固定模板一键重新取数

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0383 |
| 类型 | 需求 · 中期储备 |
| 优先级 | P2（建议，不入既有核心分母） |
| 阶段 | S0｜无独立 Spec |
| 目标版本 | — |
| 授权边界 | 2026-12-31 确认随 [REQ-0373](REQ-0373-agent-app-hosting.md) 分批入池，仅记录任务与取舍。未排期、未确权，未授权开发、导航调整、UAT 或发布 |

## 来源与背景

- 任务　分析师想沿用模板手动更新昨天的数据，避免重复生成 HTML。见 [LUS-005 US-05、07、12、22](../../stories/LUS-005-agent-app-hosting.md#stories)。
- 证据　委托人确认的跨版本任务。[阶段 0 走查](../../design/design-2026-12-30-agent-app-hosting-decisions.md#walkthrough)只提供文件结构线索。尚无本项独立用户复演、使用规模或运行证据。
- 决定　依赖 A1、C1。无法稳定复现口径或缺少重复更新需求时维持固定快照。达到[候选窗口条件](../../roadmap/lucy-20261230-agent-app-hosting-roadmap.md#windows)后复核用户证据，再决定是否独立开 Spec。

## 任务与依据

持有查询绑定和手动触发。复用 C1 切换，共享版本沿用 B1-a 分发核准，不授予定时执行权。沿用[愿景 §1、§5、§6](../../governance/vision.md)、[架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md)及 [ADJ-034](../../governance/arch-decisions.md)。既有纯 MCP 与本地成果继续可用，关联能力不自动授予访问权。

## 验收概要

- 正例　一次授权操作重算绑定查询，核对模块水位，完整快照原子替换，结论仍标原撰写时间。
- 反例与恢复　退货批次迟到时拒绝半新半旧，仍有权才可标旧查看，补齐后重试。
- [复演 R4、R15、R20、R24](../../stories/LUS-005-agent-app-hosting.md#replay) · [需求池](../README.md)
