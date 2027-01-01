# REQ-0379 C1 固定链接改版与历史回退

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0379 |
| 类型 | 需求 · 近期候选 |
| 优先级 | P1（建议，不入既有核心分母） |
| 阶段 | S0｜无独立 Spec |
| 目标版本 | — |
| 授权边界 | 2026-12-31 确认随 [REQ-0373](REQ-0373-agent-app-hosting.md) 分批入池，仅记录任务与取舍。未排期、未确权，未授权开发、导航调整、UAT 或发布 |

## 来源与背景

- 任务　作者需要修改指标或图表，又想让原书签继续可用。见 [LUS-005 US-04、12](../../stories/LUS-005-agent-app-hosting.md#stories)。
- 证据　委托人确认的跨版本任务。[阶段 0 走查](../../design/design-2026-12-30-agent-app-hosting-decisions.md#walkthrough)只提供文件结构线索。尚无本项独立用户复演、使用规模或运行证据。
- 决定　依赖 A1。若同一入口无法保证版本一致，维持 A1 新建独立链接。达到[候选窗口条件](../../roadmap/lucy-20261230-agent-app-hosting-roadmap.md#windows)后复核用户证据，再决定是否独立开 Spec。

## 任务与依据

个人改版可独立交付。已分享应用复用 B1-a 每次显式核准，拒绝沿用历史审批。仅换展示是否免审留待独立裁定。沿用[愿景 §1、§5、§6](../../governance/vision.md)、[架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md)及 [ADJ-034](../../governance/arch-decisions.md)。既有纯 MCP 与本地成果继续可用，关联能力不自动授予访问权。

## 验收概要

- 正例　预览差异并确认后在同一链接原子切换 V1 到 V2，回退生成重新核验的候选。
- 反例与恢复　新来源失效或两个候选并发时不混版。仍合法的 V1 可读，旧权限不得随回退恢复。
- [复演 R3、R13](../../stories/LUS-005-agent-app-hosting.md#replay) · [需求池](../README.md)
