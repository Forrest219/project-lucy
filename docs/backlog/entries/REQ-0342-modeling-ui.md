# REQ-0342 数据加工统一入口、产品详情与跨系统日志追踪

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文 · 需求 |
| 稳定 ID | REQ-0342 |
| 阶段 | S5 |
| 关联 | [Spec](../../specs/lucy-20261228-modeling-observation-spec.md) · [开发计划](../../plans/lucy-20261228-modeling-observation-plan.md) · [测试套件](../../qa/uat/suites/req0342-modeling-observation/suite.md) |
| 优先级 | 待评估，不入既有核心分母 |
| 目标版本 | — |
| 授权边界 | 2026-12-28 委托人独立确认新增「数据加工 → 数据产品、加工运行」。[联合终审](../../reviews/2026-12-28-req0342-spec011-joint-review.md)已通过，开发授权已获得，[隔离联合验收通过](../../qa/uat/suites/req0342-modeling-observation/runs/2026-12-28-followup/report.md) |

## 来源与背景

- 任务　2026-12-28 委托人确认联合部署的菜单，要求分别完善两仓规格与计划，使运维可定位刷新失败，治理人员可核对发布。
- 证据　已有[离线原型](../../design/req0342-modeling-ui.html)展示路径。主干未提供按任务尝试读日志的接口。尚无客户排障耗时样本，不能推断节省工时。若现有审计能在同权限下直接给出两次尝试及对应版本，应缩小新增范围。
- 决定　继续按前瞻需求验证。用 F01 双尝试、F02 多版本对照验证是否减少跨系统查找并避免误判。

## 使用场景

联合部署时，管理员希望从同一个控制台判断数据产品是否可查、最近刷新是否正常，并从故障定位到具体运行、任务尝试与安全日志。治理人员需要复核来源、质量、权限和发布记录。单独部署和纯 MCP 问数保持可用。

## 范围

承接 [REQ-0248](REQ-0248-moz-handoff-export.md)、[REQ-0249](REQ-0249-moz-publish-staging-and-acl-prefill.md)、[REQ-0250](REQ-0250-moz-freshness-and-unified-journey.md)，与 [REQ-0220](REQ-0220-audit-inquiry-trace-upgrade.md) 既有问询追踪分工。见[设计草案](../../design/design-2026-12-28-modeling-ui.md)。已获开发授权，运行导航按已确认范围落地，保留现有审批、调度及日志保留策略。

## 联合验收跟进

2026-12-28 委托人要求暂登记 **forrest** 为本轮审批联系人。隔离验收按受管系统实际解析的身份留证，联系人登记不生成审批回执。提交、独立审核、切版及 Lucy 消费审批分开核验。

待修订事项由 Moz 跟踪，明确独立 Agent 审核的授权来源、适用环境及责任记录，保留禁自审与禁止冒用身份的约束。本轮不改客户审批策略。

[返回需求池](../README.md)

[LUS-001 联合计划](../../roadmap/lucy-20261228-lus001-joint-iteration.md) · P0-3、P0-4、P0-6 · T3、T4、T7。仅关联用户价值与复验，原合同、阶段和授权保持不变。
