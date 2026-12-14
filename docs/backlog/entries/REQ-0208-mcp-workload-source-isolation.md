# REQ-0208 大表查询护栏与按数据源故障隔离（MCP 工作负载隔离 Phase 1）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。不是功能 Spec，不构成开发授权 |
| 稳定 ID | `REQ-0208` |
| 原编号 | `REQ-0175`（与配置助手 C1a `REQ-0175` 撞号；2026-12-06 委托人批准改号。改号前的历史记录保留原号） |
| 类型 | 需求 |
| 优先级 | P0（`v0.42.0` 生产稳定性核心；原 P1 架构盘点建议，2026-12-11 结合生产工单 P1-3／P2-3 提级并具象化 Phase 1） |
| 阶段 | S5（以配对 Spec 头部「阶段」格为唯一事实源） |
| 目标版本 | `v0.42.0` |
| 关联制品 | [Spec v1.0](../../specs/lucy-20261211-large-table-query-guard-and-source-isolation-spec.md) · [Plan v1.0](../../plans/lucy-20261211-large-table-query-guard-and-source-isolation-plan.md) · [终稿确权评审](../../reviews/2026-12-11-req0149-req0208-final-review.md) · [UAT 套件](../../qa/uat/suites/large-table-query-guard/suite.md) |
| 授权边界 | 入池与起草 Spec 不等于终稿确权，不等于开发授权。开发授权已获得（2026-12-12）；按 v1.0 Plan 实施 |

## 来源与背景

1. **架构盘点（2026-12-03）**：P1-82 已定义四层容量，REQ-0119 已收口交互保留槽与明细背压，但企业级多源场景仍缺按数据源维度的并发舱壁与慢源故障隔离，慢源或故障源可能通过共享执行槽位连带影响健康数据源。
2. **2026-12-11 生产工单 P1-3 与 P2-3**：
   - **P1-3（大表超时 129 次）**：AI 在无时间/分区过滤条件下直接扫大明细表（Top 1：`bidw.hs_order_item_dtl_all` 74 次超时），触发上游超时与 `budget_stop` 连锁消耗（全库 `budget_stop` 达 1,054 次）。
   - **P2-3（上游连接中断 `aborted` 81 次）**：SQL Server 上游连接频繁 `aborted`（Top 1：`hs_gpu_model_bill_income_dtl` 44 次），在缺乏按连接并发限流与熔断退避时反复重试拖垮同源与共享槽位。

## 期望方向（Phase 1，定档 `v0.42.0`）

1. **大表无过滤条件前置护栏**：在 `REQ-0222` 一期（仅 Doris 外部 Hive 分区披露）之上，扩展通用的大表查询护栏元数据与运行时校验。支持为高危大表声明必选过滤列（时间列或分区列）及最大时间跨度提示；默认采用「披露＋引导」，支持按表/连接切换为「前置硬拦截」（零上游执行，返回结构化 `missing_required_filter` 机器码与推荐过滤条件，帮助 Agent 一次收敛）。
2. **单实例按数据源并发舱壁与超时/熔断隔离**：为每个数据连接维护独立的在途并发上限（per-connection bulkhead）、查询硬超时与取消回收机制；当源 A 连续发生超时或 `aborted` 达到阈值时，对该源进入有界短期熔断/退避并返回可重试诊断，确保源 B 的合法交互查询零受牵连。

## 边界

- 单实例数据源舱壁与大表护栏在本条 Phase 1 收口；独立工作进程拆分（如需要）按实测留待 Phase 2；跨副本扩容与接管归 [REQ-0139](REQ-0139-state-externalization-and-multi-replica-ha.md)。
- 不替代 [P1-82](../../specs/lucy-20261124-mcp-data-plane-isolation-ha-spec.md) 的跨 Agent 舱壁与 [REQ-0119](REQ-0119-integration-mcp-capacity-backpressure.md) 的交互保留槽；本条在其下方增加「按连接维度」二级隔离与「查前大表过滤守卫」。
- 不改 WebUI 导航 IA。

## 2026-12-12 CR 修复补充

- 委托人已批准修复 0.42 相对 main 的 CR 发现：R4 结构化超时响应清空熔断计数、R5 半开探测在本地拒绝后无法恢复。
- 执行与证据：[0.42 CR 修复记录](../../reviews/2026-12-12-v042-cr-fixes.md)。本轮仅代码修复、定向自动化和 CR，不构建镜像，不新增 UAT／上线通过主张；不改既有阶段码。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 目标版本范围单：[docs/releases/v0.42.0-scope.md](../../releases/v0.42.0-scope.md)
- 现场工单：`20-现场故障与取证/20261211-ops 问题/Lucy平台问题工单-20261211.md`（P1-3、P2-3）
- 关联条目：[REQ-0119](REQ-0119-integration-mcp-capacity-backpressure.md) · [REQ-0222](REQ-0222-doris-external-catalog-hive-partition-guard.md) · [REQ-0139](REQ-0139-state-externalization-and-multi-replica-ha.md)
