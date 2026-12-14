# REQ-0256：分区明细配置作者的 0.42 兼容维护

| 字段 | 内容 |
|---|---|
| 稳定 ID | REQ-0256 |
| 类型 | 修复与兼容维护 |
| 优先级 / 目标版本 | P0（0.42发布前修复与准备） / v0.42.0 |
| 阶段 | 现值以配对Spec阶段为准 |
| 核心分母 | 本批不追加入0.40五道闸核心分母；承接0.42必需发布checklist |
| 授权 | 委托人2026-12-12授权三线优化计划及多Agent并行推进；当前实施由本会话Codex复核Spec后启动，统一镜像升级和运行复测后置 |

维护四作者、静态/物理契约校验、Wiki/Eval及17来源审阅；不搬入完整未来kit，不代业务确认或写客户配置。

证据基线为5b6d0237及[三层分析](../../reviews/2026-12-12-v042-failure-causes-and-actions.md)。不覆盖旧FAIL，不批准发布例外。配对合同、工程阶段和测试台分列；本轮代码/静态检查不能代替后续真实MCP验收。

- [Spec](../../specs/lucy-20261212-partition-detail-authoring-compatibility-spec.md) · [配对Plan](../../plans/lucy-20261212-partition-detail-authoring-compatibility-plan.md)
- [三线总Plan](../../plans/lucy-20261212-partition-detail-three-track-remediation-plan.md)
- [Hive套件](../../qa/uat/suites/hive-partition-upgrade/suite.md) · [0.42发布checklist](../../releases/v0.42.0-hezhou-regression-checklist.md)
