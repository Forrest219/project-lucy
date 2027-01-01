# REQ-0373 从 Agent 生成的 HTML 到企业内可持续使用的数据应用

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0373 |
| 类型 | 概念 · 应用托管跨版本规划 |
| 优先级 | P1（建议，优先级待定，不入既有核心分母） |
| 阶段 | S0｜无独立 Spec |
| 目标版本 | — |
| 授权边界 | 2026-12-31 委托人确认六域十二项、候选版本、A1 合同及分批入池。母项保持 S0，纳入 Demo MVP，授权 A1 与 B1-a 的 S1 文档及 B1-b 独立入池，未排期，未授权开发、导航、UAT 或发布。2027-01-01 授权原 M0 第一轮及 Lite 两波可行性验证与文档修订。完整 M0 第二轮与正式开发未授权 。本次确认静态 A1 先行及 A3 独立入池 |

## 2027-01-01 · 四项补证再审

- 任务　关掉 Agent 后本人可复访，再按人分享。
- 证据　[四项补证复审](../../reviews/2027-01-01-req0373-static-s2-recheck.md)。固定种子只能证明示例，真实逐日完成清单与恢复依据仍缺。
- 决定　S0，保留两段交付，未排期。仅批准可行性验证与文档，未授权开发。产品 UAT 为 NOT RUN。

## 2027-01-01 · 静态 S2 复审

- 任务　让作者独立复访，同一快照再经批准给同事阅读。
- 证据　[独立评审与实测](../../reviews/2027-01-01-req0373-static-s2-gate.md)。两项六问通过设计评审。仅制作误申用途、同色文字不可读与旧备份复活的反例均保留。
- 决定　S0，M1、M2 均未启动。只展示静态样例，保留当前分工与候选窗口。 未获开发授权，产品 UAT 仍为 NOT RUN。

## 2027-01-01 · 范围裁定时记录（ADJ-035）

- 任务　先让作者复访，再让指定同事阅读。
- 证据　[范围复核](../../reviews/2027-01-01-req0373-static-scope-review.md)记录静态样本、合成身份的适用边界及未决项。下文 M0 与 Lite 保留当轮记录。
- 决定　母项保持 S0。原六域十二项增加 A3，B1 仍按两份需求治理。A1 和 B1-a 的静态合同独立验收。 [REQ-0399 A3](REQ-0399-interactive-snapshot-reports.md) 仅登记 S0。未批准开发。

## M0 第一轮记录（2027-01-01）

- 任务　核对销售晨会 Demo 的整体可行性。
- 证据　[第一轮评审](../../reviews/2027-01-01-req0373-demo-m0-round1-review.md)。复用示例库完成真实 MCP 查询，完整业务批次及作者、读者签认仍缺。单域名绘图对照未取得按时卸载证据。
- 决定　M0 未通过，母项保持 S0，M1、M2 未启动。

## 来源与背景

### 2027-01-01 · Demo MVP Lite（范围裁定前）

- 任务　先让分析师交付一份普通 HTML 销售报告，再由指定同事独立阅读，转发无效、撤回停显。
- 证据　[Lite 准入评审](../../reviews/2027-01-01-req0373-demo-lite-s2-readiness.md)。示例问数、无脚本展示和合成授权联验可复现。仍缺真实创作与托管闭环。
- 决定　母项保留 S0。按 Demo 1 本人复访、Demo 2 逐人交付推进，未批准排期。 [轻量演示清单](../../roadmap/lucy-20261231-app-hosting-demo-mvp-checklist.md#lite)仅记录阶段性证据，完整 M0 首败与产品 UAT 的 NOT RUN 均保留。

### 原始任务与完整范围

- 任务　委托人提出让用户把自己的 Agent 基于 Lucy 数据生成的 HTML 在线托管。分析师要能交付、修订和撤回，业务负责人关掉 Agent 后仍能从同一链接判断哪些数字可用于晨会。见 [LUS-005 步骤 1～6](../../stories/LUS-005-agent-app-hosting.md#journey)。
- 证据　[BI 中心原任务](REQ-0304-agent-workspace-and-dashboard-hosting.md)反映本机看板难以分享、手工更新、离开平台后难管理。[现有合同](../../specs/lucy-20261222-agent-workspace-and-dashboard-hosting-spec.md) SC-23 明确拒绝原始 HTML。阶段 0 [首轮静态走查](../../design/design-2026-12-30-agent-app-hosting-decisions.md#walkthrough)覆盖 8 份成果。2 份原样候选、3 份需转换、3 份首期拒绝原件。8 份均缺少直接放行的依据。仍缺经许可的 Lucy 交互成果与真实复演，未测用户覆盖率或性能。
- 决定　继续设计对齐，按 [ADJ-019～032、034](../../governance/arch-decisions.md) 规划交互式 HTML 快照托管。以 [J18 完整经营台](../../stories/LUS-005-agent-app-hosting.md#complex)为复杂场景验收参照，首期拒绝整包。A3 另行确认晨会必留动作，再评估单个只读任务能否用 Lucy 受控快照重建。重建成果独立核准，不能据此判定原件兼容。[验证与停止条件](../../stories/LUS-005-agent-app-hosting.md#evidence)。

## 任务与依据

[LUS-005 步骤 1～3](../../stories/LUS-005-agent-app-hosting.md#journey) 让分析师省去手动部署与反复传文件，步骤 4～6 让业务负责人避免把筛选动作、任务成功或旧结论误读为数据已齐。消费侧 Agent 创作，查看人独立登录，治理方核准分发，运维方保障恢复。遵守[愿景](../../governance/vision.md) §1、§5、§6 与[产品架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md) AR-01～06。纯 MCP 问数不依赖新服务或管理账号。见[正反复演](../../stories/LUS-005-agent-app-hosting.md#replay)。

## 当前交付顺序

[ADJ-034、035、036](../../governance/arch-decisions.md) 调整 ADJ-032 的首项范围。先验证作者关闭 Agent 后能独立复访的 [A1](REQ-0393-html-snapshot-hosting-mvp.md)（已完成 M1 S5 收口）。再分别验证同事能否查看（[B1-a](REQ-0398-named-sharing.md)）和链接能否持续维护（[C1](REQ-0379-report-revisions.md)）。A2、A3、B2、C2、D1、D2 及[受控导出 PDF（REQ-0397）](REQ-0397-hosted-report-pdf-export.md)分批入池（均为 S0 储备），E1～F2 保留方向。依赖、候选窗口与停止条件由[路线图](../../roadmap/lucy-20261230-agent-app-hosting-roadmap.md#windows)维护，母项不重复计入交付。

## Demo MVP 里程碑

以[LUS-005 销售晨会](../../stories/LUS-005-agent-app-hosting.md#demo)串联 [A1](REQ-0393-html-snapshot-hosting-mvp.md) 与 [B1-a](REQ-0398-named-sharing.md)，只验一份静态双期报告的创作、复访、实名交付和撤回。按[综合清单](../../roadmap/lucy-20261231-app-hosting-demo-mvp-checklist.md)依次判定 M0 技术可行、M1 作者可用、M2 同事可用，M0 第一轮未通过，M1、M2 为 NOT RUN。[B1-b](REQ-0387-enterprise-sharing-governance.md) 独立登记 S0，和 C1 一并后置，不改变候选窗口。母项仍为 S0，子项分别终审、授权与验收，里程碑不单独计入交付。

## 跨版本产品边界（按切片分别核准）

- 预检分别说明原件处理方式与发布资格。须核实来源、每位收件人接收整份内容的许可、执行隔离和当前授权。未通过时说明原因，保留本地成果和原有问数路径。
- A1 新建普通 HTML，无脚本、无外部资源。A2 评估已有文件迁移。A3 另评 ECharts、地图、受控 JavaScript、固定快照筛选及联动，禁止自行外联与直调 Lucy 查询。
- 以模板与受控快照分离为主，已有文件优先[转换并复核模板](../../design/design-2026-12-30-agent-app-hosting-decisions.md#provenance)。内嵌快照仅在整份成果可核验时核准。P04-3 仅接受可核验、获准分发的 Lucy 来源业务数据。外部、混合和不明来源不发布，保留外部成果未来扩展空间。
- 同一模板可分别绑定各区快照与名单。每次改版重判，纯展示免审保留为后续方向，B1、C1 共享修订仍须逐次显式核准。更新须另行授权，沿用[跨阶段数据交付约定](../../design/design-2026-12-30-agent-app-hosting-decisions.md#delivery)。
- 撤权生效时立即阻止受影响的新交付。查看人失权与来源失权分别处理。已打开页面通知、复核与到期停显，弱网不延长授权，恢复前重验。

按[共用托管能力](../../design/design-2026-12-30-agent-app-hosting-decisions.md#shared)与 [Live Report](../../design/design-agent-live-report.md) 和 0304 对齐版本、授权、查看身份、快照、调度、撤权及审计。加工空间和声明式看板仍由 [REQ-0304](REQ-0304-agent-workspace-and-dashboard-hosting.md) 持有。沿用 [ADJ-006～014](../../governance/arch-decisions.md) 原适用域，不降低现有入口安全要求。无匿名外链、业务库写回或通用代码部署承诺。

[常青需求池](../README.md) · [用户故事](../../stories/LUS-005-agent-app-hosting.md) · [跨版本路线图](../../roadmap/lucy-20261230-agent-app-hosting-roadmap.md) · [产品与架构决策记录](../../design/design-2026-12-30-agent-app-hosting-decisions.md)
