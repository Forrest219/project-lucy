# REQ-0396：指标类型与粒度校验、REST 目录对齐（占位）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0396` |
| 类型 | `概念`（占位） |
| 优先级 | `P2` |
| 阶段 | `S0` |
| 目标版本 | 未定。候选 0.48，依赖 REQ-0198 Phase 1 收口 |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。仅占位与规划 |

## 来源与背景

- 任务：2027-01-01 评审结论。健康检查只验证“存在”，不验证类型与粒度，additive 指标绑到比率度量也显示健康。REST Semantic API 的目录尚未携带认证指标。
- 证据：源码已读（`webui/server/metric-checks.ts`）。无现场复现。
- 决定：`待证`。

## 期望方向（非实现承诺）

- 巡检增加度量类型、粒度与 `metric_type` 的一致性告警，仍为 warning，不阻断发布。
- 在 [REQ-0198](REQ-0198-governed-semantic-data-api.md) 收口后，评估让 REST 目录与查询按指标 ID 消费，权限与 MCP 同口径。

## 非目标与边界

- 不改变 REQ-0198 Phase 1 范围与唯一阻断项地位，不挤占其容量。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- [指标能力路线图](../../roadmap/lucy-20270101-metric-capability-roadmap.md)
- 配对 Spec / Plan：待立项
