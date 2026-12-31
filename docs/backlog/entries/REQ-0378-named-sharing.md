# REQ-0378 B1 实名链接分享与撤回

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0378 |
| 类型 | 需求 · 近期候选 |
| 优先级 | P1（建议，不入既有核心分母） |
| 阶段 | S0｜无独立 Spec |
| 目标版本 | — |
| 授权边界 | 2026-12-31 确认随 [REQ-0373](REQ-0373-agent-app-hosting.md) 分批入池，仅记录任务与取舍。未排期、未确权，未授权开发、导航调整、UAT 或发布 |

## 来源与背景

- 任务　分析师希望把固定链接交给销售负责人，后者无需安装 Agent 或取得管理权。见 [LUS-005 US-03、09～11](../../stories/LUS-005-agent-app-hosting.md#stories)。
- 证据　委托人确认的跨版本任务。[阶段 0 走查](../../design/design-2026-12-30-agent-app-hosting-decisions.md#walkthrough)只提供文件结构线索。尚无本项独立用户复演、使用规模或运行证据。
- 决定　依赖 A1。未验证独立查看身份、名单审批与在读停显时，保留本人托管。达到[候选窗口条件](../../roadmap/lucy-20261230-agent-app-hosting-roadmap.md#windows)后复核用户证据，再决定是否独立开 Spec。

## 任务与依据

在单份数据范围内核对整份交付、名单上限和审批人。首次分发、扩名单、换内容及回退后再分享均须显式审批，缩权先执行。个人报告不得自动公开。沿用[愿景 §1、§5、§6](../../governance/vision.md)、[架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md)及 [ADJ-034](../../governance/arch-decisions.md)。既有纯 MCP 与本地成果继续可用，关联能力不自动授予访问权。

## 验收概要

- 正例　同事经本人登录及名单核验看到获批快照，作者能单独撤回一个人的访问。
- 反例与恢复　同一链接转发给名单外人员无效。撤回甲时乙仍可用，甲的新请求和已打开页面均按撤权合同停止。
- [复演 R2、R10、R11](../../stories/LUS-005-agent-app-hosting.md#replay) · [需求池](../README.md)
