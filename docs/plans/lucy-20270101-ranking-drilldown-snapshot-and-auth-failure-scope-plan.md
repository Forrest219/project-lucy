# 调用监控下钻快照一致与 Trace 鉴权失败过滤对齐 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施 Plan / v0.2（问题验证通过，聚焦两项已证实缺陷） |
| 稳定 ID | REQ-0397 |
| 台账号 | 无 |
| 日期 | 2027-01-01 |
| 目标版本 | —（0.46.0 条件候选） · [2027-01-02 规划](../backlog/README.md#plan-046-0102) |
| 需求台 | [缺陷正文](../backlog/entries/REQ-0397-ranking-drilldown-snapshot-and-auth-failure-scope.md) |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2–5 · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) §4、§6 · [治理面](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) §2 · [设计系统](../../webui/docs/design-system/README.md) |
| 架构对齐 | AR-05 · 治理面 §2 |
| 设计章节 | [11 数据网格](../../webui/docs/design-system/11-components-data-grid.md) · [14 筛选](../../webui/docs/design-system/14-components-filter-input.md) · [16 状态](../../webui/docs/design-system/16-patterns-states.md) |
| 状态 | S1｜问题验证通过（v0.2），待独立复审，未确权，未获开发授权 |
| 授权边界 | 委托人 2027-01-01 授权主理人跟进并完成问题验证与套件优化。仅文档修订，未授权开发、环境写入、UAT 或发布。 |
| 验收 | SC-01～SC-02，未执行（NOT RUN）。 |
| 配对 Spec | [功能合同](../specs/lucy-20270101-ranking-drilldown-snapshot-and-auth-failure-scope-spec.md) |
| 关联 | [REQ-0378 Plan v0.5](lucy-20270101-webui-mcp-tool-names-plan.md) · [REQ-0328 Plan](lucy-20261227-req0328-call-monitor-plan.md) |

## 目标

修复 2027-01-01 问题验证（`4b583cec1`）实测证实的两项缺陷：① Trace 调用列表路径按 `tool` 等调用专属维度筛选时混入独立 401 鉴权失败；② 调用监控排行下钻传相对 `range=24h` 导致与审计起算差 1 小时、缺 `until`/水印与 `default_usage` 口径。

## 产品取舍

任务：运维方在访问日志筛选与调用监控下钻时获得口径一致、逐 ID 可对平的结果。

取舍：继承[配对 Spec](../specs/lucy-20270101-ranking-drilldown-snapshot-and-auth-failure-scope-spec.md#产品取舍)。直接复用既有 `shouldIncludeAuthFailures` 判据与快照水印机制，不重写监控聚合或审计架构。

可验证结果：Trace 路径按 `tool`/`outcome`/`tableSearch` 筛选时 `authFailureCount = 0`；CallMonitor 下钻明细在同窗迟到写入时与排行数字逐 ID 相等，点击「重新查询」后才纳入新事件。

## 开工前置

1. 问题验证（`4b583cec1`）已通过（391-A、391-B 均在隔离库实测复现）。进入开发前须完成独立终审（S2）并获委托人另行开发授权。
2. 未授权不改代码、配置、库表或线上数据。获授权后按 TDD 先写失败回归测试复现 391-B 与 391-A，再最小修复。

## 源码依据与实施顺序

行号引用主干 `4b583cec1`，相对 `webui/`。

| 批次 | 必查源码 | 预期工作与退出条件 |
|---|---|---|
| A　Trace 路径鉴权失败过滤对齐 | `server/admin/audit.ts:4790–4815,5565–5575`、`server/admin/audit-inquiry-trace-read.ts:265–290`、`server/admin/audit-inquiry-trace-query-core.ts:3635–3652,3774–3790`、`src/pages/admin/Audit.tsx:1648–1690,3985–4005` | 在 `mergeCallsWithAuthFailures` / `buildCanonicalFilters` 复用 `shouldIncludeAuthFailures` 逻辑；`Audit.tsx` 区分同号 `auth_failure` 行的 `data-testid`；对账页按 `(eventType, id)` 分别比对两集合。SC-01 |
| B　调用监控下钻快照与水印 | `server/ops/call-monitor-aggregate.ts:40–80,185–220`、`src/lib/callMonitorWindow.ts:57`、`src/pages/ops/CallMonitor.tsx:133–170,380–400`、`src/pages/admin/Audit.tsx:725–755,2595–2645` | `aggregateCalls` 冻结并返回 `window.maxAccessLogId`；`buildAuditCallsHref` 传递精确 `since`、`until`、水印与 `default_usage` 口径；`Audit.tsx` 消费该固定窗口与水印，分页及可比导出沿用同一水印，失效时明示原因并提供「重新查询」。SC-02 |

## 验收

SC-01～02 见配对 Spec。最低配置 2C/4Gi，lean，小批量自建隔离夹具。长窗和排行性能不重复跑全套，仅复用 REQ-0314、0328 受影响基线。用显式项目名和仓内 Compose 文件，结束 `down` 保留卷。

## 浏览器验证

- 路由：/ops/calls、/admin/audit、/admin/audit-reconciliation
- 视口：1440×900
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18、E19、E20、E21、E22、E23、E24、E25、E26、E27
- 证据：未执行

## 风险与回退

| 风险 | 停止条件与应对 |
|---|---|
| 显式要求查看 401（`includeAuthFailures=1`）被误排除 | 出现即停止，显式参数始终优先于默认推导规则。 |
| 快照失效后静默回退到相对窗口 | 出现即停止，改为阻断精确下钻并由用户显式点击「重新查询」。 |

## 完成定义

本次交付止于问题验证后的 v0.2 聚焦套件与索引更新，未确权、未开发、未验收。

## 修订记录

2027-01-01 · v0.2 按主干 `4b583cec1` 问题验证精简并升为 P1，聚焦 Trace 路径 401 排除对齐与 CallMonitor 精确快照下钻两个批次。

2027-01-01 · v0.1 自 REQ-0378 Plan v0.4 按 MECE 拆出，待问题验证。
