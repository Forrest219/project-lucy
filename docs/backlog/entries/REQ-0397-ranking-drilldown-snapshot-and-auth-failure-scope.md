# REQ-0397 调用监控下钻快照一致与 Trace 鉴权失败过滤对齐

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | REQ-0397 |
| 类型 | 缺陷（问题验证已证实） |
| 优先级 | P1 |
| 目标版本 | —（0.46.0 条件候选） · [2027-01-02 规划](../README.md#plan-046-0102) |
| 阶段 | S1｜问题验证通过（v0.2），待独立复审，未确权，未授权开发 |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。2027-01-01 委托人授权自 REQ-0378 按 MECE 拆出并由主理人完成问题验证与套件优化。仅文档更新，未授权开发、UAT 或发布。 |

## 来源与背景

- **任务**：运维方在 `/ops/calls` 点击工具排行下钻至 `/admin/audit` 复核明细，或在 `/admin/audit` 调用流水按工具/状态等调用专属条件筛选时，期望列表条数与来源口径一致，且不被无关 401 鉴权失败行干扰。
- **证据**：2027-01-01 基于主干 `4b583cec1` 在隔离 SQLite 审计库执行 3 组对照，**两项产品缺陷均已实测复现**：
  1. **391-B（已证实，高影响）**：库内同时存在 `access_log(id=7, 9, tool='lucy_query')` 与 `auth_failure_log(id=7, reason='invalid_token')`。旧路径 `GET /api/admin/audit?tool=lucy_query` 通过 `shouldIncludeAuthFailures`（`audit.ts:4791`）返回 `total=2, authFailureCount=0, entries=['call#9', 'call#7']`。但前端默认使用的 Trace 路径 `runTraceCallsQueryCore`（`audit-inquiry-trace-query-core.ts:3643`）仅判断 `filters.includeAuthFailures !== "0"`，而 `Audit.tsx` 列表请求未显式传 `includeAuthFailures=0`（仅第 2859 行单步 `eventId` 查询传入），实测以 `{ tool: "lucy_query", accessClass: "all" }` 调用返回 **`total=2, authFailureCount=1, entries=['call#9', 'auth_failure#7', 'call#7']`**——按调用专属维度筛选时将无关 401 混入结果列表，违背 `audit.ts:5569`（P1-01）既有合同。
  2. **391-A（已证实）**：`CallMonitor.tsx:133–146` 的 `buildAuditCallsHref` 下钻仅传相对 `range=24h`（不传快照 `since`/`until`、`maxAccessLogId` 水印及 `default_usage` 过滤）。实测 `now=2026-12-31T15:35:20Z`（北京时间 23:35:20）下：`callMonitorWindow("24h")` 窗口为 `[2026-12-30T16:00:00Z, 2026-12-31T15:35:20Z]`，而 `Audit.tsx:725–750` `sinceForRange("24h")` 计算为 `2026-12-30T15:00:00Z`（**早 1 小时**）且 `until=""`（开放上界）——即便无迟到写入，窗口本身就不相等；补入 1 条同窗迟到行 `id=10` 后，CallMonitor 原计数 `2` 而旧/Trace 下钻均变为 `3`（`ids=[9, 10, 7]`）。
  3. **反证（排除非缺陷项）**：`Audit.tsx:1648, 3990` 已使用复合 React key `${entry.eventType ?? "call"}-${entry.id}`，且 `auth_failure` 行不绑定展开点击与事件跳转链接，仅 `data-testid="audit-event-id-7"` 在同号时重名。
- **决定**：**继续（聚焦上述两项已证实缺陷，优先级自 P2 调为 P1，目标版本待排）**。已精简 Spec/Plan 至 v0.2。注：REQ-0378 新版三种工具模式已显式传 `includeAuthFailures=0`，本条负责将 Trace 路径的全量调用专属筛选与旧路径对齐，并修复监控下钻窗口与水印漂移。

## 任务与依据

- 承接 [REQ-0378](REQ-0378-webui-mcp-tool-names.md) 拆分出的监控下钻快照一致与 Trace 路径鉴权失败口径问题；不替代 [REQ-0314](REQ-0314-audit-sql-pagination-and-large-window-guardrails.md) 与 [REQ-0328](REQ-0328-call-monitor.md) 的长窗性能门禁。
- 依据：[愿景](../../governance/vision.md) §1、§5、§6，[治理面](../../roadmap/lucy-20261209-governance-plane-unified-architecture.md) §2。
- 核心验收样例：① 库内有同号 `access_log.id=7` 与 `auth_failure_log.id=7`，以 `tool=lucy_query`（不传 `includeAuthFailures`）调用 Trace 列表接口，返回 `authFailureCount=0` 且无 `auth_failure` 行；② 从 `/ops/calls` 排行点击下钻，URL 携带快照固定 `[since, until]`、`maxAccessLogId` 水印与用量口径，同窗迟到写入 `id=10` 不进入原下钻结果，点击「重新查询」后才出现。

## 期望方向（非实现承诺）

- Trace 调用列表复用 `shouldIncludeAuthFailures` 判据，与旧路径保持同一默认排除规则；同号 `auth_failure` 行使用区分事件类型的 `data-testid`。
- CallMonitor 聚合返回快照水印 `maxAccessLogId`，下钻链接传递精确 `[since, until]`、水印与用量口径；水印不可复原时显式提示并提供「重新查询」。

## 非目标与边界

不改工具名称解析与历史检索（归 REQ-0378），不改角色写入（归 REQ-0389），不改凭据统计（归 REQ-0390），不改导航与分页 Tab。

## 关联

[常青需求池](../README.md) · [Spec](../../specs/lucy-20270101-ranking-drilldown-snapshot-and-auth-failure-scope-spec.md) · [Plan](../../plans/lucy-20270101-ranking-drilldown-snapshot-and-auth-failure-scope-plan.md) · [REQ-0378](REQ-0378-webui-mcp-tool-names.md)
