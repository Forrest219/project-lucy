# REQ-0373 从 Agent 生成的 HTML 到企业内可持续使用的数据应用

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0373 |
| 类型 | 概念 · 应用托管跨版本规划 |
| 优先级 | P1（建议，优先级待定，不入既有核心分母） |
| 阶段 | S0｜无独立 Spec |
| 目标版本 | — |
| 授权边界 | 2026-12-30 委托人分两轮确认产品边界、架构方向与迭代顺序。仅文档，未排期，不拆功能 Spec，未授权开发、导航变更、UAT 或发布 |

## 来源与背景

- 任务　委托人提出让用户把自己的 Agent 基于 Lucy 数据生成的 HTML 在线托管。分析师要能交付、修订和撤回，业务负责人关掉 Agent 后仍能从同一链接判断哪些数字可用于晨会。见 [LUS-005 步骤 1～6](../../stories/LUS-005-agent-app-hosting.md#journey)。
- 证据　[BI 中心原任务](REQ-0304-agent-workspace-and-dashboard-hosting.md)反映本机看板难以分享、手工更新、离开平台后难管理。[现有合同](../../specs/lucy-20261222-agent-workspace-and-dashboard-hosting-spec.md) SC-23 明确拒绝原始 HTML。尚无代表性文件样本、用户覆盖率或性能实测。以同一张城市联动图对照原件、预览和托管后的表现。若核心交互丢失，就不能认定已经解决原任务。
- 决定　继续设计对齐，按 [ADJ-019～024](../../governance/arch-decisions.md) 规划交互式 HTML 快照托管。验证兼容性、整份核准与已打开页面的撤权，使用价值和运行可行性待证。[验证与停止条件](../../stories/LUS-005-agent-app-hosting.md#evidence)。

## 任务与依据

[LUS-005 步骤 1～3](../../stories/LUS-005-agent-app-hosting.md#journey) 让分析师省去手动部署与反复传文件，步骤 4～6 让业务负责人避免把筛选动作、任务成功或旧结论误读为数据已齐。消费侧 Agent 创作，查看人独立登录，治理方核准分发，运维方保障恢复。遵守[愿景](../../governance/vision.md) §1、§5、§6 与[产品架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md) AR-01～06。纯 MCP 问数不依赖新服务或管理账号。见[正反复演](../../stories/LUS-005-agent-app-hosting.md#replay)。

## 已确认的产品边界

- 首期支持新生成和已有 HTML、内置 ECharts 和隔离的自定义 JavaScript。本地筛选、缩放、联动和模拟只使用固定快照，禁止自行外联与直调 Lucy 查询。
- 允许整份核准的内嵌快照，优先模板与快照分离。P04-3 仅接受可核验、获准分发的 Lucy 来源业务数据。外部、混合和不明来源不发布，保留外部成果未来扩展空间。
- 权限生效时立即阻止受影响的新交付。查看人失权与来源失权分别处理。已打开页面通知、复核与到期停显，恢复前重验。数据自动更新及动态请求分期评估。

固定入口、快照、数据更新和可撤回分发沿用 [Live Report](../../design/design-agent-live-report.md) 的设计依据。加工空间和声明式看板仍由 [REQ-0304](REQ-0304-agent-workspace-and-dashboard-hosting.md) 持有。沿用 [ADJ-006～014](../../governance/arch-decisions.md) 原适用域，不降低现有入口安全要求。无匿名外链、业务库写回或通用代码部署承诺。

[常青需求池](../README.md) · [用户故事](../../stories/LUS-005-agent-app-hosting.md) · [跨版本路线图](../../roadmap/lucy-20261230-agent-app-hosting-roadmap.md) · [两轮决策记录](../../design/design-2026-12-30-agent-app-hosting-decisions.md)
