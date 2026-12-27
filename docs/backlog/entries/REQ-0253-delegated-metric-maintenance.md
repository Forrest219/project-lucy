# REQ-0253 指标日常维护职责分授与受控状态变更

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文，不是功能 Spec |
| 稳定 ID | `REQ-0253` |
| 类型 | 需求 |
| 优先级 | P0（MCP 四类核心用户支撑批次；文档优化） |
| 阶段 | S5｜v0.3 功能合同已收口。[验收记录](../../qa/uat/suites/delegated-metric-maintenance/runs/2026-12-27-delegated/report.md) |
| 目标版本 | v0.45.0（计划标签） |
| 关联制品 | [Spec](../../specs/lucy-20261212-delegated-metric-maintenance-spec.md) v0.3 · [Plan](../../plans/lucy-20261212-delegated-metric-maintenance-plan.md) v0.3 · [独立终审](../../reviews/2026-12-25-req0253-s2-independent-review.md) |
| 授权边界 | 2026-12-25 开发授权，2026-12-27 获准隔离验收及功能收口。保留 [Wave-3](../../reviews/2026-12-25-v045-batch2-s3-wave3-uat-evidence.md) |
| 测试台 | [套件](../../qa/uat/suites/delegated-metric-maintenance/suite.md) · [PASS](../../qa/uat/suites/delegated-metric-maintenance/runs/2026-12-27-delegated/report.md) |

## 来源与背景

承接 [总纲](../../design/design-2026-12-11-mcp-capability-architecture-spec.md) 的四核心用户场景及已批准职责分工。功能边界与 Before／After 见配对 Spec；不重开已收口基线，不把已实现的0.42能力移回未开发状态。

## 期望方向

让数据部门Ops在获授域／对象内完成指标普通维护与导入，状态变更逐项授予；所有者仍负责账户及高危发权。0.42指标基础实现和现有授权保持，本条仅定义0.45后继权限增量。

## 非目标与边界

不改当前运行配置、Token、导航或测试结论；不开放裸 SQL、无范围授权、多副本高可用或自动回滚。计划标签不表示开发授权或上线通过。

## 关联

- [常青需求池](../README.md)
- [REQ-0251 职责分授](REQ-0251-ops-duty-separation-and-mcp-alignment.md)
