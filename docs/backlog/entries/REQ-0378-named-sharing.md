# REQ-0378 B1-a 实名链接分享与撤回

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0378 |
| 类型 | 需求 · 近期候选 |
| 优先级 | P1（建议，不入既有核心分母） |
| 阶段 | S1｜[Spec](../../specs/lucy-20261231-named-sharing-spec.md) · [Plan](../../plans/lucy-20261231-named-sharing-plan.md) |
| 目标版本 | — |
| 授权边界 | 2026-12-31 委托人确认 B1-a 单独确权与验收，保持 S1，限文档和台账。未排期、未确权，未授权开发、导航调整、UAT 或发布。2027-01-01 仅追加 M0 第一轮低成本验证及记录，第二轮未授权 |

## M0 第一轮记录（2027-01-01）

- 任务　核对销售晨会 Demo 的逐人交付边界。
- 证据　[第一轮评审](../../reviews/2027-01-01-req0373-demo-m0-round1-review.md)。已推演身份、首写及整份接收条件。名单外与只准杭州可分别判拒，缺真实三方映射、报告血缘和运行证据。
- 决定　保留 S1，整份接收未证实，暂不开通分享。

## 来源与背景

- 任务　分析师希望把固定链接交给销售负责人，后者无需安装 Agent 或取得管理权。见 [LUS-005 US-03、09～11](../../stories/LUS-005-agent-app-hosting.md#stories)。
- 证据　委托人确认的跨版本任务。[阶段 0 走查](../../design/design-2026-12-30-agent-app-hosting-decisions.md#walkthrough)只提供文件结构线索。尚无本项独立用户复演、使用规模或运行证据。
- 决定　依赖 [A1](REQ-0374-html-snapshot-hosting-mvp.md)。按[综合清单](../../roadmap/lucy-20261231-app-hosting-demo-mvp-checklist.md)提前设计 B1-a，逐人核准、同链接独立阅读与撤回。[B1-b 企业级分享治理](REQ-0387-enterprise-sharing-governance.md) 独立入池。本项出口仅 SC-01～14 与 E1～27。未核准只保留本人托管。 见[接收与审批合同](../../design/design-2027-01-01-app-hosting-core-contracts.md#acceptance)。

## 任务与依据

在单份数据范围内核对整份交付、名单上限和审批人。首次分发、扩名单、换内容及回退后再分享均须显式审批，缩权先执行。个人报告不得自动公开。沿用[愿景 §1、§5、§6](../../governance/vision.md)、[架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md)及 [ADJ-034](../../governance/arch-decisions.md)。既有纯 MCP 与本地成果继续可用，关联能力不自动授予访问权。

## 验收概要

- 正例　同事经本人登录及名单核验看到获批快照，作者能单独撤回一个人的访问。
- 反例与恢复　同一链接转发给名单外人员无效。撤回甲时乙仍可用，甲的新请求和已打开页面均按撤权合同停止。
- [复演 R2、R10、R11](../../stories/LUS-005-agent-app-hosting.md#replay) · [需求池](../README.md)

[测试套件](../../qa/uat/suites/req0378-named-sharing/suite.md)（NOT RUN） · [候选窗口](../../roadmap/lucy-20261230-agent-app-hosting-roadmap.md#windows) · [母项](REQ-0373-agent-app-hosting.md)
