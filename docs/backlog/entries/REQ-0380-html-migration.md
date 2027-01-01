# REQ-0380 A2 已有 HTML 兼容性检查与迁移

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0380 |
| 类型 | 需求 · 中期储备 |
| 优先级 | P2（建议，不入既有核心分母） |
| 阶段 | S0｜无独立 Spec |
| 目标版本 | — |
| 授权边界 | 2026-12-31 确认随 [REQ-0373](REQ-0373-agent-app-hosting.md) 分批入池，仅记录任务与取舍。未排期、未确权，未授权开发、导航调整、UAT 或发布 |

## 来源与背景

- 任务　作者有历史看板，希望保留关键图表和联动，提前知道迁移代价。见 [LUS-005 US-02、14](../../stories/LUS-005-agent-app-hosting.md#stories)。
- 证据　委托人确认的跨版本任务。[阶段 0 走查](../../design/design-2026-12-30-agent-app-hosting-decisions.md#walkthrough)只提供文件结构线索。尚无本项独立用户复演、使用规模或运行证据。
- 决定　依赖 A1。作者确认的必留动作无法保留时停止迁移。达到[候选窗口条件](../../roadmap/lucy-20261230-agent-app-hosting-roadmap.md#windows)后复核用户证据，再决定是否独立开 Spec。

## 任务与依据

只负责迁移判断与转换。复用 A1 托管。内嵌原样准入须另行裁定。沿用[愿景 §1、§5、§6](../../governance/vision.md)、[架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md)及 [ADJ-034](../../governance/arch-decisions.md)。既有纯 MCP 与本地成果继续可用，关联能力不自动授予访问权。

## 验收概要

- 正例　按原样候选、需转换、拒绝原件列出差异，Agent 协助另建合规分离模板，对照作者确认的必留动作。
- 反例与恢复　J18 整包拒绝。单区域重建成功独立计数，不追认原包。直接读库的 X01 保留本地。
- [复演 R9、R12、R16～19](../../stories/LUS-005-agent-app-hosting.md#replay) · [需求池](../README.md)
