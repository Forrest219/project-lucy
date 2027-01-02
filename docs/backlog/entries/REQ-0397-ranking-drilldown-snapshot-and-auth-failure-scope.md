# REQ-0397 调用监控排行与访问日志下钻一致性

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | REQ-0397 |
| 类型 | 缺陷（问题验证已证实） |
| 优先级 | P1（不入既有核心分母） |
| 目标版本 | v0.46.0 |
| 版本归属 | 2027-01-01 委托人批准作为[非核心缺陷修复](../README.md#非核心范围勘误)随版发布 |
| 阶段 | S5｜功能合同已收口，v0.46.0 非核心缺陷修复 |
| 授权边界 | 2027-01-01 委托人明示推进至 S2。同日委托人授权 Claude Code 开发、独立 CR、本地验收及提交至 S5，不合并 main，不发布。 |
| 终稿确权 | [终审记录](../../reviews/2027-01-01-req0389-0397-s2.md#req-0397) |

## 来源与背景

- **任务**：运维方在 `/ops/calls` 点击工具排行下钻至 `/admin/audit` 复核明细，或在 `/admin/audit` 调用流水按工具/状态等调用专属条件筛选时，期望列表条数与来源口径一致，且不被无关 401 鉴权失败行干扰。
- **证据**：2027-01-01 基于主干 `4b583cec1` 在隔离 SQLite 审计库执行 3 组对照，**两项产品缺陷均已实测复现**：
  1. **391-B（已证实，高影响）**：库内同时存在 `access_log(id=7, 9, tool='lucy_query')` 与 `auth_failure_log(id=7, reason='invalid_token')`。旧路径 `GET /api/admin/audit?tool=lucy_query` 通过 `shouldIncludeAuthFailures`（`audit.ts:4791`）返回 `total=2, authFailureCount=0, entries=['call#9', 'call#7']`。但前端默认使用的 Trace 路径 `runTraceCallsQueryCore`（`audit-inquiry-trace-query-core.ts:3643`）仅判断 `filters.includeAuthFailures !== "0"`，而 `Audit.tsx` 列表请求未显式传 `includeAuthFailures=0`（仅第 2859 行单步 `eventId` 查询传入），实测以 `{ tool: "lucy_query", accessClass: "all" }` 调用返回 **`total=2, authFailureCount=1, entries=['call#9', 'auth_failure#7', 'call#7']`**——按调用专属维度筛选时将无关 401 混入结果列表，违背 `audit.ts:5569`（P1-01）既有合同。
  2. **391-A（已证实）**：`CallMonitor.tsx:133–146` 的 `buildAuditCallsHref` 下钻仅传相对 `range=24h`（不传快照 `since`/`until`、`maxAccessLogId` 水印及 `default_usage` 过滤）。实测 `now=2026-12-31T15:35:20Z`（北京时间 23:35:20）下：`callMonitorWindow("24h")` 窗口为 `[2026-12-30T16:00:00Z, 2026-12-31T15:35:20Z]`，而 `Audit.tsx:725–750` `sinceForRange("24h")` 计算为 `2026-12-30T15:00:00Z`（**早 1 小时**）且 `until=""`（开放上界）——即便无迟到写入，窗口本身就不相等；补入 1 条同窗迟到行 `id=10` 后，CallMonitor 原计数 `2` 而旧/Trace 下钻均变为 `3`（`ids=[9, 10, 7]`）。
  3. **反证（排除非缺陷项）**：`Audit.tsx:1648, 3990` 已使用复合 React key `${entry.eventType ?? "call"}-${entry.id}`，且 `auth_failure` 行不绑定展开点击与事件跳转链接，仅 `data-testid="audit-event-id-7"` 在同号时重名。
- **现行决定**：以上为旧基线。REQ-0391 已收口过滤问题，REQ-0378 已传精确时间与 MCP 通道。v0.3 只补排行快照的记录上界和业务集合一致性，旧样例 391-B 降为回归。

## 任务与依据

- 承接 [REQ-0378](REQ-0378-webui-mcp-tool-names.md) 拆分出的监控下钻快照一致与 Trace 路径鉴权失败口径问题；不替代 [REQ-0314](REQ-0314-audit-sql-pagination-and-large-window-guardrails.md) 与 [REQ-0328](REQ-0328-call-monitor.md) 的长窗性能门禁。
- 依据：[愿景](../../governance/vision.md) §1、§5、§6，[治理面](../../roadmap/lucy-20261209-governance-plane-unified-architecture.md) §2。
- 核心验收样例：排行含调用 7、9，随后同窗写入 10。原排行下钻、分页、可比导出只能得到 7、9，主动重查后才纳入 10。独立鉴权失败 7 不计入调用。

## 期望方向

- 固定监控窗口、记录上界、MCP 业务用量与工具分组。快照失效明示原因并提供重新查询。

## 非目标与边界

不改工具名称解析与历史检索（归 REQ-0378），不改角色写入（归 REQ-0389），不改凭据统计（归 REQ-0390），不改导航与分页 Tab。

## 关联

[常青需求池](../README.md) · [Spec](../../specs/lucy-20270101-ranking-drilldown-snapshot-and-auth-failure-scope-spec.md) · [Plan](../../plans/lucy-20270101-ranking-drilldown-snapshot-and-auth-failure-scope-plan.md) · [REQ-0378](REQ-0378-webui-mcp-tool-names.md)
