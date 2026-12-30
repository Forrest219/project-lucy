# REQ-0373 从 Agent 生成的 HTML 到企业内可持续使用的数据应用

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0373 |
| 类型 | 概念 · 应用托管跨版本规划 |
| 优先级 | P1（建议，优先级待定，不入既有核心分母） |
| 阶段 | S0｜无独立 Spec |
| 目标版本 | — |
| 授权边界 | 2026-12-30 委托人分两轮确认产品边界、架构方向与迭代顺序，批准 PR #336 路径 A 及阶段 0 首轮走查后的蓝图修订。仅文档，未排期，不拆功能 Spec，未授权开发、导航变更、UAT 或发布 |

## 来源与背景

- 任务　委托人提出让用户把自己的 Agent 基于 Lucy 数据生成的 HTML 在线托管。分析师要能交付、修订和撤回，业务负责人关掉 Agent 后仍能从同一链接判断哪些数字可用于晨会。见 [LUS-005 步骤 1～6](../../stories/LUS-005-agent-app-hosting.md#journey)。
- 证据　[BI 中心原任务](REQ-0304-agent-workspace-and-dashboard-hosting.md)反映本机看板难以分享、手工更新、离开平台后难管理。[现有合同](../../specs/lucy-20261222-agent-workspace-and-dashboard-hosting-spec.md) SC-23 明确拒绝原始 HTML。阶段 0 [首轮静态走查](../../design/design-2026-12-30-agent-app-hosting-decisions.md#walkthrough)覆盖 8 份成果。2 份原样候选、3 份需转换、3 份首期拒绝原件。8 份均缺少直接放行的依据。仍缺经许可的 Lucy 交互成果与真实复演，未测用户覆盖率或性能。
- 决定　继续设计对齐，按 [ADJ-019～031](../../governance/arch-decisions.md) 规划交互式 HTML 快照托管。以 [J18 完整经营台](../../stories/LUS-005-agent-app-hosting.md#complex)为复杂场景验收参照，首期拒绝整包。优先确认晨会必留动作，再评估单个只读任务能否用 Lucy 受控快照重建。重建成果独立核准，不能据此判定原件兼容。[验证与停止条件](../../stories/LUS-005-agent-app-hosting.md#evidence)。

## 任务与依据

[LUS-005 步骤 1～3](../../stories/LUS-005-agent-app-hosting.md#journey) 让分析师省去手动部署与反复传文件，步骤 4～6 让业务负责人避免把筛选动作、任务成功或旧结论误读为数据已齐。消费侧 Agent 创作，查看人独立登录，治理方核准分发，运维方保障恢复。遵守[愿景](../../governance/vision.md) §1、§5、§6 与[产品架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md) AR-01～06。纯 MCP 问数不依赖新服务或管理账号。见[正反复演](../../stories/LUS-005-agent-app-hosting.md#replay)。

## 已确认的产品边界

- 预检分别说明原件处理方式与发布资格。须核实来源、每位收件人接收整份内容的许可、执行隔离和当前授权。未通过时说明原因，保留本地成果和原有问数路径。
- 首期支持新生成和已有 HTML、内置 ECharts 和隔离的自定义 JavaScript。本地筛选、缩放、联动和模拟只使用固定快照，禁止自行外联与直调 Lucy 查询。
- 以模板与受控快照分离为主，已有文件优先[转换并复核模板](../../design/design-2026-12-30-agent-app-hosting-decisions.md#provenance)。内嵌快照仅在整份成果可核验时核准。P04-3 仅接受可核验、获准分发的 Lucy 来源业务数据。外部、混合和不明来源不发布，保留外部成果未来扩展空间。
- 同一模板可分别绑定各区快照与名单。每次改版重判，可核实的纯展示变更在有效预授权内可自动通过。更新须另行授权，沿用[跨阶段数据交付约定](../../design/design-2026-12-30-agent-app-hosting-decisions.md#delivery)。
- 撤权生效时立即阻止受影响的新交付。查看人失权与来源失权分别处理。已打开页面通知、复核与到期停显，弱网不延长授权，恢复前重验。

按[共用托管能力](../../design/design-2026-12-30-agent-app-hosting-decisions.md#shared)与 [Live Report](../../design/design-agent-live-report.md) 和 0304 对齐版本、授权、查看身份、快照、调度、撤权及审计。加工空间和声明式看板仍由 [REQ-0304](REQ-0304-agent-workspace-and-dashboard-hosting.md) 持有。沿用 [ADJ-006～014](../../governance/arch-decisions.md) 原适用域，不降低现有入口安全要求。无匿名外链、业务库写回或通用代码部署承诺。

[常青需求池](../README.md) · [用户故事](../../stories/LUS-005-agent-app-hosting.md) · [跨版本路线图](../../roadmap/lucy-20261230-agent-app-hosting-roadmap.md) · [产品与架构决策记录](../../design/design-2026-12-30-agent-app-hosting-decisions.md)
