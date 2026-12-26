# REQ-0314：访问日志（traceSchema=1）SQL 下推分页去 5 万行上限与全站大窗口隐患治理

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0314` |
| 类型 | `需求` |
| 优先级 | `P1` |
| 阶段 | `S5`（2026-12-25 PR1 `72c10c48` + PR2 `3396c511` + PR3 `a52e44f9` 全波次完成并通过 `ASPG-R0`/`ASPG-01`–`ASPG-12` 与 `E1`–`E18` 验收，UAT PASS 已收口，`v1.0`；≠ 可上线） |
| 目标版本 | `v0.45.0` |
| 授权边界 | 已完成 PR1–PR3 全波次开发与测试台全套件 UAT `PASS` 闭口；≠ 可上线 |

## 来源与背景

- 提出日期 / 来源：2026-12-24–25，生产/测试环境访问日志页面（`/admin/audit`）选择 30 天时间窗且行数超过 50,000 时直接报错（HTTP `400 AUDIT_TRACE_WINDOW_TOO_LARGE`），同步对 WebUI 全站页面与接口进行强制行数/时间窗上限及大窗口全量加载隐患排查。
- 根因：`REQ-0301` 将 `traceSchema=1` 查询移出主线程并放入 256MB 堆上限的只读 Worker，但查询核（`webui/server/admin/audit-inquiry-trace-query-core.ts`）仍先用 `.all()` 将时间窗内全量 `access_log` 拉入内存再做 JS 过滤、分组与分页，因此只能靠 `TRACE_WINDOW_MAX_ROWS_DEFAULT = 50_000` 硬熔断保护 Worker 不 OOM。
- 伴生与全站隐患：
  1. `audit-inquiry-trace-query-core.ts:2405,2721` 的 `SELECT DISTINCT operation_id FROM access_log WHERE operation_id IS NOT NULL AND id <= ? LIMIT 20000` 缺少时间窗过滤，历史累计超过 2 万个 `operation_id` 后新问询会被静默误标为 `deliveryOutcome: unknown (legacy)`。
  2. 全站排查发现多处同类硬上限或更危险的无上限全窗加载/N+1 查库点，包括：`/admin/access-map`（`admin/access-map.ts:2425-2457` 全窗 `.all()` + 逐 `callId` 调用 `resolveTurn()`）、`/api/admin/audit/sources`（`admin/audit.ts:4750` 无时间窗全表扫描）、审计导出（`export-pack` 10,000 行 413 硬阻断，问询导出及 v2 导出无分页全量 `.all()`）、`/api/eval/monitor/field`（365 天无 `GROUP BY` 全量拉回 JS 聚合）、`/admin/governance-overview`（`p95ByUser` 主线程窗口函数全排序）及 `/admin/audit-reconciliation`（无分页全量 `.all()`）。

## 期望方向（非实现承诺）

- 将 `/admin/audit` 增强读（`calls` 与 `turns`）从全窗内存模型（`O(window_rows)`）改造为 SQL 下推过滤与分页 + 仅对当前页做丰富化（`O(pageSize)`），彻底移除主列表 5 万行硬上限，并同步修复 `operation_id` `LIMIT 20000` 静默缺陷。
- 将 Summary 与 Facets 从列表主查询解耦，原生维度改为 SQL `GROUP BY` 聚合，对齐缓存与降级机制；前端补齐不可重试 400 错误停轮询与明确提示。
- 按 P0 → P1 → P2 波次同步治理全站高危大窗口与隐形全表扫描接口（优先 `/admin/access-map`、`/api/admin/audit/sources`、审计流式导出与评测监控 SQL 聚合）。

## 非目标与边界

- 不放宽合理的输入防雪崩保护（如提问成本汇总 365 天上限、评测 YAML 500 用例/2MB 上限、运维 24h 诊断探针窗、`ingress-reconcile` 50,000 行显式续跑批次）。
- 正式开代码前须按开线门禁补齐独立 Spec、完成 S2 终稿确权并取得委托人 S3 开发授权。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 目标版本范围：[v0.45.0 发版范围单](../../releases/v0.45.0-scope.md)
- 规格说明：[lucy-20261225-req0314-audit-sql-pagination-and-large-window-guardrails-spec.md](../../specs/lucy-20261225-req0314-audit-sql-pagination-and-large-window-guardrails-spec.md)（`v1.0`，`S5`）
- 实施计划：[lucy-20261225-req0314-audit-sql-pagination-and-large-window-guardrails-plan.md](../../plans/lucy-20261225-req0314-audit-sql-pagination-and-large-window-guardrails-plan.md)（`v1.0`，`S5`）
- 评审与确权：[R1 交叉审阅](../../reviews/2026-12-25-req0314-spec-suite-cross-review.md) · [S2 确权与 S3 授权](../../reviews/2026-12-25-req0314-s2-s3-confirmation.md) · [浏览器验证](../../reviews/2026-12-25-req0314-browser-verification.md)
- 测试台套件：[`UAT-SUITE-REQ0314-AUDIT-SQL-PAGINATION`](../../qa/uat/suites/req0314-audit-sql-pagination/suite.md)（`PASS`）
- 前序基线：[REQ-0301](REQ-0301-audit-trace-read-off-main-thread.md) · [REQ-0296](REQ-0296-admin-audit-guardrails-and-config-compile-relief.md) · [REQ-0153](REQ-0153-admin-audit-turns-first-page.md)
