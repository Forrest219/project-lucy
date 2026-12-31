# REQ-0394 B1-a 实名链接分享与撤回

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0394 |
| 类型 | 需求 · 近期候选 |
| 优先级 | P1（建议，不入既有核心分母） |
| 阶段 | S1｜[Spec](../../specs/lucy-20261231-named-sharing-spec.md) · [Plan](../../plans/lucy-20261231-named-sharing-plan.md) |
| 目标版本 | — |
| 授权边界 | 2026-12-31 委托人确认 B1-a 单独确权与验收，保持 S1，限文档和台账。未排期、未确权，未授权开发、导航调整、UAT 或发布。2027-01-01 授权原 M0 第一轮及 Lite 两波可行性验证与文档修订。完整 M0 第二轮与正式开发未授权 。本次确认静态 A1 先行及 A3 独立入池 |

## 2027-01-01 · 四项补证再审

- 任务　让指定同事阅读同一份，撤回后保留其他人的合法路径。
- 证据　[四项补证复审](../../reviews/2027-01-01-req0373-static-s2-recheck.md)。单进程可截断，独立名册、更正与全进程确认、恢复域外依据仍缺。
- 决定　B1-a v0.6 保持 S1，依赖静态 M1。仅批准可行性验证与文档，未授权开发。产品 UAT 为 NOT RUN。

## 2027-01-01 · 静态 S2 复审

- 任务　撤回 B 时同人另号不得继承，D 应继续阅读。
- 证据　[独立评审与实测](../../reviews/2027-01-01-req0373-static-s2-gate.md)。两项六问通过设计评审。仅制作误申用途、同色文字不可读与旧备份复活的反例均保留。
- 决定　v0.5 保留 S1。待批和有效按人员合并互斥。名册、整份策略、在途与恢复仍须补证。 未获开发授权，产品 UAT 仍为 NOT RUN。

## 2027-01-01 · 范围裁定时记录（ADJ-035）

- 任务　作者将同一份静态报告交给指定同事，撤回时保留其他获批者。
- 证据　[范围复核](../../reviews/2027-01-01-req0373-static-scope-review.md)记录静态样本、合成身份的适用边界及未决项。下文 M0 与 Lite 保留当轮记录。
- 决定　B1-a v0.4 在静态 M1 后独立实施。现场分享给 B，14 例、E1～E27 及 D 的回归照验。不依赖 A3。 [REQ-0395 A3](REQ-0395-interactive-snapshot-reports.md) 仅登记 S0。未批准开发。

## M0 第一轮记录（2027-01-01）

- 任务　核对销售晨会 Demo 的逐人交付边界。
- 证据　[第一轮评审](../../reviews/2027-01-01-req0373-demo-m0-round1-review.md)。已推演身份、首写及整份接收条件。名单外与只准杭州可分别判拒，缺真实三方映射、报告血缘和运行证据。
- 决定　保留 S1，整份接收未证实，暂不开通分享。

## 来源与背景

### 2027-01-01 · Demo MVP Lite（范围裁定前）

- 任务　只让独立获批的 B 阅读 A 的同一份固定报告，C 无权，撤回后 B 停显。
- 证据　[Lite 准入评审](../../reviews/2027-01-01-req0373-demo-lite-s2-readiness.md)。合成模型 64 项及重开 9 项符合预期。联验撤回后新增请求拒绝，在读页约 19.1 秒停显。缺真实名册和受控来源证明。
- 决定　S1 v0.3 保留独立审批、整份核验与在途阻断。实际分享关闭，开发仍须满足 M1 与独立授权。 [轻量演示清单](../../roadmap/lucy-20261231-app-hosting-demo-mvp-checklist.md#lite)仅记录阶段性证据，完整 M0 首败与产品 UAT 的 NOT RUN 均保留。

### 原始任务与完整范围

- 任务　分析师希望把固定链接交给销售负责人，后者无需安装 Agent 或取得管理权。见 [LUS-005 US-03、09～11](../../stories/LUS-005-agent-app-hosting.md#stories)。
- 证据　委托人确认的跨版本任务。[阶段 0 走查](../../design/design-2026-12-30-agent-app-hosting-decisions.md#walkthrough)只提供文件结构线索。尚无本项独立用户复演、使用规模或产品运行证据。
- 决定　依赖 [A1](REQ-0393-html-snapshot-hosting-mvp.md)。按[综合清单](../../roadmap/lucy-20261231-app-hosting-demo-mvp-checklist.md)提前设计 B1-a，逐人核准、同链接独立阅读与撤回。[B1-b 企业级分享治理](REQ-0387-enterprise-sharing-governance.md) 独立入池。本项出口仅 SC-01～14 与 E1～27。未核准只保留本人托管。 见[接收与审批合同](../../design/design-2027-01-01-app-hosting-core-contracts.md#acceptance)。

## 任务与依据

在单份数据范围内核对整份交付、名单上限和审批人。首次分发、扩名单、换内容及回退后再分享均须显式审批，缩权先执行。个人报告不得自动公开。沿用[愿景 §1、§5、§6](../../governance/vision.md)、[架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md)及 [ADJ-034](../../governance/arch-decisions.md)。既有纯 MCP 与本地成果继续可用，关联能力不自动授予访问权。

## 验收概要

- 正例　同事经本人登录及名单核验看到获批快照，作者能单独撤回一个人的访问。
- 反例与恢复　同一链接转发给名单外人员无效。撤回甲时乙仍可用，甲的新请求和已打开页面均按撤权合同停止。
- [复演 R2、R10、R11](../../stories/LUS-005-agent-app-hosting.md#replay) · [需求池](../README.md)

[测试套件](../../qa/uat/suites/req0394-named-sharing/suite.md)（NOT RUN） · [候选窗口](../../roadmap/lucy-20261230-agent-app-hosting-roadmap.md#windows) · [母项](REQ-0373-agent-app-hosting.md)
