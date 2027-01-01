# 调用监控排行与访问日志下钻一致性 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施 Plan / v0.3（终稿） |
| 稳定 ID | REQ-0397 |
| 台账号 | 无 |
| 日期 | 2027-01-01 |
| 目标版本 | 待排 |
| 需求台 | [缺陷正文](../backlog/entries/REQ-0397-ranking-drilldown-snapshot-and-auth-failure-scope.md) |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2–5 · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) §4、§6 · [治理面](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) §2 · [设计系统](../../webui/docs/design-system/README.md) |
| 架构对齐 | AR-05 · 治理面 §2 |
| 设计章节 | [11 数据网格](../../webui/docs/design-system/11-components-data-grid.md) · [14 筛选](../../webui/docs/design-system/14-components-filter-input.md) · [16 状态](../../webui/docs/design-system/16-patterns-states.md) |
| 状态 | S5｜功能合同已收口，版本待排（v0.3） |
| 授权边界 | 2027-01-01 委托人明示推进至 S2。同日委托人授权 Claude Code 开发、独立 CR、本地验收及提交至 S5，不合并 main，不发布。 |
| 终稿确权 | [终审记录](../reviews/2027-01-01-req0389-0397-s2.md#req-0397) |
| 验收 | [SC-01～02](../qa/uat/suites/req0397-ranking-snapshot/suite.md) · [测试台](../qa/uat/INDEX.md) |
| 配对 Spec | [功能合同](../specs/lucy-20270101-ranking-drilldown-snapshot-and-auth-failure-scope-spec.md) |
| 关联 | [REQ-0378 Plan v0.5](lucy-20270101-webui-mcp-tool-names-plan.md) · [REQ-0328 Plan](lucy-20261227-req0328-call-monitor-plan.md) |

## 目标

排行明细、分页和可比导出复现原计数对应的业务调用集合。

## 产品取舍

任务：运维方核对排行，明确何时进入新的快照。

取舍：沿用 0391 的鉴权失败过滤及 0378 的窗口、通道和工具模式。仅工具排行承诺快照一致。

可验证结果：SC-01 既有过滤无回退，SC-02 按夹具逐 ID 核对，迟到行仅在重查后可见。

## 开工前置

已确权并获开发授权。先在现行固定窗口下记录同窗迟到行导致的失败，再做最小修复。若主干已可逐 ID 对齐，停止并复核范围。

## 源码依据与实施顺序

| 批次 | 主干 551a4ee47，相对 webui/ | 退出条件 |
|---|---|---|
| A 复用过滤 | server/admin/audit-inquiry-trace-query-core.ts:3902、audit-auth-failure-filter.ts:97–143 | SC-01 同号事件和工具模式按现行规则回归，不新增过滤分支。 |
| B 生成快照 | server/ops/call-monitor-aggregate.ts:82–169、src/pages/ops/CallMonitor.tsx:153–176,443–450 | 同一读快照获取水印与排行，返回可验证引用。保留现有毫秒窗口、MCP 和工具模式。 |
| C 消费快照 | src/pages/admin/Audit.tsx、server/admin/audit.ts、audit-inquiry-trace-query-core.ts | SC-02 在查询、计数、续页、可比导出统一验证权限与快照，按原业务集合过滤。逐项验证过期、数据变化、错配、撤权和主动重查。 |

## 验收

SC-01～02 见配对 Spec。最低配置 2C/4Gi，lean，小批量自建隔离夹具。长窗和排行性能不重复跑全套，仅复用 REQ-0314、0328 受影响基线。用显式项目名和仓内 Compose 文件，结束 `down` 保留卷。

## 浏览器验证

- 路由：/ops/calls、/admin/audit
- 视口：1440×900
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18
- 证据：[实栈跑次](../qa/uat/suites/req0397-ranking-snapshot/runs/2027-01-01-candidate.md) · [独立 CR 与收口记录](../reviews/2027-01-01-req0397-s5-closure-record.md)

## 风险与回退

| 风险 | 停止条件与应对 |
|---|---|
| 同数异行、跨页重复或权限变化后仍返回记录 | 停止交付，回退本批快照接入，保留既有普通查询和 0391 过滤。 |
| 快照失效后静默回退到相对窗口 | 出现即停止，改为阻断精确下钻并由用户显式点击「重新查询」。 |

## 完成定义

本次获授权推进至 S5。先记录失败回归，再实现并核验全部 SC。真实前台浏览器逐步即时计时，API 耗时分列，执行设计系统 lint，交互六问逐条留证。设计六问和运行表现已核验，详见[独立 CR 与收口记录](../reviews/2027-01-01-req0397-s5-closure-record.md)。

## 修订记录

2027-01-01 · v0.3 委托人明示确权至 S2。复用 0391 过滤和 0378 固定时间窗，聚焦排行快照逐条核对与失效重查。

2027-01-01 · v0.2 按主干 `4b583cec1` 问题验证精简并升为 P1，聚焦 Trace 路径 401 排除对齐与 CallMonitor 精确快照下钻两个批次。

2027-01-01 · v0.1 自 REQ-0378 Plan v0.4 按 MECE 拆出，待问题验证。
