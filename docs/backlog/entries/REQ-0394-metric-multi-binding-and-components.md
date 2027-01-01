# REQ-0394：指标多绑定与组件指标（占位）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0394` |
| 类型 | `概念`（占位） |
| 优先级 | `P1`（不入既有核心分母） |
| 阶段 | `S0` |
| 目标版本 | —（0.48.x 及以后评估） · [2027-01-02 规划](../README.md#plan-046-0102) |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。仅占位与规划，未授权 Spec 终稿、开发或验收 |

## 来源与背景

- 任务：2027-01-01 指标模块评审（会话产物 `metric-module-review.md`）。当前 `binding` 为单对象，只能绑定一个连接与一个来源。
- 证据：源码已读（`webui/shared/metric-schema.ts`、`webui/server/metric-checks.ts`）。无现场复现，证据等级为源码推断。
- 决定：`待证`。先收集真实多表指标样本，再决定是否转 Spec。

## 任务与依据

- 场景 A 路由型：同一指标按渠道或区域落在不同表，按条件选择绑定。
- 场景 B 组合型：比率或派生指标的分子分母分属不同来源，通过 `components` 引用其他指标，各自单绑定。
- 场景 C 并集型（分月分表求和）**不在指标层做**，归语义层视图，并与 REST 范围“不含跨源联邦”一致。
- 依据：语义层是唯一可执行定义，指标层只引用（见评审报告第 10 节）。Databricks Metric Views 与 dbt MetricFlow 均采用“基础度量组合派生度量”。
- 用户画像：新 Spec 须按 [`user-personas.md`](../../governance/user-personas.md) 判定。

## 期望方向（非实现承诺）

- Schema v1.1 增加 `bindings[]`（最多 5 项）与 `components[]`。`binding` 保留为首项别名，v1.0 文件照常读写，须含回滚验收。
- 权限逐绑定判定。无权的绑定不泄露源名，只给 `hiddenBindings` 计数。比率与组合型缺任何一个组件可读，整体 `queryAllowed:false`，不返回近似口径。
- 健康检查逐绑定，单个断链不使整指标失效。
- 单绑定指标响应字段不变，多绑定响应体积有上限。

## 非目标与边界

- 不做跨源联邦与并集求和，不新增查询引擎，不改 ACL 与行策略。
- 不新增页面、菜单或页内 Tab（若指标表单需新增，须另行取得 IA 变更确认）。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- [指标能力路线图](../../roadmap/lucy-20270101-metric-capability-roadmap.md) · 前置缺陷 [REQ-0375](REQ-0375-metric-discovery-match-and-failure-hints.md) · 核心并行项 [REQ-0207](REQ-0207-domestic-dashboard-api-data-assessment.md)
- 配对 Spec / Plan：待立项
